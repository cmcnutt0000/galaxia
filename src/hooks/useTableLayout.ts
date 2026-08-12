"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ColumnSizingState, Updater } from "@tanstack/react-table";

type AllLayouts = Record<string, ColumnSizingState>;

const SAVE_DEBOUNCE_MS = 600;

/**
 * Column widths live in user_settings.table_layouts, keyed by table id, so each
 * person tunes their own and keeps them across machines.
 *
 * The fetch and the write-back cache are module-level rather than per-hook:
 * several tables can be mounted at once, and they'd otherwise each issue their
 * own GET and each POST a blob built from a stale snapshot, so the last writer
 * would silently drop the others' widths.
 */
let layoutsPromise: Promise<AllLayouts> | null = null;
let layouts: AllLayouts = {};

function loadLayouts(): Promise<AllLayouts> {
  if (!layoutsPromise) {
    layoutsPromise = fetch("/api/user-settings")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        try {
          layouts = data?.tableLayouts ? JSON.parse(data.tableLayouts) : {};
        } catch {
          layouts = {};
        }
        return layouts;
      })
      .catch(() => ({}));
  }
  return layoutsPromise;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;

/** Debounced so a drag writes once on release, not once per pointer move. */
function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fetch("/api/user-settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tableLayouts: JSON.stringify(layouts) }),
    }).catch(() => {
      // Widths are a convenience — a failed save shouldn't surface an error.
    });
  }, SAVE_DEBOUNCE_MS);
}

export function useTableLayout(tableId?: string) {
  const [sizing, setSizingState] = useState<ColumnSizingState>({});
  const sizingRef = useRef<ColumnSizingState>({});

  useEffect(() => {
    if (!tableId) return;
    let cancelled = false;
    loadLayouts().then((all) => {
      const saved = all[tableId];
      if (cancelled || !saved) return;
      sizingRef.current = saved;
      setSizingState(saved);
    });
    return () => {
      cancelled = true;
    };
  }, [tableId]);

  // TanStack hands us either a value or an updater. Resolving it against a ref
  // rather than inside setState keeps the save out of the render phase.
  const setSizing = useCallback(
    (updater: Updater<ColumnSizingState>) => {
      const next =
        typeof updater === "function" ? updater(sizingRef.current) : updater;
      sizingRef.current = next;
      setSizingState(next);
      if (tableId) {
        layouts[tableId] = next;
        scheduleSave();
      }
    },
    [tableId]
  );

  const resetSizing = useCallback(() => {
    sizingRef.current = {};
    setSizingState({});
    if (tableId) {
      delete layouts[tableId];
      scheduleSave();
    }
  }, [tableId]);

  return { sizing, setSizing, resetSizing };
}
