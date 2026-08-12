"use client";

import { useState, useMemo } from "react";
import {
  Plus,
  Trash2,
  Newspaper,
  Link2,
  ExternalLink,
  Send,
  Inbox,
  Archive,
  X,
  Check,
} from "lucide-react";
import * as store from "@/lib/pm-client";
import type { NewsletterIdea, NewsletterArchive } from "@/lib/pm-client";
import { useRealtimeData } from "@/lib/use-realtime";
import { ResizablePanelGroup, ResizablePanel as ResPane, ResizableHandle } from "@/components/ui/resizable";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  } catch {
    return iso;
  }
}

function defaultTitle(): string {
  return `Newsletter — ${new Date().toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" })}`;
}

/** Best-effort short label for a URL (host + first path segment). */
function linkLabel(url: string): string {
  try {
    const u = new URL(url);
    return u.host.replace(/^www\./, "") + (u.pathname !== "/" ? u.pathname : "");
  } catch {
    return url;
  }
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

type View = { type: "queue" } | { type: "archive"; id: string };

interface NewsletterViewProps {
  user: { name: string; email: string };
}

export default function NewsletterView({ user }: NewsletterViewProps) {
  const { data: queue, loading: queueLoading, mutate: mutateQueue } = useRealtimeData<NewsletterIdea>(
    "newsletter_ideas",
    store.listNewsletterIdeas,
  );
  const { data: archives, mutate: mutateArchives } = useRealtimeData<NewsletterArchive>(
    "newsletter_archives",
    store.listNewsletterArchives,
  );

  const [view, setView] = useState<View>({ type: "queue" });

  // Add-item form
  const [newText, setNewText] = useState("");
  const [newLink, setNewLink] = useState("");

  // Send / archive flow
  const [finalizing, setFinalizing] = useState(false);
  const [sendTitle, setSendTitle] = useState("");
  const [archiving, setArchiving] = useState(false);

  const selectedArchive = useMemo(
    () => (view.type === "archive" ? archives.find((a) => a.id === view.id) || null : null),
    [view, archives],
  );

  // ── Queue handlers ──

  const handleAdd = async () => {
    const text = newText.trim();
    if (!text) return;
    await store.addNewsletterIdea(text, newLink.trim() || null, null);
    setNewText("");
    setNewLink("");
    await mutateQueue();
  };

  const handleDeleteItem = async (id: string) => {
    await store.deleteNewsletterIdea(id);
    await mutateQueue();
  };

  const beginFinalize = () => {
    setSendTitle(defaultTitle());
    setFinalizing(true);
  };

  const handleArchive = async () => {
    const title = sendTitle.trim() || defaultTitle();
    setArchiving(true);
    try {
      const archive = await store.archiveNewsletterQueue(title, user.name || user.email);
      await Promise.all([mutateQueue(), mutateArchives()]);
      setFinalizing(false);
      if (archive) setView({ type: "archive", id: archive.id });
    } finally {
      setArchiving(false);
    }
  };

  const handleDeleteArchive = async (id: string) => {
    await store.deleteNewsletterArchive(id);
    await mutateArchives();
    if (view.type === "archive" && view.id === id) setView({ type: "queue" });
  };

  return (
    <ResizablePanelGroup orientation="horizontal" className="h-full">
      {/* ─── Left sidebar: queue entry + sent archives ─── */}
      <ResPane defaultSize={26} minSize={20} className="flex flex-col bg-surface-alt/30">
        <div className="border-b border-border px-3 py-3">
          <h2 className="text-sm font-semibold text-foreground">Issues</h2>
        </div>

        {/* Current queue */}
        <button
          onClick={() => setView({ type: "queue" })}
          className={`flex items-center gap-2 border-b border-border px-3 py-2.5 text-left transition-colors ${
            view.type === "queue" ? "bg-hblue-50 ring-1 ring-inset ring-hblue-200" : "hover:bg-surface"
          }`}
        >
          <Inbox className="h-4 w-4 text-hblue-500" />
          <span className="flex-1 text-xs font-semibold text-foreground">Current Queue</span>
          {queue.length > 0 && (
            <span className="rounded-full bg-hblue-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
              {queue.length}
            </span>
          )}
        </button>

        {/* Sent archives */}
        <div className="flex items-center gap-1.5 px-3 pb-1 pt-3">
          <Archive className="h-3.5 w-3.5 text-muted" />
          <span className="text-[11px] font-semibold text-muted">Sent</span>
        </div>
        <div className="flex-1 overflow-y-auto px-2 pb-2">
          {archives.length === 0 ? (
            <p className="px-1 py-2 text-[11px] text-muted/60">No sent newsletters yet.</p>
          ) : (
            <div className="space-y-1">
              {archives.map((a) => (
                <button
                  key={a.id}
                  onClick={() => setView({ type: "archive", id: a.id })}
                  className={`flex w-full flex-col rounded-lg px-3 py-2 text-left transition-colors ${
                    view.type === "archive" && view.id === a.id
                      ? "bg-hblue-50 ring-1 ring-hblue-200"
                      : "hover:bg-surface"
                  }`}
                >
                  <span className="truncate text-xs font-medium text-foreground">{a.title}</span>
                  <span className="mt-0.5 text-[10px] text-muted">
                    {formatDate(a.createdAt)} · {a.items.length} item{a.items.length !== 1 ? "s" : ""}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </ResPane>
      <ResizableHandle withHandle />

      {/* ─── Right pane ─── */}
      <ResPane defaultSize={74} minSize={40} className="flex flex-col overflow-hidden">
        {view.type === "queue" ? (
          <>
            {/* Toolbar */}
            <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
              <div>
                <h3 className="text-sm font-bold text-foreground">Next Newsletter</h3>
                <p className="text-[11px] text-muted">
                  {queue.length} item{queue.length !== 1 ? "s" : ""} queued
                </p>
              </div>
              {!finalizing ? (
                <button
                  onClick={beginFinalize}
                  disabled={queue.length === 0}
                  className="hud-btn hud-btn--primary flex items-center gap-1.5 px-3 py-1.5 text-xs"
                  title={queue.length === 0 ? "Add items before sending" : "Archive this queue and start fresh"}
                >
                  <Send className="h-3.5 w-3.5" />
                  Mark as sent
                </button>
              ) : (
                <div className="flex items-center gap-1.5">
                  <input
                    autoFocus
                    type="text"
                    value={sendTitle}
                    onChange={(e) => setSendTitle(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleArchive()}
                    placeholder="Newsletter title…"
                    className="w-56 rounded-md border border-border bg-surface px-2.5 py-1.5 text-xs text-foreground focus:border-hblue-300 focus:outline-none"
                  />
                  <button
                    onClick={handleArchive}
                    disabled={archiving}
                    className="flex items-center gap-1 rounded-md bg-success px-2.5 py-1.5 text-xs font-medium text-white transition-colors hover:opacity-90 disabled:opacity-50"
                    title="Archive and clear the queue"
                  >
                    <Check className="h-3.5 w-3.5" />
                    Archive
                  </button>
                  <button
                    onClick={() => setFinalizing(false)}
                    className="rounded-md p-1.5 text-muted transition-colors hover:bg-surface-alt hover:text-foreground"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>

            {/* Add-item form */}
            <div className="border-b border-border px-4 py-3">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleAdd();
                }}
                className="flex flex-col gap-2 sm:flex-row"
              >
                <input
                  type="text"
                  value={newText}
                  onChange={(e) => setNewText(e.target.value)}
                  placeholder="What to include (title, blurb, note)…"
                  className="flex-1 rounded-md border border-border-light bg-surface px-3 py-1.5 text-xs text-foreground placeholder:text-muted/40 focus:border-hblue-300 focus:outline-none"
                />
                <div className="flex gap-2">
                  <div className="relative flex-1 sm:w-56">
                    <Link2 className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted/40" />
                    <input
                      type="url"
                      value={newLink}
                      onChange={(e) => setNewLink(e.target.value)}
                      placeholder="Link (optional)"
                      className="w-full rounded-md border border-border-light bg-surface py-1.5 pl-7 pr-2.5 text-xs text-foreground placeholder:text-muted/40 focus:border-hblue-300 focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={!newText.trim()}
                    className="hud-btn hud-btn--primary flex items-center gap-1 px-3 py-1.5 text-xs"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add
                  </button>
                </div>
              </form>
            </div>

            {/* Queue list */}
            <div className="flex-1 overflow-y-auto p-4">
              {queueLoading ? null : queue.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-20 text-center">
                  <Inbox className="mb-3 h-12 w-12 text-muted/20" />
                  <h3 className="text-sm font-semibold text-foreground">The queue is empty</h3>
                  <p className="mt-1 max-w-sm text-xs text-muted">
                    Add items above, or send them here from a completed task&apos;s
                    &ldquo;Add to newsletter&rdquo; suggestion. Everything queued here goes into your next issue.
                  </p>
                </div>
              ) : (
                <div className="mx-auto max-w-3xl space-y-2">
                  {queue.map((item) => (
                    <QueueItem key={item.id} item={item} onDelete={() => handleDeleteItem(item.id)} />
                  ))}
                </div>
              )}
            </div>
          </>
        ) : selectedArchive ? (
          <>
            {/* Archive header */}
            <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
              <div>
                <h3 className="text-sm font-bold text-foreground">{selectedArchive.title}</h3>
                <p className="text-[11px] text-muted">
                  Sent {formatDate(selectedArchive.createdAt)}
                  {selectedArchive.sentBy ? ` by ${selectedArchive.sentBy}` : ""} ·{" "}
                  {selectedArchive.items.length} item{selectedArchive.items.length !== 1 ? "s" : ""}
                </p>
              </div>
              <button
                onClick={() => handleDeleteArchive(selectedArchive.id)}
                className="rounded-md p-1.5 text-muted transition-colors hover:bg-danger-light hover:text-danger"
                title="Delete archive"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
            {/* Archive items (read-only) */}
            <div className="flex-1 overflow-y-auto p-4">
              <div className="mx-auto max-w-3xl space-y-2">
                {selectedArchive.items.map((item) => (
                  <QueueItem key={item.id} item={item} readOnly />
                ))}
              </div>
            </div>
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center text-center">
            <Newspaper className="mb-3 h-12 w-12 text-muted/20" />
            <p className="text-sm text-muted">Select the current queue or a sent newsletter.</p>
          </div>
        )}
      </ResPane>
    </ResizablePanelGroup>
  );
}

// ---------------------------------------------------------------------------
// Queue item card
// ---------------------------------------------------------------------------

function QueueItem({
  item,
  onDelete,
  readOnly,
}: {
  item: NewsletterIdea;
  onDelete?: () => void;
  readOnly?: boolean;
}) {
  return (
    <div className="group flex items-start gap-3 rounded-lg border border-border bg-surface p-3 transition-shadow hover:shadow-sm">
      <div className="min-w-0 flex-1">
        <p className="text-sm text-foreground">{item.text}</p>
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          {item.source && (
            <span className="rounded-full bg-surface-alt px-2 py-0.5 text-[10px] font-medium text-muted">
              {item.source}
            </span>
          )}
          {item.link && (
            <a
              href={item.link}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[11px] font-medium text-hblue-600 hover:underline"
            >
              <ExternalLink className="h-3 w-3" />
              {linkLabel(item.link)}
            </a>
          )}
        </div>
      </div>
      {!readOnly && onDelete && (
        <button
          onClick={onDelete}
          className="shrink-0 rounded p-1 text-muted opacity-0 transition-opacity hover:bg-danger-light hover:text-danger group-hover:opacity-100"
          title="Remove from queue"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
