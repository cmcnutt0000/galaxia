"use client";

import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Plus,
  Search,
  FileText,
  Trash2,
  X,
  Pencil,
  Save,
  Sparkles,
  RefreshCw,
  Tag,
  Users,
  Calendar,
  Clock,
  ChevronDown,
  FolderOpen,
  LayoutTemplate,
  StickyNote,
  Pin,
  PinOff,
  RotateCcw,
  Trash,
  ListTodo,
  Check,
  ArrowLeft,
  Mic,
  Square,
} from "lucide-react";
import type { Note, NoteTemplate, PMProject, PMMember, ExtractedTaskSuggestion, TaskPriority } from "@/types/pm";
import * as store from "@/lib/pm-client";
import { toast } from "sonner";
import { useYjsText } from "@/lib/use-yjs";
import { useDebouncedCallback } from "@/lib/use-debounced-callback";
import { useStreamingTranscriber } from "@/lib/use-streaming-transcriber";
import type { TiptapEditorHandle } from "./TiptapCollabEditor";
import dynamic from "next/dynamic";
const TiptapCollabEditor = dynamic(() => import("./TiptapCollabEditor"), { ssr: false });
import { usePresence, getEditorsForItem } from "@/lib/use-presence";
import PresenceDots from "./PresenceDots";
import { ResizablePanelGroup, ResizablePanel as ResPane, ResizableHandle } from "@/components/ui/resizable";
import { DateInput } from "@/components/ui/date-input";

const NOTE_CATEGORIES = ["check-in", "meeting", "networking", "professional development", "other"];

// Distinct solid chip colors per category, with light/dark text for contrast.
const TAG_STYLES: Record<string, string> = {
  "check-in": "bg-hblue-600 text-white",
  "meeting": "bg-violet-600 text-white",
  "networking": "bg-emerald-600 text-white",
  "professional development": "bg-amber-400 text-amber-950",
  "other": "bg-slate-500 text-white",
};
function tagStyle(tag: string): string {
  return TAG_STYLES[tag] ?? "bg-slate-500 text-white";
}

/** Seconds → "m:ss" for the live recording timer. */
function fmtElapsed(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

type ListRow =
  | { kind: "header"; id: string; variant: "pinned" | "all" }
  | { kind: "note"; note: Note };

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

interface NotesViewProps {
  user: { name: string; email: string };
}

export default function NotesView({ user }: NotesViewProps) {
  const [notes, setNotes] = useState<Note[]>([]);
  const [templates, setTemplates] = useState<NoteTemplate[]>([]);
  const [projects, setProjects] = useState<PMProject[]>([]);
  const [members, setMembers] = useState<PMMember[]>([]);
  const [ready, setReady] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [search, setSearch] = useState("");
  const [filterProject, setFilterProject] = useState<string | "all">("all");
  const [showTemplates, setShowTemplates] = useState(false);
  const [showNewTemplate, setShowNewTemplate] = useState(false);
  const [showTrash, setShowTrash] = useState(false);
  const [trashedNotes, setTrashedNotes] = useState<Note[]>([]);
  const [sortBy, setSortBy] = useState<"edited" | "meeting">("edited");

  const { others, setMyPresence } = usePresence(user);
  // Sidebar rows carry only a truncated content preview; the full body is fetched
  // on demand when a note is opened.
  const [selectedFull, setSelectedFull] = useState<Note | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listScrollRef = useRef<HTMLDivElement>(null);

  // Load the full note (with body) whenever the selection changes.
  useEffect(() => {
    if (!selectedId) { setSelectedFull(null); return; }
    let cancelled = false;
    store.getNote(selectedId).then((full) => { if (!cancelled) setSelectedFull(full); });
    return () => { cancelled = true; };
  }, [selectedId]);

  // Cmd/Ctrl+K (or "/" when not already typing) focuses the note search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (e.key === "/" && !mod) {
        const t = e.target as HTMLElement | null;
        const typing = !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
        if (!typing) { e.preventDefault(); searchRef.current?.focus(); }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Broadcast presence when editing
  useEffect(() => {
    if (editing && selectedId) {
      setMyPresence("notes", selectedId);
    } else {
      setMyPresence("notes", null);
    }
  }, [editing, selectedId, setMyPresence]);

  // Static lists rarely change while the Notes tab is open — load them once.
  const loadStatic = useCallback(async () => {
    const [t, p, m] = await Promise.all([
      store.listNoteTemplates(),
      store.listProjects(),
      store.listMembers(),
    ]);
    setTemplates(t);
    setProjects(p);
    setMembers(m);
  }, []);

  // Notes + trash are what mutate — reload just these after a change.
  // The main list uses lightweight summaries (no full bodies).
  const reloadNotes = useCallback(async () => {
    const [n, tr] = await Promise.all([store.listNoteSummaries(), store.listTrashedNotes()]);
    setNotes(n);
    setTrashedNotes(tr);
  }, []);

  // After a save: refresh the summary list AND the open note's full body.
  const refreshSelected = useCallback(async () => {
    await reloadNotes();
    if (selectedId) setSelectedFull(await store.getNote(selectedId));
  }, [reloadNotes, selectedId]);

  const loadData = useCallback(async () => {
    await Promise.all([loadStatic(), reloadNotes()]);
    setReady(true);
  }, [loadStatic, reloadNotes]);

  useEffect(() => { loadData(); }, [loadData]);

  // When background revalidation detects server-side changes, refresh the list.
  useEffect(() => store.onPmDataRevalidated(() => { void reloadNotes(); }), [reloadNotes]);

  const filtered = notes.filter((n) => {
    if (filterProject !== "all") {
      if (filterProject.startsWith("cat:")) {
        // Filter by note category (stored in tags)
        if (!n.tags.includes(filterProject.slice(4))) return false;
      } else {
        // Filter by project ID
        if (!n.projectIds.includes(filterProject)) return false;
      }
    }
    if (search) {
      const q = search.toLowerCase();
      return n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q);
    }
    return true;
  });

  // Flatten pinned/unpinned (with section headers) into a single row list for
  // virtualization — the list can be 600+ rows.
  const listRows = useMemo<ListRow[]>(() => {
    const cmp = sortBy === "meeting"
      ? (a: Note, b: Note) => (b.noteDate || "").localeCompare(a.noteDate || "")
      : (a: Note, b: Note) => (b.updatedAt || "").localeCompare(a.updatedAt || "");
    const pinned = filtered.filter((n) => n.pinned).sort(cmp);
    const unpinned = filtered.filter((n) => !n.pinned).sort(cmp);
    const rows: ListRow[] = [];
    if (pinned.length > 0) {
      rows.push({ kind: "header", id: "h-pinned", variant: "pinned" });
      for (const n of pinned) rows.push({ kind: "note", note: n });
      if (unpinned.length > 0) rows.push({ kind: "header", id: "h-all", variant: "all" });
    }
    for (const n of unpinned) rows.push({ kind: "note", note: n });
    return rows;
  }, [filtered, sortBy]);

  const rowVirtualizer = useVirtualizer({
    count: listRows.length,
    getScrollElement: () => listScrollRef.current,
    estimateSize: () => 100,
    overscan: 10,
    getItemKey: (i) => {
      const r = listRows[i];
      return r.kind === "header" ? r.id : r.note.id;
    },
  });

  const handleCreate = async (templateId?: string) => {
    const template = templateId ? templates.find((t) => t.id === templateId) : null;
    const today = new Date().toISOString().split("T")[0];
    const note = await store.createNote({
      title: template ? template.name : "Untitled Note",
      content: template?.content || "",
      templateId: templateId || null,
      projectIds: [],
      attendees: [],
      tags: template?.defaultTags || [],
      noteDate: today,
      noteTime: null,
      summary: "",
      pinned: false,
      createdBy: user.email,
    });
    await reloadNotes();
    setSelectedId(note.id);
    setEditing(true);
  };

  const handleTogglePin = async (id: string, currentPinned: boolean) => {
    // Optimistic: flip locally, then persist; reconcile from server on failure.
    setNotes((prev) => prev.map((n) => (n.id === id ? { ...n, pinned: !currentPinned } : n)));
    try {
      await store.updateNote(id, { pinned: !currentPinned });
    } catch {
      await reloadNotes();
    }
  };

  const handleDelete = async (id: string) => {
    await store.deleteNote(id);
    if (selectedId === id) { setSelectedId(null); setEditing(false); }
    await reloadNotes();
  };

  const handleRestore = async (id: string) => {
    await store.restoreNote(id);
    await reloadNotes();
  };

  const handlePermanentDelete = async (id: string) => {
    await store.permanentlyDeleteNote(id);
    await reloadNotes();
  };

  const handleEmptyTrash = async () => {
    await store.emptyNoteTrash();
    await reloadNotes();
  };

  const handleDeleteTemplate = async (id: string, name: string) => {
    if (!window.confirm(`Delete the "${name}" template? This won't affect notes already created from it.`)) return;
    await store.deleteNoteTemplate(id);
    await loadStatic();
  };

  if (!ready) return null;

  return (
    <ResizablePanelGroup orientation="horizontal" className="h-full">
      {/* ─── Left: note list ─── */}
      <ResPane defaultSize={42} minSize={30} className="flex flex-col overflow-hidden bg-surface-alt/30">
        {showTrash ? (
          /* ─── Trash view ─── */
          <div className="flex flex-1 flex-col overflow-hidden">
            <div className="flex items-center justify-between border-b border-border px-4 py-3 sm:px-6 lg:px-8 xl:px-12">
              <button
                onClick={() => { setShowTrash(false); setSelectedId(null); setEditing(false); }}
                className="flex items-center gap-1.5 text-sm font-semibold text-foreground transition-colors hover:text-hblue-600"
              >
                <ArrowLeft className="h-4 w-4" /> Trash
              </button>
              {trashedNotes.length > 0 && (
                <button
                  onClick={handleEmptyTrash}
                  className="text-[11px] font-medium text-danger hover:text-danger/80"
                >
                  Empty trash ({trashedNotes.length})
                </button>
              )}
            </div>
            <div className="flex-1 overflow-y-auto">
              {trashedNotes.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 text-center">
                  <Trash className="mb-2 h-8 w-8 text-muted/20" />
                  <p className="text-xs text-muted">Trash is empty</p>
                </div>
              ) : (
                <div className="divide-y divide-border-light">
                  {trashedNotes.map((note) => (
                    <div key={note.id} className="flex items-center gap-2 px-4 py-3 sm:px-6 lg:px-8 xl:px-12">
                      <div className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-foreground/60">{note.title || "Untitled"}</span>
                        {note.noteDate && <span className="text-[11px] text-muted">{note.noteDate}</span>}
                      </div>
                      <button
                        onClick={() => handleRestore(note.id)}
                        className="shrink-0 rounded p-1 text-muted transition-colors hover:bg-success-light hover:text-success"
                        title="Restore"
                      >
                        <RotateCcw className="h-3 w-3" />
                      </button>
                      <button
                        onClick={() => handlePermanentDelete(note.id)}
                        className="shrink-0 rounded p-1 text-muted transition-colors hover:bg-danger-light hover:text-danger"
                        title="Delete permanently"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <>
        {/* Search + filter + actions */}
        <div className="space-y-2 border-b border-border-light px-4 py-4 sm:px-6 lg:px-8 xl:px-12">
          <div className="flex items-center gap-1.5 rounded-md border border-border-light bg-surface px-2.5 py-1.5">
            <Search className="h-3.5 w-3.5 text-muted" />
            <input
              ref={searchRef}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Escape") { setSearch(""); (e.target as HTMLInputElement).blur(); } }}
              placeholder="Search...  (⌘K)"
              className="flex-1 bg-transparent text-xs text-foreground placeholder:text-muted/40 focus:outline-none"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <select value={filterProject} onChange={(e) => setFilterProject(e.target.value)} className="min-w-0 flex-1 rounded border border-border-light bg-surface px-2 py-1.5 text-xs text-foreground">
              <option value="all">All notes</option>
              <optgroup label="Projects">
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </optgroup>
              <optgroup label="Categories">
                {NOTE_CATEGORIES.map((c) => <option key={c} value={`cat:${c}`}>{c}</option>)}
              </optgroup>
            </select>
            <button
              onClick={() => setSortBy((s) => (s === "edited" ? "meeting" : "edited"))}
              title={sortBy === "edited" ? "Sorted by last edited — click to sort by meeting date" : "Sorted by meeting date — click to sort by last edited"}
              className="shrink-0 rounded-md border border-border-light p-1.5 text-muted transition-colors hover:bg-surface hover:text-foreground"
            >
              {sortBy === "edited" ? <Clock className="h-3.5 w-3.5" /> : <Calendar className="h-3.5 w-3.5" />}
            </button>
            <button
              onClick={() => setShowTemplates(!showTemplates)}
              className={`shrink-0 rounded-md border border-border-light p-1.5 text-muted transition-colors hover:bg-surface hover:text-foreground ${showTemplates ? "bg-hblue-50 text-hblue-600" : ""}`}
              title="Templates"
            >
              <LayoutTemplate className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={() => { setShowTrash(true); setSelectedId(null); setEditing(false); }}
              className="relative shrink-0 rounded-md border border-border-light p-1.5 text-muted transition-colors hover:bg-surface hover:text-foreground"
              title="Trash"
            >
              <Trash className="h-3.5 w-3.5" />
              {trashedNotes.length > 0 && (
                <span className="absolute -right-1 -top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-danger text-[7px] font-bold text-white">{trashedNotes.length}</span>
              )}
            </button>
            <button
              onClick={() => handleCreate()}
              className="hud-btn hud-btn--primary shrink-0 p-1.5"
              title="New note"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Templates panel */}
        {showTemplates && (
          <div className="border-b border-border bg-surface-alt/50 px-4 py-4 sm:px-6 lg:px-8 xl:px-12">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[11px] font-semibold text-muted">Templates</span>
              <button onClick={() => setShowNewTemplate(true)} className="text-[11px] text-hblue-500 hover:text-hblue-600">+ New</button>
            </div>
            {templates.map((t) => (
              <div key={t.id} className="group flex items-center rounded-md hover:bg-surface">
                <button
                  onClick={() => { handleCreate(t.id); setShowTemplates(false); }}
                  className="flex flex-1 items-center gap-2 px-2 py-1.5 text-left text-[13px] text-foreground/80"
                >
                  <LayoutTemplate className="h-3.5 w-3.5 shrink-0 text-muted/50" />
                  <span className="truncate">{t.name}</span>
                </button>
                <button
                  onClick={() => handleDeleteTemplate(t.id, t.name)}
                  className="mr-1 shrink-0 rounded p-1 text-muted/40 opacity-0 transition-colors hover:bg-danger-light hover:text-danger group-hover:opacity-100"
                  title="Delete template"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
            {showNewTemplate && (
              <NewTemplateForm
                onSave={async (data) => { await store.createNoteTemplate(data); setShowNewTemplate(false); await loadData(); }}
                onCancel={() => setShowNewTemplate(false)}
              />
            )}
          </div>
        )}

        {/* Notes list (virtualized) */}
        <div ref={listScrollRef} className="no-scrollbar flex-1 overflow-y-auto">
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <StickyNote className="mb-2 h-8 w-8 text-muted/20" />
              <p className="text-xs text-muted">No notes</p>
            </div>
          ) : (
            <div style={{ height: rowVirtualizer.getTotalSize(), position: "relative", width: "100%" }}>
              {rowVirtualizer.getVirtualItems().map((vi) => {
                const r = listRows[vi.index];
                return (
                  <div
                    key={vi.key}
                    data-index={vi.index}
                    ref={rowVirtualizer.measureElement}
                    style={{ position: "absolute", top: 0, left: 0, width: "100%", transform: `translateY(${vi.start}px)` }}
                  >
                    {r.kind === "header" ? (
                      r.variant === "pinned" ? (
                        <div className="flex items-center gap-1.5 bg-amber-50/60 px-4 py-1.5 sm:px-6 lg:px-8 xl:px-12">
                          <Pin className="h-3 w-3 text-amber-500" />
                          <span className="text-[11px] font-semibold text-amber-600">Pinned</span>
                        </div>
                      ) : (
                        <div className="bg-surface-alt/20 px-4 py-1.5 sm:px-6 lg:px-8 xl:px-12">
                          <span className="text-[11px] font-semibold text-muted/50">All notes</span>
                        </div>
                      )
                    ) : (
                      <div className="border-b border-border-light">
                        <NoteListItem
                          note={r.note}
                          selected={selectedId === r.note.id}
                          members={members}
                          others={others}
                          onSelect={() => { setSelectedId(r.note.id); setEditing(false); }}
                          onOpen={() => { setSelectedId(r.note.id); setEditing(true); }}
                          onTogglePin={() => handleTogglePin(r.note.id, r.note.pinned)}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
          </>
        )}
      </ResPane>
      <ResizableHandle withHandle />

      {/* ─── Right: note detail ─── */}
      <ResPane defaultSize={58} minSize={40} className="flex flex-col overflow-hidden">
        {selectedId && selectedFull && selectedFull.id === selectedId ? (
          <NoteDetail
            key={selectedFull.id}
            note={selectedFull}
            projects={projects}
            members={members}
            editing={editing}
            user={user}
            onEdit={() => setEditing(true)}
            onExitEdit={() => setEditing(false)}
            onAfterSave={refreshSelected}
            onDelete={() => handleDelete(selectedFull.id)}
            onSummarized={refreshSelected}
            onTogglePin={() => handleTogglePin(selectedFull.id, selectedFull.pinned)}
          />
        ) : selectedId ? (
          <div className="flex flex-1 items-center justify-center text-sm text-muted">
            <RefreshCw className="mr-2 h-4 w-4 animate-spin" /> Loading note…
          </div>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center text-center">
            <StickyNote className="mb-3 h-12 w-12 text-muted/20" />
            <h3 className="text-base font-semibold text-foreground">Notes</h3>
            <p className="mt-1 max-w-sm text-sm text-muted">
              Select a note or create a new one from a template.
            </p>
          </div>
        )}
      </ResPane>
    </ResizablePanelGroup>
  );
}

// ---------------------------------------------------------------------------
// Note list item
// ---------------------------------------------------------------------------

function NoteListItem({
  note, selected, members, others, onSelect, onOpen, onTogglePin,
}: {
  note: Note; selected: boolean; members: PMMember[];
  others: ReturnType<typeof usePresence>["others"];
  onSelect: () => void; onOpen: () => void; onTogglePin: () => void;
}) {
  const attendeeNames = note.attendees
    .map((id) => members.find((m) => m.id === id)?.name.split(" ")[0])
    .filter(Boolean)
    .join(", ");
  return (
    <button
      onClick={onSelect}
      onDoubleClick={onOpen}
      className={`group flex w-full flex-col gap-0.5 px-4 py-5 text-left transition-colors sm:px-6 lg:px-8 xl:px-12 ${
        selected ? "bg-hblue-50/50" : "hover:bg-surface-alt/50"
      }`}
    >
      <div className="flex items-center gap-1.5">
        {note.pinned && <Pin className="h-3 w-3 shrink-0 text-amber-500" />}
        <span className="flex-1 text-sm font-medium text-foreground">{note.title || "Untitled"}</span>
        <button
          onClick={(e) => { e.stopPropagation(); onTogglePin(); }}
          className={`shrink-0 rounded p-0.5 transition-opacity ${
            note.pinned
              ? "text-amber-500 hover:text-amber-600"
              : "text-muted/30 opacity-0 hover:text-foreground group-hover:opacity-100"
          }`}
          title={note.pinned ? "Unpin note" : "Pin note"}
        >
          {note.pinned ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
        </button>
        <PresenceDots editors={getEditorsForItem(others, note.id)} />
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
        {note.noteDate && <span>{note.noteDate}</span>}
        {note.updatedAt && (
          <span className="flex items-center gap-0.5 text-muted/70" title="Last edited">
            <Clock className="h-3 w-3 shrink-0" />
            {note.updatedAt.slice(0, 10)}
          </span>
        )}
        {note.attendees.length > 0 && (
          <span className="flex min-w-0 items-center gap-1">
            <Users className="h-3 w-3 shrink-0" />
            <span className="truncate">({note.attendees.length}) {attendeeNames}</span>
          </span>
        )}
      </div>
      {note.tags.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {note.tags.slice(0, 3).map((t) => (
            <span key={t} className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${tagStyle(t)}`}>{t}</span>
          ))}
        </div>
      )}
      {note.summary ? (
        <div className="mt-1.5 text-xs leading-relaxed text-foreground/50 [&_ul]:my-0 [&_ul]:pl-3.5 [&_ul]:list-disc [&_ol]:my-0 [&_ol]:pl-3.5 [&_li]:my-0 [&_p]:my-0">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{note.summary}</ReactMarkdown>
        </div>
      ) : (
        contentSnippet(note.content) && (
          <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-foreground/40">{contentSnippet(note.content)}</p>
        )
      )}
    </button>
  );
}

/** First meaningful line of a note's markdown body, lightly de-marked, for list previews. */
function contentSnippet(content: string): string {
  const line = content
    .split("\n")
    .map((l) => l.replace(/^[#>\-*+\s]+/, "").replace(/[*_`]+/g, "").trim())
    .find((l) => l.length > 0);
  return line ? (line.length > 140 ? `${line.slice(0, 140)}…` : line) : "";
}

// ---------------------------------------------------------------------------
// Note detail / editor
// ---------------------------------------------------------------------------

type SaveState = "idle" | "unsaved" | "saving" | "saved" | "conflict" | "error";

function SaveStatus({ state }: { state: SaveState }) {
  if (state === "idle") return null;
  const map: Record<Exclude<SaveState, "idle">, { label: string; cls: string; spin?: boolean }> = {
    unsaved: { label: "Unsaved…", cls: "text-muted" },
    saving: { label: "Saving…", cls: "text-muted", spin: true },
    saved: { label: "Saved", cls: "text-success" },
    conflict: { label: "Conflict", cls: "text-amber-600" },
    error: { label: "Save failed", cls: "text-danger" },
  };
  const s = map[state];
  return (
    <span className={`flex items-center gap-1 text-[11px] ${s.cls}`}>
      {s.spin ? <RefreshCw className="h-3 w-3 animate-spin" /> : state === "saved" ? <Check className="h-3 w-3" /> : null}
      {s.label}
    </span>
  );
}

function NoteDetail({
  note, projects, members, editing, user, onEdit, onExitEdit, onAfterSave, onDelete, onSummarized, onTogglePin,
}: {
  note: Note; projects: PMProject[]; members: PMMember[];
  editing: boolean; user: { name: string; email: string };
  onEdit: () => void; onExitEdit: () => void;
  onAfterSave: () => void | Promise<void>; onDelete: () => void;
  onSummarized: () => void; onTogglePin: () => void;
}) {
  const [title, setTitle] = useYjsText(`note-title-${note.id}`, "title", note.title);
  const [content, setContent] = useState(note.content);
  const [noteDate, setNoteDate] = useState(note.noteDate || "");
  const [noteTime, setNoteTime] = useState(note.noteTime || "");
  const [attendees, setAttendees] = useState(note.attendees);
  const [projectIds, setProjectIds] = useState(note.projectIds);
  const [tags, setTags] = useState(note.tags);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [summarizing, setSummarizing] = useState(false);
  const transcriber = useStreamingTranscriber();
  const [transcribing, setTranscribing] = useState(false);
  // Handle to the live editor (only mounted while editing) so a finished
  // transcript can be injected through Tiptap instead of the DB.
  const editorHandleRef = useRef<TiptapEditorHandle | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [suggestions, setSuggestions] = useState<ExtractedTaskSuggestion[]>([]);
  const [creatingIndex, setCreatingIndex] = useState<number | null>(null);
  const [creatingAll, setCreatingAll] = useState(false);
  // Keys ("projectId::lowercased name") of existing active tasks — used to flag
  // likely duplicates among extracted-task suggestions.
  const [existingTaskKeys, setExistingTaskKeys] = useState<Set<string>>(new Set());

  // Serialized snapshot of what's already persisted, to detect "dirty".
  const lastSavedRef = useRef("");

  const buildPayload = useCallback(
    (): Partial<Omit<Note, "id" | "createdAt" | "updatedAt" | "version">> => ({
      title, content,
      noteDate: noteDate || null, noteTime: noteTime || null,
      attendees, projectIds, tags,
    }),
    [title, content, noteDate, noteTime, attendees, projectIds, tags],
  );

  const baselineFor = (n: Note) => JSON.stringify({
    title: n.title, content: n.content,
    noteDate: n.noteDate || null, noteTime: n.noteTime || null,
    attendees: n.attendees, projectIds: n.projectIds, tags: n.tags,
  });

  // Reset local fields from the note whenever it changes while NOT actively editing.
  useEffect(() => {
    if (!editing) {
      setContent(note.content);
      setNoteDate(note.noteDate || ""); setNoteTime(note.noteTime || "");
      setAttendees(note.attendees); setProjectIds(note.projectIds);
      setTags(note.tags);
      lastSavedRef.current = baselineFor(note);
      setSaveState("idle");
    }
    setSuggestions([]);
  }, [note, editing]);

  // Persist current state (last-write-wins). Body + title converge live across
  // editors via Yjs, so there's no clobber to guard against; metadata is
  // simply last-write-wins.
  const persist = useCallback(
    async (opts: { exitAfter?: boolean }): Promise<boolean> => {
      const payload = buildPayload();
      const body = JSON.stringify(payload);
      setSaveState("saving");
      try {
        await store.updateNote(note.id, payload);
        lastSavedRef.current = body;
        setSaveState("saved");
        // Only refresh the list (heavy) on explicit save / exit; autosave stays quiet.
        if (opts.exitAfter) { await onAfterSave(); onExitEdit(); }
        return true;
      } catch {
        setSaveState("error");
        toast.error("Couldn't save note — check your connection.");
        return false;
      }
    },
    [note.id, buildPayload, onAfterSave, onExitEdit],
  );

  const debouncedSave = useDebouncedCallback(() => { void persist({}); }, 1200);

  // Autosave: when an editable field changes during editing, schedule a save.
  useEffect(() => {
    if (!editing) return;
    if (JSON.stringify(buildPayload()) === lastSavedRef.current) return;
    setSaveState("unsaved");
    debouncedSave.trigger();
  }, [editing, buildPayload, debouncedSave]);

  // Flush a final save when navigating away from this note mid-edit (no data loss).
  const leaveRef = useRef<{ id: string; dirty: boolean; payload: Partial<Note> }>({
    id: note.id, dirty: false, payload: {},
  });
  useEffect(() => {
    leaveRef.current = {
      id: note.id,
      dirty: editing && JSON.stringify(buildPayload()) !== lastSavedRef.current,
      payload: buildPayload(),
    };
  });
  useEffect(() => {
    const id = note.id;
    return () => {
      const s = leaveRef.current;
      if (s.dirty && s.id === id) {
        void store.updateNote(id, s.payload);
      }
    };
  }, [note.id]);

  const handleSave = () => { debouncedSave.cancel(); void persist({ exitAfter: true }); };
  const handleDoneEditing = () => { debouncedSave.cancel(); void persist({ exitAfter: true }); };

  // Keyboard shortcuts while editing: Cmd/Ctrl+S saves, Escape finishes editing.
  // A ref holds the latest handlers so the listener binds once per edit session.
  const editActionsRef = useRef({ save: () => {}, done: () => {} });
  useEffect(() => { editActionsRef.current = { save: handleSave, done: handleDoneEditing }; });
  useEffect(() => {
    if (!editing) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        editActionsRef.current.save();
      } else if (e.key === "Escape") {
        editActionsRef.current.done();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing]);

  // Append a finished, speaker-labeled transcript to the note. While editing, go
  // through the live Tiptap editor (the Yjs doc is the source of truth then);
  // otherwise write straight to the DB like the Summarize flow does.
  const appendTranscript = async (transcript: string, speakers: number) => {
    const stamp = new Date().toLocaleString();
    const sp = speakers ? ` · ${speakers} speaker${speakers === 1 ? "" : "s"}` : "";
    const block = `## Transcript — ${stamp}${sp}\n\n${transcript}\n`;
    if (editing && editorHandleRef.current) {
      editorHandleRef.current.appendMarkdown(block);
      toast.success("Transcript added to note");
      return;
    }
    const newContent = note.content?.trim() ? `${note.content.replace(/\s+$/, "")}\n\n${block}` : block;
    await store.updateNote(note.id, { content: newContent });
    store.invalidatePmCache();
    await onAfterSave();
    toast.success("Transcript added to note");
  };

  const handleToggleRecord = async () => {
    if (transcriber.state === "recording") {
      setTranscribing(true);
      try {
        const result = await transcriber.stop();
        if (!result || !result.transcript.trim()) {
          toast.info("No speech detected in the recording.");
          return;
        }
        await appendTranscript(result.transcript.trim(), result.speakers);
      } catch (e) {
        toast.error(`Couldn't finish transcript: ${e instanceof Error ? e.message : "unknown error"}`);
      } finally {
        setTranscribing(false);
      }
      return;
    }
    const r = await transcriber.start();
    if (!r.started) {
      if (transcriber.error) toast.error(transcriber.error);
      return;
    }
    if (!r.systemAudio) {
      toast.info("Recording mic only. To capture computer audio, pick a tab/screen and check “Share audio.”");
    }
  };

  const handleSummarize = async () => {
    setSummarizing(true);
    try {
      const res = await fetch("/api/notes/summarize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ noteId: note.id, content: note.content, title: note.title }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.error) throw new Error(data?.error || `Request failed (${res.status})`);
      // The summarize route wrote to the DB directly (not via pm-data), so the
      // read cache is stale — drop it before refreshing so the summary shows now.
      store.invalidatePmCache();
      onSummarized();
      toast.success("Summary generated");
    } catch (e) {
      toast.error(`Couldn't summarize: ${e instanceof Error ? e.message : "unknown error"}`);
    } finally {
      setSummarizing(false);
    }
  };

  const handleExtractTasks = async () => {
    setExtracting(true);
    setSuggestions([]);
    try {
      const res = await fetch("/api/notes/extract-tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ noteId: note.id, content: note.content, title: note.title }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.error) throw new Error(data?.error || `Request failed (${res.status})`);
      if (data.success && Array.isArray(data.suggestions)) {
        const resolved: ExtractedTaskSuggestion[] = data.suggestions.map((s: Record<string, unknown>) => {
          const aName = (s.assignee as string) || "";
          const pIdent = (s.project as string) || "";
          const aLower = aName.toLowerCase();
          const pLower = pIdent.toLowerCase();
          return {
            name: (s.name as string) || "",
            description: (s.description as string) || "",
            assigneeName: aName,
            assigneeId: members.find((m) => m.name.toLowerCase() === aLower || m.name.toLowerCase().startsWith(aLower))?.id || null,
            projectIdentifier: pIdent,
            projectId: projects.find((p) => p.identifier.toLowerCase() === pLower || p.name.toLowerCase() === pLower)?.id || null,
            priority: ((s.priority as string) || "medium") as TaskPriority,
            targetDate: (s.targetDate as string) || null,
          };
        });
        setSuggestions(resolved);
        if (resolved.length === 0) toast.info("No actionable tasks found in this note.");
        // Snapshot existing active task names per project to flag likely duplicates.
        try {
          const tasks = await store.listTasks();
          setExistingTaskKeys(new Set(
            tasks
              .filter((t) => t.stateGroup !== "completed" && t.stateGroup !== "cancelled")
              .map((t) => `${t.projectId}::${t.name.trim().toLowerCase()}`),
          ));
        } catch { /* dedupe hint is best-effort */ }
      }
    } catch (e) {
      toast.error(`Couldn't extract tasks: ${e instanceof Error ? e.message : "unknown error"}`);
    } finally {
      setExtracting(false);
    }
  };

  const updateSuggestion = (index: number, updates: Partial<ExtractedTaskSuggestion>) => {
    setSuggestions((prev) => prev.map((s, i) => i === index ? { ...s, ...updates } : s));
  };

  const removeSuggestion = (index: number) => {
    setSuggestions((prev) => prev.filter((_, i) => i !== index));
  };

  const handleCreateTask = async (index: number) => {
    const s = suggestions[index];
    if (!s.name.trim() || !s.projectId) return;
    setCreatingIndex(index);
    try {
      await store.createTask({
        projectId: s.projectId,
        name: s.name,
        description: s.description,
        priority: s.priority,
        stateGroup: "unstarted",
        stateName: "Todo",
        assignees: s.assigneeId ? [s.assigneeId] : [],
        output: [],
        labels: [],
        startDate: null,
        targetDate: s.targetDate,
        parentId: null,
        dependencies: [],
        progress: 0,
      });
      removeSuggestion(index);
      toast.success(`Task created: ${s.name}`);
    } catch {
      toast.error(`Couldn't create task: ${s.name}`);
    } finally {
      setCreatingIndex(null);
    }
  };

  const handleCreateAllTasks = async () => {
    setCreatingAll(true);
    let created = 0, failed = 0;
    try {
      for (let i = suggestions.length - 1; i >= 0; i--) {
        const s = suggestions[i];
        if (!s.name.trim() || !s.projectId) continue;
        try {
          await store.createTask({
            projectId: s.projectId,
            name: s.name,
            description: s.description,
            priority: s.priority,
            stateGroup: "unstarted",
            stateName: "Todo",
            assignees: s.assigneeId ? [s.assigneeId] : [],
            output: [],
            labels: [],
            startDate: null,
            targetDate: s.targetDate,
            parentId: null,
            dependencies: [],
            progress: 0,
          });
          created++;
        } catch { failed++; }
      }
      setSuggestions([]);
      if (created) toast.success(`Created ${created} task${created === 1 ? "" : "s"}`);
      if (failed) toast.error(`${failed} task${failed === 1 ? "" : "s"} failed to create`);
    } finally {
      setCreatingAll(false);
    }
  };

  const toggleAttendee = (id: string) => {
    setAttendees(attendees.includes(id) ? attendees.filter((a) => a !== id) : [...attendees, id]);
  };

  const toggleProject = (id: string) => {
    setProjectIds(projectIds.includes(id) ? projectIds.filter((p) => p !== id) : [...projectIds, id]);
  };

  return (
    <>
      {/* Toolbar */}
      <div className="flex items-center justify-between border-b border-border px-20 py-3">
        <div className="flex items-center gap-2 text-[10px] text-muted">
          {note.noteDate && <span className="flex items-center gap-1"><Calendar className="h-3 w-3" />{note.noteDate}</span>}
          {note.attendees.length > 0 && (
            <span className="flex items-center gap-1">
              <Users className="h-3 w-3" />
              {note.attendees.map((id) => members.find((m) => m.id === id)?.name.split(" ")[0]).filter(Boolean).join(", ")}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={onTogglePin}
            className={`flex items-center gap-1 rounded-md px-2 py-1 text-xs ${
              note.pinned
                ? "text-amber-500 hover:bg-amber-50 hover:text-amber-600"
                : "text-muted hover:bg-surface-alt hover:text-foreground"
            }`}
            title={note.pinned ? "Unpin note" : "Pin note"}
          >
            {note.pinned ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
            {note.pinned ? "Unpin" : "Pin"}
          </button>
          <button
            onClick={handleToggleRecord}
            disabled={transcriber.state === "connecting" || transcriber.state === "finalizing" || transcribing}
            title={
              transcriber.state === "recording"
                ? "Stop & transcribe"
                : "Record & transcribe — mic + computer audio (with speaker labels)"
            }
            className={`flex items-center gap-1 rounded-md px-2 py-1 text-xs ${
              transcriber.state === "recording"
                ? "bg-danger text-white hover:bg-danger/90"
                : "text-muted hover:bg-surface-alt hover:text-foreground"
            }`}
          >
            {transcribing || transcriber.state === "finalizing" ? (
              <><RefreshCw className="h-3 w-3 animate-spin" /> Transcribing…</>
            ) : transcriber.state === "recording" ? (
              <><Square className="h-3 w-3 fill-current" /> Stop · {fmtElapsed(transcriber.elapsedSec)}</>
            ) : transcriber.state === "connecting" ? (
              <><RefreshCw className="h-3 w-3 animate-spin" /> Starting…</>
            ) : (
              <><Mic className="h-3 w-3" /> Record</>
            )}
          </button>
          {!editing && note.content.trim() && (
            <>
              <button
                onClick={handleExtractTasks}
                disabled={extracting}
                className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted hover:bg-surface-alt hover:text-foreground"
              >
                {extracting ? <RefreshCw className="h-3 w-3 animate-spin" /> : <ListTodo className="h-3 w-3" />}
                {extracting ? "Extracting..." : "Extract Tasks"}
              </button>
              <button
                onClick={handleSummarize}
                disabled={summarizing}
                className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted hover:bg-surface-alt hover:text-foreground"
              >
                {summarizing ? <RefreshCw className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                {summarizing ? "Summarizing..." : "Summarize"}
              </button>
            </>
          )}
          {editing ? (
            <>
              <SaveStatus state={saveState} />
              <button onClick={handleSave} title="Save (⌘S)" className="flex items-center gap-1 rounded-md bg-success px-3 py-1 text-xs font-medium text-white"><Save className="h-3 w-3" />Save</button>
              <button onClick={handleDoneEditing} title="Finish editing (Esc)" className="rounded-md px-2 py-1 text-xs text-muted hover:text-foreground">Done</button>
            </>
          ) : (
            <button onClick={onEdit} className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted hover:bg-surface-alt hover:text-foreground"><Pencil className="h-3 w-3" />Edit</button>
          )}
          <button onClick={onDelete} className="rounded-md p-1 text-muted hover:bg-danger-light hover:text-danger"><Trash2 className="h-3 w-3" /></button>
        </div>
      </div>

      {/* Live recording bar — shows the streaming transcript as it comes in */}
      {(transcriber.state === "recording" || transcriber.state === "finalizing") && (
        <div className="flex items-center gap-2 border-b border-danger/30 bg-danger-light/60 px-20 py-1.5">
          <span className="flex h-2 w-2 shrink-0 animate-pulse rounded-full bg-danger" />
          <span className="shrink-0 text-[10px] font-semibold text-danger">
            {transcriber.state === "finalizing" ? "Finishing…" : "Recording"}
          </span>
          <span className="min-w-0 flex-1 truncate text-xs text-foreground/60" title={transcriber.liveText}>
            {transcriber.liveText || "Listening…"}
          </span>
        </div>
      )}

      <div className="flex flex-1 overflow-hidden">
        {/* Content area */}
        <div className="flex-1 overflow-y-auto">
          {editing ? (
            <div className="flex h-full flex-col">
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="border-b border-border-light px-4 py-4 text-lg font-semibold text-foreground focus:outline-none sm:px-6 lg:px-8 xl:px-12"
                placeholder="Note title..."
              />
              <TiptapCollabEditor
                docId={`note-tt-${note.id}`}
                fieldName="content"
                initialValue={note.content}
                user={user}
                onChange={setContent}
                placeholder="Start writing..."
                className="flex-1"
                showStatus={false}
                onEditorReady={(h) => { editorHandleRef.current = h; }}
              />
            </div>
          ) : (
            <div className="px-4 py-6 sm:px-6 lg:px-8 xl:px-12">
              <h1
                onDoubleClick={onEdit}
                title="Double-click to edit"
                className="mb-2 cursor-text text-lg font-semibold text-foreground"
              >{note.title || "Untitled"}</h1>
              {(note.projectIds.length > 0 || note.tags.length > 0) && (
                <div className="mb-4 flex flex-wrap items-center gap-1.5">
                  {note.projectIds.map((id) => {
                    const p = projects.find((pr) => pr.id === id);
                    if (!p) return null;
                    return (
                      <span key={id} className="inline-flex items-center gap-1.5 rounded-full border border-border-light bg-surface px-2 py-0.5 text-[11px] text-foreground/80">
                        <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: p.color }} />
                        {p.name}
                      </span>
                    );
                  })}
                  {note.tags.map((t) => (
                    <span key={t} className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${tagStyle(t)}`}>{t}</span>
                  ))}
                </div>
              )}
              {note.summary && (
                <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50/50 px-4 py-3">
                  <div className="mb-1 flex items-center gap-1 text-[10px] font-semibold text-amber-600">
                    <Sparkles className="h-3 w-3" /> Summary
                  </div>
                  <div className="wiki-content text-xs leading-relaxed text-foreground/80 [&_ul]:my-1 [&_ol]:my-1 [&_li]:my-0 [&_p]:my-1">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{note.summary}</ReactMarkdown>
                  </div>
                </div>
              )}
              {suggestions.length > 0 && (
                <div className="mb-4 rounded-lg border border-hblue-200 bg-hblue-50/50 px-4 py-3">
                  <div className="mb-3 flex items-center justify-between">
                    <div className="flex items-center gap-1 text-[10px] font-semibold text-hblue-600">
                      <ListTodo className="h-3 w-3" /> Extracted Tasks ({suggestions.length})
                    </div>
                    <div className="flex items-center gap-2">
                      {(() => {
                        const ready = suggestions.filter((s) => s.name.trim() && s.projectId).length;
                        return ready >= 2 ? (
                          <button onClick={handleCreateAllTasks} disabled={creatingAll} className="hud-btn hud-btn--primary px-2.5 py-1 text-[10px]">
                            {creatingAll ? "Creating..." : `Create All (${ready})`}
                          </button>
                        ) : null;
                      })()}
                      <button onClick={() => setSuggestions([])} className="text-[10px] text-muted hover:text-foreground">Dismiss</button>
                    </div>
                  </div>
                  <div className="space-y-2">
                    {suggestions.map((s, i) => (
                      <SuggestionCard
                        key={i}
                        suggestion={s}
                        projects={projects}
                        members={members}
                        creating={creatingIndex === i}
                        duplicate={!!s.projectId && existingTaskKeys.has(`${s.projectId}::${s.name.trim().toLowerCase()}`)}
                        onUpdate={(updates) => updateSuggestion(i, updates)}
                        onCreate={() => handleCreateTask(i)}
                        onDismiss={() => removeSuggestion(i)}
                      />
                    ))}
                  </div>
                </div>
              )}
              <article className="wiki-content">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{note.content || "*No content yet. Click Edit to start writing.*"}</ReactMarkdown>
              </article>
            </div>
          )}
        </div>

        {/* Metadata sidebar */}
        {editing && (
          <div className="w-56 shrink-0 overflow-y-auto border-l border-border bg-surface-alt/30 p-3">
            <div className="space-y-4">
              {/* Date/Time */}
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="block text-[10px] font-semibold text-muted">Date & Time</label>
                  <button
                    onClick={() => {
                      const now = new Date();
                      setNoteDate(now.toISOString().split("T")[0]);
                      setNoteTime(now.toTimeString().slice(0, 5));
                    }}
                    className="text-[9px] font-medium text-hblue-500 hover:text-hblue-600"
                  >
                    Now
                  </button>
                </div>
                <DateInput value={noteDate} onChange={(e) => setNoteDate(e.target.value)} className="mb-1 w-full rounded border border-border-light bg-surface px-2 py-1 text-xs focus:border-hblue-300 focus:outline-none" />
                <input type="time" value={noteTime} onChange={(e) => setNoteTime(e.target.value)} className="w-full rounded border border-border-light bg-surface px-2 py-1 text-xs focus:border-hblue-300 focus:outline-none" />
              </div>

              {/* Categories — projects + note types combined */}
              <div>
                <label className="mb-1 block text-[10px] font-semibold text-muted">Categories</label>
                <div className="space-y-0.5">
                  {projects.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => toggleProject(p.id)}
                      className={`flex w-full items-center gap-2 rounded px-2 py-1 text-left text-[11px] ${projectIds.includes(p.id) ? "bg-hblue-50 font-medium text-hblue-700" : "text-foreground/70 hover:bg-surface"}`}
                    >
                      <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: p.color }} />
                      {p.name}
                    </button>
                  ))}
                  <div className="my-1 border-t border-border-light" />
                  {NOTE_CATEGORIES.map((cat) => {
                    const active = tags.includes(cat);
                    return (
                      <button
                        key={cat}
                        onClick={() => setTags(active ? tags.filter((x) => x !== cat) : [...tags, cat])}
                        className={`flex w-full items-center gap-2 rounded px-2 py-1 text-left text-[11px] ${active ? "bg-amber-50 font-medium text-amber-700" : "text-foreground/70 hover:bg-surface"}`}
                      >
                        <span className="h-2.5 w-2.5 rounded-sm bg-amber-300" />
                        {cat}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Attendees */}
              <div>
                <label className="mb-1 block text-[10px] font-semibold text-muted">Attendees</label>
                <div className="space-y-0.5">
                  {members.map((m) => (
                    <button
                      key={m.id}
                      onClick={() => toggleAttendee(m.id)}
                      className={`flex w-full items-center gap-2 rounded px-2 py-1 text-left text-[11px] ${attendees.includes(m.id) ? "bg-hblue-50 font-medium text-hblue-700" : "text-foreground/70 hover:bg-surface"}`}
                    >
                      {m.name}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// New template form
// ---------------------------------------------------------------------------

function NewTemplateForm({
  onSave, onCancel,
}: {
  onSave: (data: Omit<NoteTemplate, "id" | "createdAt" | "updatedAt">) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);

  return (
    <div className="mt-1 flex gap-1">
      <input
        ref={ref}
        type="text"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Template name..."
        onKeyDown={(e) => {
          if (e.key === "Enter" && name.trim()) onSave({ name: name.trim(), content: `# ${name.trim()}\n\n`, defaultTags: [] });
          if (e.key === "Escape") onCancel();
        }}
        className="flex-1 rounded border border-border-light bg-surface px-2 py-1 text-[10px] focus:border-hblue-300 focus:outline-none"
      />
      <button
        onClick={() => name.trim() && onSave({ name: name.trim(), content: `# ${name.trim()}\n\n`, defaultTags: [] })}
        disabled={!name.trim()}
        className="rounded bg-hblue-500 p-1 text-white disabled:opacity-30"
      >
        <Plus className="h-3 w-3" />
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Task suggestion card
// ---------------------------------------------------------------------------

const PRIORITIES: { value: TaskPriority; label: string }[] = [
  { value: "urgent", label: "Urgent" },
  { value: "high", label: "High" },
  { value: "medium", label: "Medium" },
  { value: "low", label: "Low" },
  { value: "none", label: "None" },
];

function SuggestionCard({
  suggestion: s, projects, members, creating, duplicate, onUpdate, onCreate, onDismiss,
}: {
  suggestion: ExtractedTaskSuggestion;
  projects: PMProject[];
  members: PMMember[];
  creating: boolean;
  duplicate: boolean;
  onUpdate: (updates: Partial<ExtractedTaskSuggestion>) => void;
  onCreate: () => void;
  onDismiss: () => void;
}) {
  const inputClass = "rounded border border-border-light bg-surface px-2 py-1 text-[11px] focus:border-hblue-300 focus:outline-none";
  const needsProject = !s.projectId;

  return (
    <div className="rounded-md border border-border-light bg-surface p-3">
      {/* Row 1: name + dismiss */}
      <div className="mb-2 flex items-start gap-2">
        <input
          value={s.name}
          onChange={(e) => onUpdate({ name: e.target.value })}
          className={`${inputClass} flex-1 font-medium`}
          placeholder="Task name..."
        />
        <button onClick={onDismiss} className="shrink-0 rounded p-0.5 text-muted hover:text-foreground" title="Dismiss">
          <X className="h-3 w-3" />
        </button>
      </div>
      {/* Row 2: project, assignee, priority, date, create */}
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={s.projectId || ""}
          onChange={(e) => {
            const proj = projects.find((p) => p.id === e.target.value);
            onUpdate({ projectId: e.target.value || null, projectIdentifier: proj?.identifier || "" });
          }}
          className={`${inputClass} ${needsProject ? "border-amber-400 text-amber-700" : ""}`}
        >
          <option value="">Project...</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.identifier}</option>)}
        </select>
        <select
          value={s.assigneeId || ""}
          onChange={(e) => {
            const member = members.find((m) => m.id === e.target.value);
            onUpdate({ assigneeId: e.target.value || null, assigneeName: member?.name || "" });
          }}
          className={inputClass}
        >
          <option value="">Assignee...</option>
          {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
        <select
          value={s.priority}
          onChange={(e) => onUpdate({ priority: e.target.value as TaskPriority })}
          className={inputClass}
        >
          {PRIORITIES.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
        </select>
        <DateInput
          value={s.targetDate || ""}
          onChange={(e) => onUpdate({ targetDate: e.target.value || null })}
          className={inputClass}
        />
        <button
          onClick={onCreate}
          disabled={creating || !s.name.trim() || needsProject}
          title={needsProject ? "Pick a project first" : undefined}
          className="flex items-center gap-1 rounded-md bg-success px-2.5 py-1 text-[10px] font-medium text-white hover:bg-success/90 disabled:opacity-40"
        >
          {creating ? <RefreshCw className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
          Create
        </button>
      </div>
      {/* Hints */}
      {(needsProject || duplicate) && (
        <div className="mt-1.5 text-[10px]">
          {needsProject ? (
            <span className="text-amber-600">Pick a project to create this task.</span>
          ) : (
            <span className="text-amber-600">A task with this name already exists in this project.</span>
          )}
        </div>
      )}
    </div>
  );
}
