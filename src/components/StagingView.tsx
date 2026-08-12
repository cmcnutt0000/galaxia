"use client";

import { useState, useEffect, useCallback } from "react";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import Chat from "./Chat";
import ChangeQueue from "./ChangeQueue";
import PreviewPanel from "./PreviewPanel";
import type { ChatMessage } from "@/types";
import { DEFAULT_STAGING_SITES, urlForPath, type StagingSite } from "@/lib/staging-sites";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface StagingViewProps {
  /** Chat initial messages (from conversation persistence) */
  initialMessages?: ChatMessage[];
  /** Called when chat messages update (for persistence) */
  onMessagesChange?: (messages: ChatMessage[]) => void;
  /** Active conversation ID (for Chat key) */
  activeId?: string | null;
  /**
   * Preview path to load on mount, e.g. after a dashboard-initiated chat
   * edit caused HUDLayout to switch into staging mode. Null = use default ("/").
   */
  initialPreviewPath?: string | null;
  /** Called after StagingView reads initialPreviewPath, so HUDLayout can clear it. */
  onPreviewPathConsumed?: () => void;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function StagingView({
  initialMessages,
  onMessagesChange,
  activeId,
  initialPreviewPath,
  onPreviewPathConsumed,
}: StagingViewProps) {
  const [chatCollapsed, setChatCollapsed] = useState(false);
  const [queueCollapsed, setQueueCollapsed] = useState(false);
  const [previewFullscreen, setPreviewFullscreen] = useState(false);
  const [previewPath, setPreviewPath] = useState<string>(initialPreviewPath || "/");
  const [changeCount, setChangeCount] = useState(0);
  const [sites, setSites] = useState<StagingSite[]>(DEFAULT_STAGING_SITES);

  // If HUDLayout handed us a pending path on entry (chat-initiated edit
  // from another tab), consume it now so it isn't re-applied on next mount.
  useEffect(() => {
    if (initialPreviewPath) onPreviewPathConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load the admin-configured staging site map so we can map a changed file
  // path to the right preview URL. Falls back to the single-site default.
  useEffect(() => {
    let cancelled = false;
    fetch("/api/preview-config")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data?.sites?.length) setSites(data.sites as StagingSite[]);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // -------------------------------------------------------------------------
  // When the AI makes changes, we detect it from the tool result and
  // can optionally set the preview path based on what was changed
  // -------------------------------------------------------------------------

  const handleFileChange = useCallback(
    (info: { title: string; files?: { path: string; action: string }[] }, currentMessages: ChatMessage[]) => {
      // Resolve the specific page URL from the edited file paths, using the
      // configured staging site map (generic Astro conventions).
      const files = info.files || [];
      for (const file of files) {
        const url = urlForPath(file.path, sites);
        if (url) {
          setPreviewPath(url);
          break;
        }
      }

      // No fallback to a collection guess: the configured site map is the one
      // source of truth for path → URL, and a wrong guess is worse than leaving
      // the preview where it is.

      // Persist messages so they survive any re-renders
      onMessagesChange?.(currentMessages);
    },
    [onMessagesChange, sites]
  );

  // -------------------------------------------------------------------------
  // Fullscreen preview
  // -------------------------------------------------------------------------

  if (previewFullscreen) {
    return (
      <div className="flex h-full flex-col">
        <PreviewPanel
          fullscreen={true}
          onFullscreenChange={setPreviewFullscreen}
          initialPath={previewPath}
          hasChanges={changeCount > 0}
        />
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // Normal layout: [Queue | Chat | Preview]
  // -------------------------------------------------------------------------

  return (
    <div className="flex h-full flex-col overflow-y-auto xl:flex-row xl:overflow-hidden">
      {/* Change Queue (left strip) */}
      {!queueCollapsed && (
        <div className="flex h-64 w-full shrink-0 flex-col border-b border-border bg-surface-alt xl:h-full xl:w-64 xl:border-b-0 xl:border-r">
          <ChangeQueue
            onChangeCountUpdate={setChangeCount}
          />
        </div>
      )}

      {/* Queue collapse toggle */}
      {queueCollapsed && (
        <div className="relative flex h-8 w-full shrink-0 items-center border-b border-border bg-surface-alt/50 xl:h-auto xl:w-3 xl:border-b-0 xl:border-r">
          <button
            onClick={() => setQueueCollapsed(false)}
            className="absolute left-1/2 top-1/2 z-10 flex h-6 w-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-surface text-muted shadow-sm hover:bg-surface-alt hover:text-foreground xl:-right-3 xl:left-auto xl:translate-x-0"
            title="Show queue"
          >
            <PanelLeftOpen className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Chat panel (middle) */}
      {!chatCollapsed && (
        <div className="flex h-[55dvh] min-h-96 w-full shrink-0 flex-col border-b border-border xl:h-full xl:min-h-0 xl:w-96 xl:border-b-0 xl:border-r">
          {/* Chat header with collapse controls */}
          <div className="flex items-center justify-between border-b border-border-light bg-surface px-3 py-2">
            <span className="text-xs font-semibold text-foreground">Chat</span>
            <div className="flex items-center gap-1">
              {queueCollapsed && (
                <button
                  onClick={() => setQueueCollapsed(false)}
                  className="rounded p-1 text-muted hover:bg-surface-alt hover:text-foreground"
                  title="Show queue"
                >
                  <PanelLeftOpen className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                onClick={() => setChatCollapsed(true)}
                className="rounded p-1 text-muted hover:bg-surface-alt hover:text-foreground"
                title="Collapse chat"
              >
                <PanelLeftClose className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          <div className="flex-1 overflow-hidden">
            <Chat
              key={activeId || "staging"}
              initialMessages={initialMessages}
              onMessagesChange={onMessagesChange}
              onFileChanged={handleFileChange}
              emptyState={{
                title: "Website Editor",
                description:
                  "Ask me to edit pages, copy, images, or layout on the connected site. I'll stage changes in the preview on the right; approve to open a pull request for a teammate to review and merge.",
              }}
            />
          </div>
        </div>
      )}

      {/* Chat collapse toggle */}
      {chatCollapsed && (
        <div className="relative flex h-8 w-full shrink-0 items-center border-b border-border bg-surface/50 xl:h-auto xl:w-3 xl:border-b-0 xl:border-r">
          <button
            onClick={() => setChatCollapsed(false)}
            className="absolute left-1/2 top-1/2 z-10 flex h-6 w-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-surface text-muted shadow-sm hover:bg-surface-alt hover:text-foreground xl:-right-3 xl:left-auto xl:translate-x-0"
            title="Show chat"
          >
            <PanelLeftOpen className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Preview panel (takes remaining space) */}
      <div className="flex h-[70dvh] min-h-[28rem] w-full shrink-0 flex-col xl:h-full xl:min-h-0 xl:min-w-0 xl:flex-1">
        <PreviewPanel
          fullscreen={false}
          onFullscreenChange={setPreviewFullscreen}
          initialPath={previewPath}
          hasChanges={changeCount > 0}
        />
      </div>
    </div>
  );
}
