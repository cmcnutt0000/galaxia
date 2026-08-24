"use client";

/**
 * useRealtimeData - real-time row sync for table-based data via Yjs.
 *
 * Uses a Y.Map to broadcast a version counter. When any client writes
 * (add/edit/delete), it bumps the version. All other clients observe
 * the version change and refetch from Turso. This gives instant updates
 * (~100ms) without complex CRDT row merging.
 *
 * Usage:
 *   const { data, mutate } = useRealtimeData("grants", store.listGrants);
 *   // `data` auto-refreshes when any user makes a change
 *   // Call `mutate()` after your own writes to notify others
 */

import { useState, useEffect, useRef, useCallback } from "react";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { invalidatePmCache } from "@/lib/pm-client";
import { getYjsUrl } from "./yjs-url";

const WS_URL = getYjsUrl();

// Cache providers per table so multiple hooks on the same table share one connection
const providers = new Map<string, { provider: WebsocketProvider; doc: Y.Doc; refCount: number }>();

function getTableProvider(table: string) {
  if (providers.has(table)) {
    const entry = providers.get(table)!;
    entry.refCount++;
    return entry;
  }
  if (!WS_URL) return null;
  const doc = new Y.Doc();
  const provider = new WebsocketProvider(WS_URL, `table-${table}`, doc);
  const entry = { provider, doc, refCount: 1 };
  providers.set(table, entry);
  return entry;
}

function releaseTableProvider(table: string) {
  const entry = providers.get(table);
  if (!entry) return;
  entry.refCount--;
  if (entry.refCount <= 0) {
    entry.provider.disconnect();
    entry.provider.destroy();
    entry.doc.destroy();
    providers.delete(table);
  }
}

/**
 * Fire-and-forget version bump for a table, for writers that live outside a
 * useRealtimeData hook (e.g. the global suggestion toast adding a queue item).
 * Any open useRealtimeData(table) view refetches when it observes the bump.
 */
export function bumpRealtimeTable(table: string): void {
  const entry = getTableProvider(table);
  if (!entry) return;
  const versionMap = entry.doc.getMap("meta");
  versionMap.set("v", Date.now());
  // Release the ref we just took; a shared hook keeps the provider alive, and if
  // none is mounted the disconnect flushes the update on its way out.
  releaseTableProvider(table);
}

interface UseRealtimeDataReturn<T> {
  /** Current data (auto-refreshes on remote changes) */
  data: T[];
  /** Loading state */
  loading: boolean;
  /** Call after any write to notify other clients */
  mutate: () => Promise<void>;
  /** Force refresh */
  refresh: () => Promise<void>;
}

export function useRealtimeData<T>(
  table: string,
  fetcher: () => Promise<T[]>,
): UseRealtimeDataReturn<T> {
  const [data, setData] = useState<T[]>([]);
  const [loading, setLoading] = useState(true);
  const versionRef = useRef(0);
  const entryRef = useRef<ReturnType<typeof getTableProvider> | null>(null);

  const fetchData = useCallback(async (fresh = false) => {
    try {
      // Remote-triggered refetches must bypass the SWR cache (another client's
      // mutation can't clear this client's cache), so force a fresh read.
      if (fresh) invalidatePmCache();
      const result = await fetcher();
      setData(result);
    } catch {} finally {
      setLoading(false);
    }
  }, [fetcher]);

  useEffect(() => {
    // Initial fetch always runs
    fetchData();

    const entry = getTableProvider(table);
    if (!entry) return; // No WS URL - polling only, no realtime
    entryRef.current = entry;
    const versionMap = entry.doc.getMap("meta");

    // Watch for version changes from other clients
    const observer = () => {
      const remoteVersion = (versionMap.get("v") as number) || 0;
      if (remoteVersion > versionRef.current) {
        versionRef.current = remoteVersion;
        fetchData(true);
      }
    };
    versionMap.observe(observer);

    // Sync initial version after connecting
    entry.provider.on("sync", () => {
      const v = (versionMap.get("v") as number) || 0;
      if (v > versionRef.current) {
        versionRef.current = v;
        fetchData(true);
      }
    });

    return () => {
      versionMap.unobserve(observer);
      releaseTableProvider(table);
      entryRef.current = null;
    };
  }, [table, fetchData]);

  /** Bump version to notify other clients, then refetch.
   *  Uses Date.now() instead of increment to avoid two users
   *  reading the same value and both writing the same next value. */
  const mutate = useCallback(async () => {
    const entry = entryRef.current;
    if (entry) {
      const versionMap = entry.doc.getMap("meta");
      const next = Date.now();
      versionMap.set("v", next);
      versionRef.current = next;
    }
    await fetchData(true);
  }, [fetchData]);

  return { data, loading, mutate, refresh: fetchData };
}
