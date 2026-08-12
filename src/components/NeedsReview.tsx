"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import {
  GitPullRequest,
  GitMerge,
  ExternalLink,
  RefreshCw,
  Loader2,
  Eye,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  Code,
  FileText,
  Maximize2,
  Minimize2,
  X,
  MessageSquare,
  Send,
  RotateCcw,
} from "lucide-react";
import ReactMarkdown from "react-markdown";
import DiffViewer from "./DiffViewer";
import { Badge } from "./ui/badge";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface PRWithReview {
  number: number;
  html_url: string;
  title: string;
  state: string;
  diff_url: string;
  body?: string;
  changed_files?: number;
  additions?: number;
  deletions?: number;
  created_at: string;
  updated_at: string;
  user: { login: string; avatar_url: string };
  head: { ref: string };
  base: { ref: string };
  reviewState: "CHANGES_REQUESTED" | "APPROVED" | null;
  reviewComment: string | null;
  reviewer: string | null;
  reviewedAt: string | null;
  hasNewCommits: boolean;
}

type ReviewTab = "review" | "changes_requested";
type ViewMode = "diff" | "preview";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function timeAgo(timestamp: string): string {
  const seconds = Math.floor(
    (Date.now() - new Date(timestamp).getTime()) / 1000
  );
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function extractAddedContent(diff: string): string {
  const lines = diff.split("\n");
  const added: string[] = [];
  let inHunk = false;

  for (const line of lines) {
    if (line.startsWith("@@")) {
      inHunk = true;
      continue;
    }
    if (line.startsWith("diff --git")) {
      inHunk = false;
      continue;
    }
    if (!inHunk) continue;
    if (line.startsWith("+")) {
      added.push(line.slice(1));
    }
  }

  return added.join("\n").trim();
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function NeedsReview() {
  const [prs, setPrs] = useState<PRWithReview[]>([]);
  const [loading, setLoading] = useState(true);
  const [collapsed, setCollapsed] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [activeTab, setActiveTab] = useState<ReviewTab>("review");
  const [expandedPR, setExpandedPR] = useState<number | null>(null);
  const [diff, setDiff] = useState<string | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>("preview");
  const [merging, setMerging] = useState<number | null>(null);
  const [mergeResult, setMergeResult] = useState<{
    pr: number;
    message: string;
  } | null>(null);

  // Request Changes form state
  const [requestingChanges, setRequestingChanges] = useState<number | null>(
    null
  );
  const [changeComment, setChangeComment] = useState("");
  const [submittingReview, setSubmittingReview] = useState(false);
  const [reviewResult, setReviewResult] = useState<{
    pr: number;
    message: string;
    success: boolean;
  } | null>(null);

  // -------------------------------------------------------------------------
  // Derived: split PRs into tabs
  // -------------------------------------------------------------------------

  const { reviewPRs, changesRequestedPRs } = useMemo(() => {
    const review: PRWithReview[] = [];
    const changesRequested: PRWithReview[] = [];

    for (const pr of prs) {
      // If CHANGES_REQUESTED but new commits pushed → back to Review (auto-resurface)
      if (
        pr.reviewState === "CHANGES_REQUESTED" &&
        !pr.hasNewCommits
      ) {
        changesRequested.push(pr);
      } else {
        // No review, APPROVED (not yet merged), COMMENTED, or resurfaced
        review.push(pr);
      }
    }

    return { reviewPRs: review, changesRequestedPRs: changesRequested };
  }, [prs]);

  const activePRs =
    activeTab === "review" ? reviewPRs : changesRequestedPRs;

  // -------------------------------------------------------------------------
  // Data fetching
  // -------------------------------------------------------------------------

  const fetchPRs = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/pr");
      if (res.ok) {
        setPrs(await res.json());
      }
    } catch {
      // fail silently
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchPRs();
    const interval = setInterval(fetchPRs, 120_000);
    return () => clearInterval(interval);
  }, [fetchPRs]);

  // -------------------------------------------------------------------------
  // PR expand / collapse + diff loading
  // -------------------------------------------------------------------------

  const toggleExpand = useCallback(
    async (prNumber: number) => {
      if (expandedPR === prNumber) {
        setExpandedPR(null);
        setDiff(null);
        setRequestingChanges(null);
        setChangeComment("");
        return;
      }

      setExpandedPR(prNumber);
      setDiff(null);
      setDiffLoading(true);
      setMergeResult(null);
      setReviewResult(null);
      setRequestingChanges(null);
      setChangeComment("");
      setViewMode("preview");
      try {
        const res = await fetch(`/api/pr/${prNumber}/diff`);
        if (res.ok) {
          const data = await res.json();
          setDiff(data.diff);
        } else {
          setDiff("Failed to load diff");
        }
      } catch {
        setDiff("Failed to load diff");
      } finally {
        setDiffLoading(false);
      }
    },
    [expandedPR]
  );

  // -------------------------------------------------------------------------
  // Merge
  // -------------------------------------------------------------------------

  const handleMerge = useCallback(
    async (prNumber: number) => {
      if (
        !confirm(`Merge PR #${prNumber}? This will squash-merge into main.`)
      ) {
        return;
      }

      setMerging(prNumber);
      setMergeResult(null);
      try {
        const res = await fetch(`/api/pr/${prNumber}/merge`, {
          method: "POST",
        });
        const data = await res.json();
        if (res.ok && data.merged) {
          setMergeResult({ pr: prNumber, message: "Merged!" });
          setTimeout(() => {
            fetchPRs();
            setExpandedPR(null);
            setDiff(null);
            setMergeResult(null);
          }, 1500);
        } else {
          setMergeResult({
            pr: prNumber,
            message: data.error || "Merge failed",
          });
        }
      } catch {
        setMergeResult({ pr: prNumber, message: "Network error" });
      } finally {
        setMerging(null);
      }
    },
    [fetchPRs]
  );

  // -------------------------------------------------------------------------
  // Request Changes
  // -------------------------------------------------------------------------

  const handleRequestChanges = useCallback(
    async (prNumber: number) => {
      if (!changeComment.trim()) return;

      setSubmittingReview(true);
      setReviewResult(null);
      try {
        const res = await fetch(`/api/pr/${prNumber}/review`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            event: "REQUEST_CHANGES",
            comment: changeComment.trim(),
          }),
        });

        if (res.ok) {
          setReviewResult({
            pr: prNumber,
            message: "Changes requested",
            success: true,
          });
          setChangeComment("");
          setRequestingChanges(null);
          // Refresh PRs so the PR moves to the Changes Requested tab
          setTimeout(() => {
            fetchPRs();
            setExpandedPR(null);
            setDiff(null);
            setReviewResult(null);
          }, 1200);
        } else {
          const data = await res.json();
          setReviewResult({
            pr: prNumber,
            message: data.error || "Failed to submit review",
            success: false,
          });
        }
      } catch {
        setReviewResult({
          pr: prNumber,
          message: "Network error",
          success: false,
        });
      } finally {
        setSubmittingReview(false);
      }
    },
    [changeComment, fetchPRs]
  );

  // -------------------------------------------------------------------------
  // Tab bar component
  // -------------------------------------------------------------------------

  const tabBar = (
    <div className="flex items-center gap-0.5 border-b border-border-light px-4">
      <button
        onClick={() => setActiveTab("review")}
        className={`relative px-3 py-2 text-xs font-medium transition-colors ${
          activeTab === "review"
            ? "text-foreground"
            : "text-muted hover:text-foreground"
        }`}
      >
        Review
        {reviewPRs.length > 0 && (
          <Badge
            variant={activeTab === "review" ? "info" : "default"}
            className="ml-1.5"
          >
            {reviewPRs.length}
          </Badge>
        )}
        {activeTab === "review" && (
          <span className="absolute bottom-0 left-0 right-0 h-0.5 rounded-full bg-hblue-500" />
        )}
      </button>
      <button
        onClick={() => setActiveTab("changes_requested")}
        className={`relative px-3 py-2 text-xs font-medium transition-colors ${
          activeTab === "changes_requested"
            ? "text-foreground"
            : "text-muted hover:text-foreground"
        }`}
      >
        Changes Requested
        {changesRequestedPRs.length > 0 && (
          <Badge
            variant={
              activeTab === "changes_requested" ? "warning" : "default"
            }
            className="ml-1.5"
          >
            {changesRequestedPRs.length}
          </Badge>
        )}
        {activeTab === "changes_requested" && (
          <span className="absolute bottom-0 left-0 right-0 h-0.5 rounded-full bg-amber-500" />
        )}
      </button>
    </div>
  );

  // -------------------------------------------------------------------------
  // Single PR row (reused in sidebar + fullscreen)
  // -------------------------------------------------------------------------

  function renderPR(pr: PRWithReview, isFullscreen: boolean) {
    const isExpanded = expandedPR === pr.number;
    const result = mergeResult?.pr === pr.number ? mergeResult : null;
    const revResult = reviewResult?.pr === pr.number ? reviewResult : null;
    const isInChangesTab = activeTab === "changes_requested";

    return (
      <li key={pr.number}>
        {/* PR header row */}
        <button
          onClick={() => toggleExpand(pr.number)}
          className={`flex w-full items-start gap-2.5 text-left transition-colors hover:bg-surface-alt ${
            isFullscreen ? "px-6 py-4 gap-3" : "px-4 py-3"
          }`}
        >
          <GitPullRequest
            className={`mt-0.5 shrink-0 ${
              isInChangesTab ? "text-amber-500" : "text-success"
            } ${isFullscreen ? "h-5 w-5" : "h-4 w-4"}`}
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <p
                className={`font-medium text-foreground ${
                  isFullscreen ? "text-sm" : "text-sm"
                }`}
              >
                {pr.title}
              </p>
              {pr.hasNewCommits && pr.reviewState === "CHANGES_REQUESTED" && (
                <Badge variant="info" className="text-[10px] px-1.5 py-0">
                  Updated
                </Badge>
              )}
            </div>
            <p className="mt-0.5 text-xs text-muted">
              #{pr.number} &middot; {pr.user?.login} &middot;{" "}
              {timeAgo(pr.created_at)}
              {isInChangesTab && pr.reviewer && (
                <span>
                  {" "}
                  &middot; review by {pr.reviewer}
                </span>
              )}
            </p>
          </div>
          {isExpanded ? (
            <ChevronUp
              className={`mt-0.5 shrink-0 text-muted ${
                isFullscreen ? "h-5 w-5" : "h-4 w-4"
              }`}
            />
          ) : (
            <ChevronDown
              className={`mt-0.5 shrink-0 text-muted ${
                isFullscreen ? "h-5 w-5" : "h-4 w-4"
              }`}
            />
          )}
        </button>

        {/* Expanded: description + diff/preview + actions */}
        {isExpanded && (
          <div
            className={`border-t border-border-light bg-surface ${
              isFullscreen
                ? "flex max-h-[calc(100vh-10rem)] flex-col"
                : "px-4 py-3"
            }`}
          >
            {/* Scrollable content area (fullscreen gets scroll, sidebar uses inline) */}
            <div
              className={
                isFullscreen
                  ? "flex-1 overflow-y-auto px-6 py-4"
                  : ""
              }
            >
              {/* Show existing review comment if in Changes Requested tab */}
              {isInChangesTab && pr.reviewComment && (
                <div className="mb-3 rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2">
                  <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-amber-600 dark:text-amber-400">
                    <MessageSquare className="h-3 w-3" />
                    Feedback from {pr.reviewer}
                    {pr.reviewedAt && (
                      <span className="font-normal text-muted">
                        &middot; {timeAgo(pr.reviewedAt)}
                      </span>
                    )}
                  </div>
                  <div className="prose prose-sm max-w-none text-sm text-foreground">
                    <ReactMarkdown>{pr.reviewComment}</ReactMarkdown>
                  </div>
                </div>
              )}

              {/* PR description */}
              {pr.body && (
                <div
                  className={`prose prose-sm max-w-none text-sm text-foreground ${
                    isFullscreen ? "mb-4" : "mb-3"
                  }`}
                >
                  <ReactMarkdown>{pr.body}</ReactMarkdown>
                </div>
              )}

              {/* Branch info */}
              <p className={`text-xs text-muted ${isFullscreen ? "mb-3" : "mb-2"}`}>
                {pr.head?.ref} &rarr; {pr.base?.ref}
                {pr.changed_files != null && (
                  <>
                    {" "}
                    &middot; {pr.changed_files} file
                    {pr.changed_files !== 1 ? "s" : ""}
                  </>
                )}
                {pr.additions != null && (
                  <span className="ml-1 text-success">+{pr.additions}</span>
                )}
                {pr.deletions != null && (
                  <span className="ml-1 text-danger">-{pr.deletions}</span>
                )}
              </p>

              {/* View mode toggle */}
              {diff && !diffLoading && (
                <div
                  className={`flex items-center gap-1 rounded-lg border border-border-light bg-surface-alt p-0.5 ${
                    isFullscreen ? "mb-3" : "mb-2"
                  }`}
                >
                  <button
                    onClick={() => setViewMode("preview")}
                    className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      viewMode === "preview"
                        ? "bg-surface text-foreground shadow-sm"
                        : "text-muted hover:text-foreground"
                    }`}
                  >
                    <FileText className="h-3 w-3" />
                    Preview
                  </button>
                  <button
                    onClick={() => setViewMode("diff")}
                    className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      viewMode === "diff"
                        ? "bg-surface text-foreground shadow-sm"
                        : "text-muted hover:text-foreground"
                    }`}
                  >
                    <Code className="h-3 w-3" />
                    Diff
                  </button>
                </div>
              )}

              {/* Diff or Preview */}
              {diffLoading ? (
                <div
                  className={`flex items-center justify-center ${
                    isFullscreen ? "py-8" : "py-6"
                  }`}
                >
                  <Loader2 className="h-4 w-4 animate-spin text-muted" />
                </div>
              ) : diff ? (
                <div
                  className={`overflow-y-auto rounded-lg border border-border-light ${
                    isFullscreen ? "mb-4" : "mb-3 max-h-64"
                  }`}
                >
                  {viewMode === "diff" ? (
                    <DiffViewer diff={diff} />
                  ) : (
                    <div
                      className={`prose prose-sm max-w-none text-foreground ${
                        isFullscreen ? "p-4" : "p-3 text-sm"
                      }`}
                    >
                      <ReactMarkdown>
                        {extractAddedContent(diff)}
                      </ReactMarkdown>
                    </div>
                  )}
                </div>
              ) : null}
            </div>

            {/* Pinned bottom area: result banners + comment input + action buttons */}
            <div
              className={`shrink-0 ${
                isFullscreen
                  ? "border-t border-border-light px-6 py-4"
                  : ""
              }`}
            >
              {/* Merge / review result banners */}
              {result && (
                <div
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs ${
                    isFullscreen ? "mb-3" : "mb-2"
                  } ${
                    result.message === "Merged!"
                      ? "bg-success-light text-success"
                      : "bg-danger-light text-danger"
                  }`}
                >
                  {result.message === "Merged!" ? (
                    <GitMerge className="h-3 w-3" />
                  ) : (
                    <AlertTriangle className="h-3 w-3" />
                  )}
                  {result.message}
                </div>
              )}

              {revResult && (
                <div
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs ${
                    isFullscreen ? "mb-3" : "mb-2"
                  } ${
                    revResult.success
                      ? "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                      : "bg-danger-light text-danger"
                  }`}
                >
                  {revResult.success ? (
                    <MessageSquare className="h-3 w-3" />
                  ) : (
                    <AlertTriangle className="h-3 w-3" />
                  )}
                  {revResult.message}
                </div>
              )}

              {/* Request Changes comment input */}
              {requestingChanges === pr.number && (
                <div className={`${isFullscreen ? "mb-3" : "mb-2"}`}>
                  <textarea
                    value={changeComment}
                    onChange={(e) => setChangeComment(e.target.value)}
                    placeholder="Describe what needs to change..."
                    rows={3}
                    className="w-full resize-y rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted focus:border-hblue-500 focus:outline-none focus:ring-1 focus:ring-hblue-500"
                    autoFocus
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                        e.preventDefault();
                        handleRequestChanges(pr.number);
                      }
                    }}
                  />
                  <div className="mt-1.5 flex items-center gap-2">
                    <button
                      onClick={() => handleRequestChanges(pr.number)}
                      disabled={
                        submittingReview || !changeComment.trim()
                      }
                      className="flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-amber-600 disabled:opacity-50"
                    >
                      {submittingReview ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Send className="h-3 w-3" />
                      )}
                      Submit Review
                    </button>
                    <button
                      onClick={() => {
                        setRequestingChanges(null);
                        setChangeComment("");
                      }}
                      className="rounded-lg px-3 py-1.5 text-xs font-medium text-muted transition-colors hover:text-foreground"
                    >
                      Cancel
                    </button>
                    <span className="ml-auto text-[10px] text-muted">
                      Ctrl+Enter to submit
                    </span>
                  </div>
                </div>
              )}

              {/* Actions */}
              <div className="flex items-center gap-2">
                {activeTab === "review" ? (
                  <>
                    <button
                      onClick={() => handleMerge(pr.number)}
                      disabled={merging === pr.number}
                      className="flex items-center gap-1.5 rounded-lg bg-success px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:opacity-90 disabled:opacity-50"
                    >
                      {merging === pr.number ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <GitMerge className="h-3 w-3" />
                      )}
                      Approve & Merge
                    </button>
                    {requestingChanges !== pr.number && (
                      <button
                        onClick={() => setRequestingChanges(pr.number)}
                        className="flex items-center gap-1.5 rounded-lg border border-amber-500/30 px-3 py-1.5 text-xs font-medium text-amber-600 transition-colors hover:bg-amber-500/10 dark:text-amber-400"
                      >
                        <RotateCcw className="h-3 w-3" />
                        Request Changes
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    {/* In Changes Requested tab: can re-review or merge if satisfied */}
                    <button
                      onClick={() => handleMerge(pr.number)}
                      disabled={merging === pr.number}
                      className="flex items-center gap-1.5 rounded-lg bg-success px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:opacity-90 disabled:opacity-50"
                    >
                      {merging === pr.number ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <GitMerge className="h-3 w-3" />
                      )}
                      Approve & Merge
                    </button>
                    {requestingChanges !== pr.number && (
                      <button
                        onClick={() => setRequestingChanges(pr.number)}
                        className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-muted transition-colors hover:bg-surface-alt hover:text-foreground"
                      >
                        <MessageSquare className="h-3 w-3" />
                        Add Feedback
                      </button>
                    )}
                  </>
                )}
                <a
                  href={pr.html_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-muted transition-colors hover:bg-surface-alt hover:text-foreground"
                >
                  <ExternalLink className="h-3 w-3" />
                  GitHub
                </a>
              </div>
            </div>
          </div>
        )}
      </li>
    );
  }

  // -------------------------------------------------------------------------
  // PR list content (used in both sidebar and fullscreen)
  // -------------------------------------------------------------------------

  function renderPRList(isFullscreen: boolean) {
    if (loading && prs.length === 0) {
      return (
        <div
          className={`flex items-center justify-center ${
            isFullscreen ? "py-20" : "py-12"
          }`}
        >
          <Loader2
            className={`animate-spin text-muted ${
              isFullscreen ? "h-5 w-5" : "h-4 w-4"
            }`}
          />
        </div>
      );
    }

    if (activePRs.length === 0) {
      const emptyMessage =
        activeTab === "review"
          ? "No pull requests to review"
          : "No PRs with requested changes";
      return (
        <p
          className={`text-center text-sm text-muted ${
            isFullscreen ? "py-20" : "px-4 py-8"
          }`}
        >
          {emptyMessage}
        </p>
      );
    }

    return (
      <div className={isFullscreen ? "mx-auto max-w-4xl" : ""}>
        <ul className="divide-y divide-border-light">
          {activePRs.map((pr) => renderPR(pr, isFullscreen))}
        </ul>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // Sidebar content block (header + tabs + list)
  // -------------------------------------------------------------------------

  const content = (
    <>
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Eye className="h-4 w-4 text-hblue-500" />
          Needs Review
          {prs.length > 0 && <Badge variant="info">{prs.length}</Badge>}
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => {
              setFullscreen(!fullscreen);
              setCollapsed(false);
            }}
            className="rounded-lg p-1 text-muted transition-colors hover:bg-surface-hover hover:text-foreground"
            title={fullscreen ? "Exit fullscreen" : "Fullscreen"}
          >
            {fullscreen ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
          {!fullscreen && (
            <button
              onClick={() => setCollapsed(!collapsed)}
              className="rounded-lg p-1 text-muted transition-colors hover:bg-surface-hover hover:text-foreground"
              title={collapsed ? "Expand" : "Collapse"}
            >
              {collapsed ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
          )}
          <button
            onClick={fetchPRs}
            disabled={loading}
            className="rounded-lg p-1 text-muted transition-colors hover:bg-surface-hover hover:text-foreground"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
            />
          </button>
        </div>
      </div>

      {/* Tabs + PR list (hidden when collapsed) */}
      {!collapsed && (
        <>
          {tabBar}
          <div className="flex-1 overflow-y-auto">
            {renderPRList(false)}
          </div>
        </>
      )}
    </>
  );

  // -------------------------------------------------------------------------
  // Fullscreen overlay
  // -------------------------------------------------------------------------

  if (fullscreen) {
    return (
      <div className="fixed inset-0 z-50 flex flex-col bg-background">
        {/* Fullscreen header */}
        <div className="flex items-center justify-between border-b border-border bg-surface px-4 py-2.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Eye className="h-4 w-4 text-hblue-500" />
            Needs Review
            {prs.length > 0 && <Badge variant="info">{prs.length}</Badge>}
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={fetchPRs}
              disabled={loading}
              className="rounded-lg p-1.5 text-muted transition-colors hover:bg-surface-alt hover:text-foreground"
            >
              <RefreshCw
                className={`h-4 w-4 ${loading ? "animate-spin" : ""}`}
              />
            </button>
            <button
              onClick={() => setFullscreen(false)}
              className="rounded-lg p-1.5 text-muted transition-colors hover:bg-surface-alt hover:text-foreground"
              title="Close fullscreen"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Fullscreen tabs */}
        {tabBar}

        {/* Fullscreen PR list */}
        <div className="flex-1 overflow-y-auto">
          {renderPRList(true)}
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // Sidebar mode
  // -------------------------------------------------------------------------

  return (
    <div className={`flex flex-col ${collapsed ? "" : "h-full"}`}>
      {content}
    </div>
  );
}
