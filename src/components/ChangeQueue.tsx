"use client";

import { useState, useEffect, useCallback } from "react";
import {
  FileText,
  FilePlus2,
  FileX2,
  FileEdit,
  Loader2,
  RefreshCw,
  CheckCircle2,
  GitPullRequest,
  Undo2,
  AlertTriangle,
  Send,
} from "lucide-react";
import { Badge } from "./ui/badge";
import { useCanEdit } from "@/lib/access-context";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface StagedFile {
  path: string;
  action: "create" | "modify" | "delete";
  timestamp: number;
}

interface StagingData {
  active: boolean;
  sessionId: string | null;
  createdAt: number | null;
  totalChanges: number;
  files: StagedFile[];
}

interface ChangeQueueProps {
  /** Called when approval succeeds */
  onApproved?: () => void;
  /** Called when rejection (revert) succeeds */
  onRejected?: () => void;
  /** Expose the change count to parent */
  onChangeCountUpdate?: (count: number) => void;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function timeAgo(timestamp: number): string {
  const seconds = Math.floor((Date.now() - timestamp) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

/**
 * Failures come back wrapped by whoever caught them last - typically
 * `Preview server 500: {"error":"..."}`. Peel the envelope off so the banner
 * shows the sentence rather than a line of JSON.
 */
function friendlyError(message: string): string {
  let out = message.replace(/^Preview server \d+:\s*/, "");
  try {
    const parsed = JSON.parse(out);
    if (parsed && typeof parsed.error === "string") out = parsed.error;
  } catch {
    // Not JSON - the message was already plain text.
  }
  return out.trim() || message;
}

function fileIcon(action: string) {
  switch (action) {
    case "create":
      return <FilePlus2 className="h-3.5 w-3.5 text-success" />;
    case "modify":
      return <FileEdit className="h-3.5 w-3.5 text-hblue-500" />;
    case "delete":
      return <FileX2 className="h-3.5 w-3.5 text-danger" />;
    default:
      return <FileText className="h-3.5 w-3.5 text-muted" />;
  }
}

function actionBadge(action: string) {
  switch (action) {
    case "create":
      return (
        <Badge variant="success" className="text-[9px] px-1 py-0">
          new
        </Badge>
      );
    case "modify":
      return (
        <Badge variant="info" className="text-[9px] px-1 py-0">
          modified
        </Badge>
      );
    case "delete":
      return (
        <Badge variant="danger" className="text-[9px] px-1 py-0">
          deleted
        </Badge>
      );
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function ChangeQueue({
  onApproved,
  onRejected,
  onChangeCountUpdate,
}: ChangeQueueProps) {
  const canEdit = useCanEdit("staging");
  const [staging, setStaging] = useState<StagingData | null>(null);
  const [loading, setLoading] = useState(true);
  const [approving, setApproving] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [result, setResult] = useState<{
    success: boolean;
    message: string;
  } | null>(null);
  const [approveTitle, setApproveTitle] = useState("");
  const [approveOpen, setApproveOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [suggesting, setSuggesting] = useState(false);

  // -------------------------------------------------------------------------
  // Fetch staging data
  // -------------------------------------------------------------------------

  const fetchStaging = useCallback(async () => {
    try {
      const res = await fetch("/api/staging");
      if (res.ok) {
        const data: StagingData = await res.json();
        setStaging(data);
        onChangeCountUpdate?.(data.totalChanges);
      }
    } catch {
      // fail silently
    } finally {
      setLoading(false);
    }
  }, [onChangeCountUpdate]);

  useEffect(() => {
    fetchStaging();
    const interval = setInterval(fetchStaging, 5000);
    return () => clearInterval(interval);
  }, [fetchStaging]);

  // -------------------------------------------------------------------------
  // Approve (deploy)
  // -------------------------------------------------------------------------

  const submitApprove = useCallback(async () => {
    const title = approveTitle.trim() || "Staged changes from Galaxia";
    setApproveOpen(false);
    setApproving(true);
    setResult(null);
    try {
      const res = await fetch("/api/staging?action=approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setResult({ success: true, message: data.message });
        setApproveTitle("");
        setTimeout(() => {
          fetchStaging();
          setResult(null);
          onApproved?.();
        }, 3000);
      } else {
        setResult({
          success: false,
          message: data.error ? friendlyError(data.error) : "Approval failed",
        });
      }
    } catch {
      setResult({ success: false, message: "Network error" });
    } finally {
      setApproving(false);
    }
  }, [approveTitle, fetchStaging, onApproved]);

  // -------------------------------------------------------------------------
  // Generate a PR title with the configured fast model.
  // -------------------------------------------------------------------------

  const suggestTitle = useCallback(async () => {
    if (!staging?.files?.length) return;
    setSuggesting(true);
    try {
      const res = await fetch("/api/staging/suggest-title", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          files: staging.files.map((f) => ({ path: f.path, action: f.action })),
        }),
      });
      const data = await res.json();
      if (res.ok && data.title) {
        setApproveTitle(data.title);
      }
    } catch {
      // leave the field as-is on failure
    } finally {
      setSuggesting(false);
    }
  }, [staging]);

  // -------------------------------------------------------------------------
  // Reject (revert)
  // -------------------------------------------------------------------------

  const submitReject = useCallback(async () => {
    setRejectOpen(false);
    setRejecting(true);
    setResult(null);
    try {
      const res = await fetch("/api/staging?action=reject", {
        method: "POST",
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setResult({ success: true, message: data.message });
        setTimeout(() => {
          fetchStaging();
          setResult(null);
          onRejected?.();
        }, 2000);
      } else {
        setResult({
          success: false,
          message: data.error ? friendlyError(data.error) : "Revert failed",
        });
      }
    } catch {
      setResult({ success: false, message: "Network error" });
    } finally {
      setRejecting(false);
    }
  }, [fetchStaging, onRejected]);

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------

  const hasChanges = staging && staging.totalChanges > 0;

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-border px-3 py-2.5">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-foreground">
            Changes
          </span>
          {hasChanges && (
            <Badge variant="info">{staging.totalChanges}</Badge>
          )}
        </div>
        <button
          onClick={fetchStaging}
          disabled={loading}
          className="rounded-lg p-1 text-muted transition-colors hover:bg-surface-alt hover:text-foreground"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
          />
        </button>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto">
        {loading && !staging ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="h-4 w-4 animate-spin text-muted" />
          </div>
        ) : !hasChanges ? (
          <div className="flex flex-col items-center justify-center gap-2 px-4 py-12">
            <FileText className="h-8 w-8 text-muted opacity-40" />
            <p className="text-xs text-muted">No staged changes</p>
            <p className="text-center text-[10px] text-muted">
              Ask the AI to make a site change and it will appear here
              instantly.
            </p>
          </div>
        ) : (
          <>
            {/* File list */}
            <ul className="divide-y divide-border-light">
              {staging.files.map((file) => (
                <li
                  key={file.path}
                  className="flex items-start gap-2.5 px-3 py-2.5"
                >
                  <div className="mt-0.5 shrink-0">{fileIcon(file.action)}</div>
                  <div className="min-w-0 flex-1">
                    <p
                      className="truncate text-xs font-medium text-foreground"
                      title={file.path}
                    >
                      {file.path.split("/").pop()}
                    </p>
                    <div className="mt-0.5 flex items-center gap-1.5">
                      <span
                        className="truncate text-[10px] text-muted"
                        title={file.path}
                      >
                        {file.path}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center gap-1.5">
                      {actionBadge(file.action)}
                      <span className="text-[10px] text-muted">
                        {timeAgo(file.timestamp)}
                      </span>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      {/* Result banner */}
      {result && (
        <div
          className={`flex items-start gap-1.5 overflow-hidden border-t px-3 py-2 text-xs ${
            result.success
              ? "border-success/20 bg-success-light text-success"
              : "border-danger/20 bg-danger-light text-danger"
          }`}
        >
          {result.success ? (
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          ) : (
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          )}
          {/* min-w-0 + wrapping: an error message is one long unbroken string,
              and without both it sets the panel's min width and pushes the
              chat and preview off the side. */}
          <span
            className="line-clamp-3 min-w-0 flex-1 break-words"
            title={result.message}
          >
            {result.message}
          </span>
        </div>
      )}

      {/* Actions footer */}
      {hasChanges && (
        <div className="border-t border-border bg-surface px-3 py-3">
          <div className="flex items-center gap-2">
            {/* Send for review button */}
            <button
              onClick={() => setApproveOpen(true)}
              disabled={approving || rejecting || !canEdit}
              title={canEdit ? undefined : "You have view-only access to Staging"}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-hblue-500 px-3 py-2 text-xs font-semibold text-white transition-colors hover:opacity-90 disabled:opacity-50"
            >
              {approving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <GitPullRequest className="h-3.5 w-3.5" />
              )}
              Send for Review
            </button>

            {/* Revert button */}
            <button
              onClick={() => setRejectOpen(true)}
              disabled={approving || rejecting || !canEdit}
              title={canEdit ? undefined : "You have view-only access to Staging"}
              className="flex items-center gap-1.5 rounded-lg border border-danger/30 px-3 py-2 text-xs font-medium text-danger transition-colors hover:bg-danger/10 disabled:opacity-50"
            >
              {rejecting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Undo2 className="h-3.5 w-3.5" />
              )}
              Revert
            </button>
          </div>
        </div>
      )}

      {/* Send-for-review dialog */}
      <Dialog open={approveOpen} onOpenChange={setApproveOpen}>
        {/* Widens in steps rather than jumping straight to 2xl: at 672px flat it
            fills all but ~14px of a 700px-wide window and reads as overflowing
            the app, while still having room to breathe on a full-size monitor. */}
        <DialogContent className="max-w-lg border-2 border-foreground bg-surface text-foreground shadow-2xl sm:max-w-xl lg:max-w-2xl">
          <DialogHeader className="text-left">
            <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-hblue-100 text-hblue-600">
              <GitPullRequest className="h-5 w-5" />
            </div>
            <DialogTitle className="text-base font-semibold">
              Send changes for team review
            </DialogTitle>
            <DialogDescription className="text-sm text-muted">
              A pull request will be opened for {staging?.totalChanges ?? 0} file{staging?.totalChanges === 1 ? "" : "s"}.
              Teammates can review the diff and merge it from the Review tab to publish to the live site.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label htmlFor="pr-title" className="block text-xs font-medium text-foreground">
                Pull request title
              </label>
              <button
                type="button"
                onClick={suggestTitle}
                disabled={suggesting || !staging?.files?.length}
                className="flex items-center gap-1 rounded-md border border-hblue-400/40 bg-hblue-50 px-2 py-1 text-[11px] font-medium text-hblue-600 transition-colors hover:bg-hblue-100 disabled:opacity-50"
                title="Generate a title from the changed files with AI"
              >
                {suggesting ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <FileText className="h-3 w-3" />
                )}
                {suggesting ? "Generating…" : "Generate with AI"}
              </button>
            </div>
            <input
              id="pr-title"
              type="text"
              value={approveTitle}
              onChange={(e) => setApproveTitle(e.target.value)}
              placeholder="e.g. Update hero copy on homepage"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  submitApprove();
                }
              }}
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted focus:border-hblue-400 focus:outline-none focus:ring-1 focus:ring-hblue-400"
            />
            <p className="text-[11px] text-muted">
              Leave blank to use the default title, or let AI draft one from your changes. The PR body will list every changed file.
            </p>
          </div>

          {staging && staging.files.length > 0 && (
            <div className="rounded-lg border border-border bg-surface-alt p-2.5">
              <p className="mb-1.5 text-[10px] font-semibold text-muted">
                Files in this PR
              </p>
              <ul className="max-h-56 space-y-1 overflow-y-auto">
                {staging.files.map((f) => (
                  <li key={f.path} className="flex items-center gap-2 text-xs">
                    {fileIcon(f.action)}
                    <span className="truncate text-foreground" title={f.path}>{f.path}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <DialogFooter className="gap-2 sm:gap-2">
            <button
              type="button"
              onClick={() => setApproveOpen(false)}
              className="hud-btn hud-btn--secondary px-4 py-2 text-sm"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={submitApprove}
              disabled={approving}
              className="flex items-center justify-center gap-1.5 rounded-lg bg-hblue-500 px-4 py-2 text-sm font-semibold text-white transition-colors hover:opacity-90 disabled:opacity-50"
            >
              {approving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              Send for Review
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Revert dialog */}
      <Dialog open={rejectOpen} onOpenChange={setRejectOpen}>
        <DialogContent className="max-w-md border-2 border-foreground bg-surface text-foreground shadow-2xl">
          <DialogHeader className="text-left">
            <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-danger-light text-danger">
              <Undo2 className="h-5 w-5" />
            </div>
            <DialogTitle className="text-base font-semibold">
              Revert all staged changes?
            </DialogTitle>
            <DialogDescription className="text-sm text-muted">
              This will restore {staging?.totalChanges ?? 0} file{staging?.totalChanges === 1 ? "" : "s"} to their previous state. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-2">
            <button
              type="button"
              onClick={() => setRejectOpen(false)}
              className="hud-btn hud-btn--secondary px-4 py-2 text-sm"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={submitReject}
              disabled={rejecting}
              className="hud-btn hud-btn--danger flex items-center justify-center gap-1.5 px-4 py-2 text-sm"
            >
              {rejecting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />}
              Revert
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
