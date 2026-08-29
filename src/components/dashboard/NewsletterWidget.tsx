"use client";

import { useState, useEffect, useCallback } from "react";
import { Newspaper, Inbox, Plus, X, ExternalLink } from "lucide-react";
import * as store from "@/lib/pm-client";

export default function NewsletterWidget({
  onNavigate,
}: {
  onNavigate: () => void;
}) {
  const [queue, setQueue] = useState<store.NewsletterIdea[]>([]);
  const [archives, setArchives] = useState<store.NewsletterArchive[]>([]);
  const [loading, setLoading] = useState(true);
  const [newItem, setNewItem] = useState("");

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [q, a] = await Promise.all([
        store.listNewsletterIdeas(),
        store.listNewsletterArchives(),
      ]);
      setQueue(q);
      setArchives(a);
    } catch {} finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleAdd = async () => {
    const text = newItem.trim();
    if (!text) return;
    await store.addNewsletterIdea(text);
    setNewItem("");
    await loadData();
  };

  const handleDelete = async (id: string) => {
    await store.deleteNewsletterIdea(id);
    await loadData();
  };

  return (
    <div className="flex h-full flex-col p-4">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold text-foreground">Newsletter Queue</h3>
        <span className="text-[10px] text-muted">
          {archives.length} sent
        </span>
      </div>

      {/* Current queue */}
      <div className="mt-3 flex-1 overflow-hidden">
        <div className="mb-1 flex items-center gap-1">
          <Inbox className="h-3 w-3 text-hblue-500" />
          <span className="text-[10px] font-semibold text-foreground">Current Queue</span>
          {queue.length > 0 && (
            <span className="rounded-full bg-hblue-50 px-1 py-0.5 text-[9px] font-semibold text-hblue-600">
              {queue.length}
            </span>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleAdd();
          }}
          className="mb-1 flex gap-1"
        >
          <input
            type="text"
            value={newItem}
            onChange={(e) => setNewItem(e.target.value)}
            placeholder="Add item..."
            className="flex-1 rounded border border-border-light bg-surface px-1.5 py-0.5 text-[10px] text-foreground placeholder:text-muted/40 focus:border-hblue-300 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!newItem.trim()}
            className="rounded bg-hblue-500 p-0.5 text-white disabled:opacity-30"
          >
            <Plus className="h-2.5 w-2.5" />
          </button>
        </form>

        <div className="max-h-32 space-y-0.5 overflow-y-auto">
          {!loading && queue.length === 0 && (
            <p className="py-2 text-center text-[10px] text-muted/50">Queue is empty</p>
          )}
          {queue.slice(0, 8).map((item) => (
            <div
              key={item.id}
              className="group flex items-start gap-1 rounded px-1 py-0.5 hover:bg-surface-alt"
            >
              <span className="mt-0.5 text-[9px] text-hblue-400">-</span>
              <span className="flex-1 text-[10px] leading-snug text-foreground/70">
                {item.text}
              </span>
              {item.link && (
                <a
                  href={item.link}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="shrink-0 text-hblue-500 opacity-60 hover:opacity-100"
                  title={item.link}
                >
                  <ExternalLink className="h-2.5 w-2.5" />
                </a>
              )}
              <button
                onClick={() => handleDelete(item.id)}
                className="shrink-0 rounded p-0.5 text-muted opacity-0 hover:text-danger group-hover:opacity-100"
              >
                <X className="h-2 w-2" />
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Recently sent */}
      {archives.length > 0 && (
        <div className="mt-2 border-t border-border-light pt-2">
          {archives.slice(0, 2).map((a) => (
            <div key={a.id} className="flex items-center gap-2 px-1 py-0.5">
              <Newspaper className="h-3 w-3 shrink-0 text-muted/40" />
              <span className="flex-1 truncate text-[10px] text-foreground/70">{a.title}</span>
              <span className="shrink-0 text-[9px] text-muted">
                {a.items.length} item{a.items.length !== 1 ? "s" : ""}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Footer link */}
      <button
        onClick={onNavigate}
        className="mt-2 text-[11px] font-medium text-hblue-500 hover:text-hblue-600"
      >
        Open newsletter queue →
      </button>
    </div>
  );
}
