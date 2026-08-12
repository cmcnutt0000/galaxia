"use client";

/**
 * useExcalidrawYjs — real-time collaborative sync for an Excalidraw canvas over
 * the shared y-websocket server (same infra as Notes/Wiki/presence).
 *
 * Model: one Yjs room per board (`whiteboard-<id>`) holding two maps —
 *   • "elements" : element.id → OrderedExcalidrawElement
 *   • "files"    : fileId     → BinaryFileData   (embedded images)
 *
 * Local edits are pushed element-by-element (guarded by Excalidraw's monotonic
 * `version`, so writes are idempotent and never echo-loop). Remote changes are
 * merged back through Excalidraw's own `reconcileElements`, which resolves
 * conflicts by version and preserves the local user's selection/edit state.
 *
 * Durable storage is Turso (the caller persists a scene snapshot); Yjs only
 * carries the live session, mirroring how Notes uses Yjs + the DB.
 */

import { useEffect, useRef, useState, useCallback } from "react";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { getYjsUrl } from "./yjs-url";
import { reconcileElements, CaptureUpdateAction } from "@excalidraw/excalidraw";
import type {
  ExcalidrawImperativeAPI,
  BinaryFileData,
  BinaryFiles,
  Collaborator,
  SocketId,
  AppState,
} from "@excalidraw/excalidraw/types";
import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { RemoteExcalidrawElement } from "@excalidraw/excalidraw/data/reconcile";

const WS_URL = getYjsUrl();

export interface CollabUser {
  name: string;
  email: string;
  color: string;
}

export function useExcalidrawYjs(
  boardId: string,
  api: ExcalidrawImperativeAPI | null,
  user: CollabUser,
  onLocalChange?: () => void,
) {
  const [connected, setConnected] = useState(false);
  const docRef = useRef<Y.Doc | null>(null);
  const providerRef = useRef<WebsocketProvider | null>(null);
  const elementsRef = useRef<Y.Map<OrderedExcalidrawElement> | null>(null);
  const filesRef = useRef<Y.Map<BinaryFileData> | null>(null);
  // True while we're applying a remote update, so the resulting onChange doesn't
  // bounce straight back into Yjs.
  const applyingRemote = useRef(false);
  const changeCbRef = useRef(onLocalChange);
  changeCbRef.current = onLocalChange;

  useEffect(() => {
    if (!boardId || !WS_URL || !api) return;

    const doc = new Y.Doc();
    const provider = new WebsocketProvider(WS_URL, `whiteboard-${boardId}`, doc);
    const yElements = doc.getMap<OrderedExcalidrawElement>("elements");
    const yFiles = doc.getMap<BinaryFileData>("files");
    docRef.current = doc;
    providerRef.current = provider;
    elementsRef.current = yElements;
    filesRef.current = yFiles;

    provider.on("status", ({ status }: { status: string }) => {
      setConnected(status === "connected");
    });

    provider.awareness.setLocalStateField("user", {
      name: user.name,
      email: user.email,
      color: user.color,
    });

    // Merge whatever is in the Yjs doc into the local canvas.
    const applyRemote = () => {
      const remote = Array.from(yElements.values());
      if (remote.length === 0) return;
      const reconciled = reconcileElements(
        api.getSceneElementsIncludingDeleted(),
        remote as unknown as RemoteExcalidrawElement[],
        api.getAppState(),
      );
      const remoteFiles = Array.from(yFiles.values());
      applyingRemote.current = true;
      try {
        if (remoteFiles.length > 0) api.addFiles(remoteFiles);
        api.updateScene({ elements: reconciled, captureUpdate: CaptureUpdateAction.NEVER });
      } finally {
        applyingRemote.current = false;
      }
    };

    const onElements = () => { if (!applyingRemote.current) applyRemote(); };
    const onFiles = () => {
      if (applyingRemote.current) return;
      const remoteFiles = Array.from(yFiles.values());
      if (remoteFiles.length > 0) api.addFiles(remoteFiles);
    };
    yElements.observe(onElements);
    yFiles.observe(onFiles);

    // On first sync: seed the room from the local (Turso-loaded) scene if it's
    // empty, otherwise pull down what peers already have.
    provider.on("sync", (isSynced: boolean) => {
      if (!isSynced) return;
      if (yElements.size === 0) {
        const local = api.getSceneElementsIncludingDeleted();
        const files = api.getFiles();
        if (local.length > 0) {
          doc.transact(() => {
            for (const el of local) yElements.set(el.id, el);
            for (const [fid, f] of Object.entries(files)) yFiles.set(fid, f);
          });
        }
      } else {
        applyRemote();
      }
    });

    // Feed peer cursors into Excalidraw's native collaborator rendering.
    // Dedupe by identity (email), not client id: a refresh gives you a new
    // client id while the old session lingers on the awareness channel for a
    // while, so keying on client id would show ghost copies of yourself. We
    // exclude our own email and collapse any duplicate sessions per person.
    const onAwareness = () => {
      const collaborators = new Map<SocketId, Collaborator>();
      const seenEmails = new Set<string>([user.email]);
      provider.awareness.getStates().forEach((state, clientId) => {
        if (clientId === provider.awareness.clientID) return;
        const u = state.user as { name?: string; email?: string; color?: string } | undefined;
        const email = u?.email || "";
        // Skip our own ghost sessions and any already-rendered person.
        if (email && seenEmails.has(email)) return;
        if (email) seenEmails.add(email);
        const p = state.pointer as { x: number; y: number } | undefined;
        const color = u?.color || "#3b6ff5";
        collaborators.set(String(clientId) as SocketId, {
          username: u?.name || "Teammate",
          color: { background: color, stroke: color },
          pointer: p ? { x: p.x, y: p.y, tool: "pointer" } : undefined,
        });
      });
      api.updateScene({ collaborators });
    };
    provider.awareness.on("change", onAwareness);

    // Clear our awareness state on tab close/refresh so peers drop us promptly
    // instead of seeing a ghost cursor until the awareness timeout expires.
    const clearAwareness = () => provider.awareness.setLocalState(null);
    window.addEventListener("pagehide", clearAwareness);
    window.addEventListener("beforeunload", clearAwareness);

    return () => {
      yElements.unobserve(onElements);
      yFiles.unobserve(onFiles);
      provider.awareness.off("change", onAwareness);
      window.removeEventListener("pagehide", clearAwareness);
      window.removeEventListener("beforeunload", clearAwareness);
      provider.awareness.setLocalState(null);
      provider.disconnect();
      provider.destroy();
      doc.destroy();
      docRef.current = null;
      providerRef.current = null;
      elementsRef.current = null;
      filesRef.current = null;
      setConnected(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boardId, api]);

  // Push local edits into Yjs. Version-guarded so unchanged elements are skipped
  // and remote-originated changes don't loop back.
  const handleChange = useCallback((
    elements: readonly OrderedExcalidrawElement[],
    _appState: AppState,
    files: BinaryFiles,
  ) => {
    if (applyingRemote.current) return;
    const yElements = elementsRef.current;
    const yFiles = filesRef.current;
    const doc = docRef.current;
    if (!yElements || !doc) return;

    let touched = false;
    doc.transact(() => {
      for (const el of elements) {
        const existing = yElements.get(el.id);
        if (!existing || existing.version < el.version) {
          yElements.set(el.id, el);
          touched = true;
        }
      }
      if (yFiles && files) {
        for (const [fid, f] of Object.entries(files)) {
          if (!yFiles.has(fid)) { yFiles.set(fid, f); touched = true; }
        }
      }
    });
    if (touched) changeCbRef.current?.();
  }, []);

  // Broadcast our pointer position for peer cursors.
  const handlePointerUpdate = useCallback((payload: { pointer: { x: number; y: number } }) => {
    providerRef.current?.awareness.setLocalStateField("pointer", {
      x: payload.pointer.x,
      y: payload.pointer.y,
    });
  }, []);

  return { connected, handleChange, handlePointerUpdate };
}
