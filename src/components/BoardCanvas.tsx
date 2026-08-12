"use client";

/**
 * BoardCanvas — a single collaborative Excalidraw board.
 *
 * Loaded client-only (via next/dynamic in WhiteboardView) so Excalidraw and its
 * Yjs binding never touch the server. Loads the durable scene from Turso as
 * initial data, syncs live over Yjs (useExcalidrawYjs), and debounce-persists
 * snapshots back to Turso.
 */

import { useEffect, useMemo, useState } from "react";
import { Excalidraw } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { RefreshCw } from "lucide-react";
import * as store from "@/lib/pm-client";
import { useExcalidrawYjs } from "@/lib/use-excalidraw-yjs";
import { useDebouncedCallback } from "@/lib/use-debounced-callback";
import { pickUserColor } from "@/lib/presence-colors";

const pickColor = pickUserColor;

/** Track Galaxia's light/dark class so Excalidraw follows the app theme. */
function useHudTheme(): "light" | "dark" {
  const [theme, setTheme] = useState<"light" | "dark">("light");
  useEffect(() => {
    const read = () =>
      setTheme(document.documentElement.classList.contains("dark") ? "dark" : "light");
    read();
    const obs = new MutationObserver(read);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => obs.disconnect();
  }, []);
  return theme;
}

interface BoardCanvasProps {
  boardId: string;
  user: { name: string; email: string };
}

export default function BoardCanvas({ boardId, user }: BoardCanvasProps) {
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [initialData, setInitialData] = useState<{ elements: unknown[]; files: unknown } | null>(null);
  const [loadError, setLoadError] = useState(false);
  const theme = useHudTheme();

  const collabUser = useMemo(
    () => ({ name: user.name || user.email, email: user.email, color: pickColor(user.email) }),
    [user.name, user.email],
  );

  // Load the durable scene snapshot from Turso for this board. The parent keys
  // BoardCanvas by board id, so this runs once per board on a fresh mount.
  useEffect(() => {
    let cancelled = false;
    store.getWhiteboard(boardId)
      .then((board) => {
        if (cancelled) return;
        if (!board) { setLoadError(true); return; }
        let scene: { elements?: unknown[]; files?: unknown } = {};
        try { scene = JSON.parse(board.scene || "{}"); } catch { /* start blank */ }
        setInitialData({ elements: scene.elements || [], files: scene.files || {} });
      })
      .catch(() => { if (!cancelled) setLoadError(true); });
    return () => { cancelled = true; };
  }, [boardId]);

  // Debounced snapshot persistence — the DB is the source of truth between sessions.
  const persist = useDebouncedCallback(() => {
    if (!api) return;
    const scene = JSON.stringify({ elements: api.getSceneElements(), files: api.getFiles() });
    void store.updateWhiteboard(boardId, { scene });
  }, 1500);

  const { handleChange, handlePointerUpdate } = useExcalidrawYjs(
    boardId,
    api,
    collabUser,
    persist.trigger,
  );

  // Flush any pending snapshot when leaving the board.
  useEffect(() => () => { persist.flush?.(); }, [boardId, persist]);

  if (loadError) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted">
        Couldn&apos;t load this board.
      </div>
    );
  }
  if (!initialData) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted">
        <RefreshCw className="mr-2 h-4 w-4 animate-spin" /> Loading board…
      </div>
    );
  }

  return (
    <div className="relative h-full w-full">
      <Excalidraw
        // Remount per board so initialData + Yjs room are re-bound cleanly.
        key={boardId}
        excalidrawAPI={setApi}
        initialData={{ ...initialData, scrollToContent: true } as never}
        theme={theme}
        isCollaborating
        onChange={handleChange as never}
        onPointerUpdate={handlePointerUpdate as never}
      />
    </div>
  );
}
