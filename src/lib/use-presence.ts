"use client";

/**
 * usePresence - global presence awareness via Yjs.
 *
 * Broadcasts what the current user is doing (which view, which item they're
 * editing) and returns what all other users are doing.
 *
 * All users connect to a single "presence" room via y-websocket.
 */

import { useState, useEffect, useRef, useCallback } from "react";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { pickUserColor } from "./presence-colors";
import { getYjsUrl } from "./yjs-url";

const WS_URL = getYjsUrl();
const PRESENCE_ROOM = "galaxia-presence";

const pickColor = pickUserColor;

export interface PresenceUser {
  name: string;
  email: string;
  color: string;
  /** Which Galaxia view they're on (e.g., "notes", "workspace") */
  view: string | null;
  /** Which specific item they're editing (e.g., note ID, wiki page ID) */
  editingId: string | null;
  /** Timestamp of last activity */
  lastActive: number;
}

// Singleton provider so all hooks share one connection
let _provider: WebsocketProvider | null = null;
let _doc: Y.Doc | null = null;
let _refCount = 0;

function getProvider() {
  if (_provider) {
    _refCount++;
    return _provider;
  }
  if (!WS_URL) return null;
  _doc = new Y.Doc();
  _provider = new WebsocketProvider(WS_URL, PRESENCE_ROOM, _doc);
  _refCount = 1;
  return _provider;
}

function releaseProvider() {
  _refCount--;
  if (_refCount <= 0 && _provider) {
    _provider.disconnect();
    _provider.destroy();
    _doc?.destroy();
    _provider = null;
    _doc = null;
  }
}

/**
 * Subscribe to global presence. Broadcasts your state and returns all users.
 */
export function usePresence(user?: { name: string; email: string }) {
  const [others, setOthers] = useState<PresenceUser[]>([]);
  const providerRef = useRef<WebsocketProvider | null>(null);

  useEffect(() => {
    const provider = getProvider();
    if (!provider) return;
    providerRef.current = provider;

    // Set our identity
    if (user) {
      provider.awareness.setLocalStateField("user", {
        name: user.name,
        email: user.email,
        color: pickColor(user.email),
        view: null,
        editingId: null,
        lastActive: Date.now(),
      });
    }

    // Listen for awareness changes, filter out stale users (>10 min inactive)
    const STALE_TIMEOUT = 10 * 60 * 1000; // 10 minutes
    const updateOthers = () => {
      const states = provider.awareness.getStates();
      const users: PresenceUser[] = [];
      const cutoff = Date.now() - STALE_TIMEOUT;
      states.forEach((state, clientId) => {
        if (clientId === provider.awareness.clientID) return;
        const u = state.user as PresenceUser | undefined;
        if (u?.name && (u.lastActive ?? Date.now()) > cutoff) users.push(u);
      });
      setOthers(users);
    };

    provider.awareness.on("change", updateOthers);
    updateOthers();

    // Periodically refresh lastActive and clean stale users
    const heartbeat = setInterval(() => {
      if (user) {
        provider.awareness.setLocalStateField("user", {
          ...provider.awareness.getLocalState()?.user,
          lastActive: Date.now(),
        });
      }
      updateOthers();
    }, 60_000); // every minute

    return () => {
      clearInterval(heartbeat);
      provider.awareness.off("change", updateOthers);
      releaseProvider();
    };
  }, [user?.name, user?.email]);

  /** Update what you're currently doing */
  const setMyPresence = useCallback((view: string | null, editingId: string | null) => {
    const provider = providerRef.current;
    if (!provider || !user) return;
    provider.awareness.setLocalStateField("user", {
      name: user.name,
      email: user.email,
      color: pickColor(user.email),
      view,
      editingId,
      lastActive: Date.now(),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.name, user?.email]);

  return { others, setMyPresence };
}

/**
 * Check if any other user is currently editing a specific item.
 */
export function getEditorsForItem(others: PresenceUser[], itemId: string): PresenceUser[] {
  return others.filter((u) => u.editingId === itemId);
}
