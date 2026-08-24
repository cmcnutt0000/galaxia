"use client";

/**
 * WhiteboardView - collaborative whiteboards for the team.
 *
 * A sidebar of named boards (stored in Turso) + an Excalidraw canvas per board
 * that syncs live over the shared Yjs server. No iframe, no second sign-in -
 * uses Galaxia's own session and real-time infra (replaced the old Penpot embed).
 */

import { useState, useEffect, useCallback, useRef } from "react";
import dynamic from "next/dynamic";
import {
  Plus, Search, Trash2, Pencil, PenTool, Users, Clock,
} from "lucide-react";
import type { WhiteboardSummary } from "@/types/pm";
import * as store from "@/lib/pm-client";
import { toast } from "sonner";

// Excalidraw is client-only - load the canvas (and its Yjs binding) lazily.
const BoardCanvas = dynamic(() => import("./BoardCanvas"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full items-center justify-center text-sm text-muted">Loading board…</div>
  ),
});

/** "3 days ago"-style relative time for the board list. */
function relTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const s = Math.floor((Date.now() - then) / 1000);
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d ago`;
  return new Date(iso).toLocaleDateString();
}

interface WhiteboardViewProps {
  user: { name: string; email: string };
}

export default function WhiteboardView({ user }: WhiteboardViewProps) {
  const [boards, setBoards] = useState<WhiteboardSummary[]>([]);
  const [ready, setReady] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const renameRef = useRef<HTMLInputElement>(null);

  const reload = useCallback(async () => {
    const list = await store.listWhiteboards();
    setBoards(list);
    return list;
  }, []);

  // Initial load. setState lives in the .then callback (not the synchronous
  // effect body) so it runs after the fetch, once, on mount.
  useEffect(() => {
    let cancelled = false;
    store.listWhiteboards().then((list) => {
      if (cancelled) return;
      setBoards(list);
      setReady(true);
      setSelectedId((cur) => cur ?? list[0]?.id ?? null);
    });
    return () => { cancelled = true; };
  }, []);

  // Refresh the list when another client changes it in the background.
  useEffect(() => store.onPmDataRevalidated(() => { void reload(); }), [reload]);

  useEffect(() => {
    if (renamingId) renameRef.current?.focus();
  }, [renamingId]);

  const handleCreate = async () => {
    const board = await store.createWhiteboard({ name: "Untitled Board", createdBy: user.email });
    await reload();
    setSelectedId(board.id);
    setRenamingId(board.id);
    setRenameDraft(board.name);
  };

  const commitRename = async (id: string) => {
    const name = renameDraft.trim();
    setRenamingId(null);
    if (!name) return;
    setBoards((prev) => prev.map((b) => (b.id === id ? { ...b, name } : b)));
    try {
      await store.updateWhiteboard(id, { name });
    } catch {
      await reload();
      toast.error("Couldn't rename board.");
    }
  };

  const handleDelete = async (id: string, name: string) => {
    if (!window.confirm(`Delete "${name}"? This can't be undone.`)) return;
    await store.deleteWhiteboard(id);
    const list = await reload();
    if (selectedId === id) setSelectedId(list[0]?.id ?? null);
  };

  const filtered = boards.filter((b) =>
    !search || b.name.toLowerCase().includes(search.toLowerCase()),
  );

  if (!ready) return null;

  return (
    <div className="flex h-full">
      {/* ─── Sidebar: board list ─── */}
      <div className="flex w-64 shrink-0 flex-col border-r border-border bg-surface-alt/30">
        <div className="space-y-2 border-b border-border-light p-3">
          <div className="flex items-center gap-1.5 rounded-md border border-border-light bg-surface px-2.5 py-1.5">
            <Search className="h-3.5 w-3.5 text-muted" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search boards…"
              className="flex-1 bg-transparent text-xs text-foreground placeholder:text-muted/40 focus:outline-none"
            />
          </div>
          <button
            onClick={handleCreate}
            className="hud-btn hud-btn--primary flex w-full items-center justify-center gap-1.5 px-3 py-1.5 text-xs"
          >
            <Plus className="h-3.5 w-3.5" /> New Board
          </button>
        </div>

        <div className="flex-1 overflow-y-auto">
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <PenTool className="mb-2 h-8 w-8 text-muted/20" />
              <p className="text-xs text-muted">{search ? "No matches" : "No boards yet"}</p>
            </div>
          ) : (
            filtered.map((b) => (
              <div
                key={b.id}
                className={`group border-b border-border-light px-3 py-2.5 transition-colors ${
                  selectedId === b.id ? "bg-hblue-50/60" : "hover:bg-surface-alt/50"
                }`}
              >
                {renamingId === b.id ? (
                  <input
                    ref={renameRef}
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    onBlur={() => commitRename(b.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") commitRename(b.id);
                      if (e.key === "Escape") setRenamingId(null);
                    }}
                    className="w-full rounded border border-hblue-300 bg-surface px-1.5 py-1 text-sm text-foreground focus:outline-none"
                  />
                ) : (
                  <button
                    onClick={() => setSelectedId(b.id)}
                    onDoubleClick={() => { setRenamingId(b.id); setRenameDraft(b.name); }}
                    className="flex w-full flex-col gap-1 text-left"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="flex-1 truncate text-sm font-medium text-foreground">{b.name}</span>
                      <span className="flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                        <span
                          role="button"
                          tabIndex={0}
                          onClick={(e) => { e.stopPropagation(); setRenamingId(b.id); setRenameDraft(b.name); }}
                          className="rounded p-0.5 text-muted/50 hover:text-foreground"
                          title="Rename"
                        >
                          <Pencil className="h-3 w-3" />
                        </span>
                        <span
                          role="button"
                          tabIndex={0}
                          onClick={(e) => { e.stopPropagation(); handleDelete(b.id, b.name); }}
                          className="rounded p-0.5 text-muted/50 hover:text-danger"
                          title="Delete"
                        >
                          <Trash2 className="h-3 w-3" />
                        </span>
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-muted">
                      {b.updatedAt && (
                        <span className="flex items-center gap-0.5"><Clock className="h-2.5 w-2.5" />{relTime(b.updatedAt)}</span>
                      )}
                    </div>
                  </button>
                )}
              </div>
            ))
          )}
        </div>

        <div className="flex items-center gap-1.5 border-t border-border-light px-3 py-2 text-[10px] text-muted">
          <Users className="h-3 w-3" /> Boards are shared and save automatically.
        </div>
      </div>

      {/* ─── Canvas ─── */}
      <div className="min-w-0 flex-1">
        {selectedId ? (
          <BoardCanvas key={selectedId} boardId={selectedId} user={user} />
        ) : (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <PenTool className="mb-3 h-12 w-12 text-muted/20" />
            <h3 className="text-base font-semibold text-foreground">Whiteboards</h3>
            <p className="mt-1 max-w-sm text-sm text-muted">
              Create a board to sketch ideas together in real time.
            </p>
            <button
              onClick={handleCreate}
              className="hud-btn hud-btn--primary mt-4 flex items-center gap-1.5 px-4 py-2 text-sm"
            >
              <Plus className="h-4 w-4" /> New Board
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
