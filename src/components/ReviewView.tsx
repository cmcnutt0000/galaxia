"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import {
  GitPullRequest,
  GitMerge,
  ExternalLink,
  Loader2,
  AlertTriangle,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  PanelLeftClose,
  PanelLeftOpen,
  MessageSquare,
  Send,
  RotateCcw,
  Monitor,
  Tablet,
  Smartphone,
  FileText,
  Code,
  Globe,
} from "lucide-react";
import ReactMarkdown from "react-markdown";
import DiffViewer from "./DiffViewer";
import { Badge } from "./ui/badge";
import { emitHUDEvent } from "@/lib/event-bus";
import { DEFAULT_STAGING_SITES, urlForPath, type StagingSite } from "@/lib/staging-sites";
import { useCanEdit } from "@/lib/access-context";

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
type Viewport = "desktop" | "tablet" | "mobile";

/** Shape returned by /api/preview?pr=<n> (mirrors lib/tools/vercel.ts DeploymentStatus). */
interface PreviewDeploymentStatus {
  url: string | null;
  state:
    | "BUILDING"
    | "ERROR"
    | "INITIALIZING"
    | "QUEUED"
    | "READY"
    | "CANCELED"
    | "NOT_FOUND";
  createdAt: number | null;
  readyAt: number | null;
  inspectorUrl: string | null;
  error?: string;
}

const VIEWPORTS: Record<Viewport, { width: string; label: string }> = {
  desktop: { width: "100%", label: "Desktop" },
  tablet: { width: "768px", label: "Tablet" },
  mobile: { width: "375px", label: "Mobile" },
};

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

/**
 * Guess a preview path from the changed files in a diff, using the configured
 * staging site map (generic Astro conventions - see lib/staging-sites.ts).
 * Returns the first changed file that maps to a URL, or "/" if none do.
 */
function guessPreviewPath(diff: string, sites: StagingSite[]): string {
  const lines = diff.split("\n");
  for (const line of lines) {
    if (!line.startsWith("diff --git")) continue;
    // "diff --git a/<path> b/<path>" - take the post-image path after " b/".
    const match = line.match(/ b\/(.+)$/);
    if (!match) continue;
    const url = urlForPath(match[1].trim(), sites);
    if (url) return url;
  }
  return "/";
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function ReviewView() {
  const canEdit = useCanEdit("review");
  // PR data
  const [prs, setPrs] = useState<PRWithReview[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedPR, setSelectedPR] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState<ReviewTab>("review");

  // Diff / detail
  const [diff, setDiff] = useState<string | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [viewMode, setViewMode] = useState<"preview" | "diff">("diff");

  // Actions
  const [merging, setMerging] = useState(false);
  const [mergeResult, setMergeResult] = useState<string | null>(null);
  const [requestingChanges, setRequestingChanges] = useState(false);
  const [changeComment, setChangeComment] = useState("");
  const [submittingReview, setSubmittingReview] = useState(false);
  const [reviewResult, setReviewResult] = useState<{
    message: string;
    success: boolean;
  } | null>(null);

  // Layout
  const [listCollapsed, setListCollapsed] = useState(false);
  const [viewport, setViewport] = useState<Viewport>("desktop");
  const [previewPath, setPreviewPath] = useState("/");

  // Vercel preview deployment for the selected PR
  const [previewDeployment, setPreviewDeployment] = useState<PreviewDeploymentStatus | null>(null);
  const [previewDeploymentLoading, setPreviewDeploymentLoading] = useState(false);

  // Admin-configured staging site map, for mapping diff paths to preview URLs.
  const [sites, setSites] = useState<StagingSite[]>(DEFAULT_STAGING_SITES);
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
  // Derived
  // -------------------------------------------------------------------------

  const { reviewPRs, changesRequestedPRs } = useMemo(() => {
    const review: PRWithReview[] = [];
    const changesRequested: PRWithReview[] = [];

    for (const pr of prs) {
      if (pr.reviewState === "CHANGES_REQUESTED" && !pr.hasNewCommits) {
        changesRequested.push(pr);
      } else {
        review.push(pr);
      }
    }

    return { reviewPRs: review, changesRequestedPRs: changesRequested };
  }, [prs]);

  const activePRs =
    activeTab === "review" ? reviewPRs : changesRequestedPRs;

  const activePR = prs.find((pr) => pr.number === selectedPR) || null;

  // -------------------------------------------------------------------------
  // Fetch PRs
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
    const interval = setInterval(fetchPRs, 60_000);
    return () => clearInterval(interval);
  }, [fetchPRs]);

  // -------------------------------------------------------------------------
  // Select PR + load diff
  // -------------------------------------------------------------------------

  const selectPR = useCallback(async (prNumber: number, branch: string) => {
    setSelectedPR(prNumber);
    setDiff(null);
    setDiffLoading(true);
    setMergeResult(null);
    setReviewResult(null);
    setRequestingChanges(false);
    setChangeComment("");
    setViewMode("diff");
    setPreviewDeployment(null);
    setPreviewDeploymentLoading(true);

    // Kick off the Vercel preview lookup in parallel with the diff fetch.
    // Look up by branch name - more reliable than PR id, since every preview
    // deployment carries meta-githubCommitRef but meta-githubPrId is only
    // tagged when Vercel sees the PR open event in real time.
    // Poll while Vercel is BUILDING/QUEUED/INITIALIZING up to ~2 minutes.
    (async () => {
      const POLL_INTERVAL_MS = 5000;
      const MAX_ATTEMPTS = 24; // ~2 minutes
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        try {
          const res = await fetch(`/api/preview?branch=${encodeURIComponent(branch)}`);
          if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            setPreviewDeployment({
              url: null,
              state: "ERROR",
              createdAt: null,
              readyAt: null,
              inspectorUrl: null,
              error: err.error || `HTTP ${res.status}`,
            });
            setPreviewDeploymentLoading(false);
            return;
          }
          const data: PreviewDeploymentStatus = await res.json();
          setPreviewDeployment(data);
          if (data.state === "READY" || data.state === "ERROR" || data.state === "CANCELED" || data.state === "NOT_FOUND") {
            setPreviewDeploymentLoading(false);
            return;
          }
          // Still building → wait and retry
        } catch (e) {
          setPreviewDeployment({
            url: null,
            state: "ERROR",
            createdAt: null,
            readyAt: null,
            inspectorUrl: null,
            error: e instanceof Error ? e.message : "Network error",
          });
          setPreviewDeploymentLoading(false);
          return;
        }
        await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
      }
      setPreviewDeploymentLoading(false);
    })();

    try {
      const res = await fetch(`/api/pr/${prNumber}/diff`);
      if (res.ok) {
        const data = await res.json();
        setDiff(data.diff);
        setPreviewPath(guessPreviewPath(data.diff, sites));
      } else {
        setDiff("Failed to load diff");
      }
    } catch {
      setDiff("Failed to load diff");
    } finally {
      setDiffLoading(false);
    }
  }, [sites]);

  // -------------------------------------------------------------------------
  // Merge
  // -------------------------------------------------------------------------

  const handleMerge = useCallback(async () => {
    if (!selectedPR) return;
    if (
      !confirm(
        `Merge PR #${selectedPR}? This will squash-merge into main and deploy to production.`
      )
    ) {
      return;
    }

    setMerging(true);
    setMergeResult(null);
    try {
      const res = await fetch(`/api/pr/${selectedPR}/merge`, {
        method: "POST",
      });
      const data = await res.json();
      if (res.ok && data.merged) {
        setMergeResult("Merged successfully! Deploying to production...");
        // Emit event for proactive suggestions
        const pr = prs.find((p) => p.number === selectedPR);
        if (pr) {
          emitHUDEvent({
            type: "pr_merged",
            prNumber: selectedPR,
            title: pr.title,
            files: pr.changed_files ? Array.from({ length: pr.changed_files }, (_, i) => `file-${i}`) : [],
          });
        }
        setTimeout(() => {
          fetchPRs();
          setSelectedPR(null);
          setDiff(null);
          setMergeResult(null);
        }, 2000);
      } else {
        setMergeResult(data.error || "Merge failed");
      }
    } catch {
      setMergeResult("Network error");
    } finally {
      setMerging(false);
    }
  }, [selectedPR, fetchPRs]);

  // -------------------------------------------------------------------------
  // Request Changes
  // -------------------------------------------------------------------------

  const handleRequestChanges = useCallback(async () => {
    if (!selectedPR || !changeComment.trim()) return;

    setSubmittingReview(true);
    setReviewResult(null);
    try {
      const res = await fetch(`/api/pr/${selectedPR}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          event: "REQUEST_CHANGES",
          comment: changeComment.trim(),
        }),
      });

      if (res.ok) {
        setReviewResult({ message: "Changes requested", success: true });
        setChangeComment("");
        setRequestingChanges(false);
        setTimeout(() => {
          fetchPRs();
          setReviewResult(null);
        }, 1500);
      } else {
        const data = await res.json();
        setReviewResult({
          message: data.error || "Failed to submit review",
          success: false,
        });
      }
    } catch {
      setReviewResult({ message: "Network error", success: false });
    } finally {
      setSubmittingReview(false);
    }
  }, [selectedPR, changeComment, fetchPRs]);

  // -------------------------------------------------------------------------
  // Render: Left panel - PR list
  // -------------------------------------------------------------------------

  const productionUrl = "";

  const isInChangesTab = activeTab === "changes_requested";

  return (
    <div className="flex h-full flex-col overflow-y-auto xl:flex-row xl:overflow-hidden">
      {/* ── Left panel: PR list ───────────────────────────── */}
      {!listCollapsed && (
        <div className="flex h-64 w-full shrink-0 flex-col border-b border-border bg-surface-alt xl:h-full xl:w-72 xl:border-b-0 xl:border-r">
          {/* Header */}
          <div className="flex items-center justify-between border-b border-border px-3 py-2.5">
            <div className="flex items-center gap-2">
              <GitPullRequest className="h-4 w-4 text-success" />
              <span className="text-sm font-semibold text-foreground">
                Pull Requests
              </span>
              {prs.length > 0 && (
                <Badge variant="info">{prs.length}</Badge>
              )}
            </div>
            <button
              onClick={fetchPRs}
              disabled={loading}
              className="rounded-lg p-1 text-muted transition-colors hover:bg-surface hover:text-foreground"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
              />
            </button>
          </div>

          {/* Tabs */}
          <div className="flex items-center gap-0.5 border-b border-border-light px-3">
            <button
              onClick={() => setActiveTab("review")}
              className={`relative px-2.5 py-2 text-xs font-medium transition-colors ${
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
              className={`relative px-2.5 py-2 text-xs font-medium transition-colors ${
                activeTab === "changes_requested"
                  ? "text-foreground"
                  : "text-muted hover:text-foreground"
              }`}
            >
              Changes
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

          {/* PR list */}
          <div className="flex-1 overflow-y-auto">
            {loading && prs.length === 0 ? (
              <div className="flex items-center justify-center py-12">
                <Loader2 className="h-4 w-4 animate-spin text-muted" />
              </div>
            ) : activePRs.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 px-4 py-12">
                <GitPullRequest className="h-8 w-8 text-muted opacity-40" />
                <p className="text-xs text-muted">
                  {activeTab === "review"
                    ? "No PRs to review"
                    : "No PRs with requested changes"}
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-border-light">
                {activePRs.map((pr) => (
                  <li key={pr.number}>
                    <button
                      onClick={() => selectPR(pr.number, pr.head.ref)}
                      className={`w-full px-3 py-3 text-left transition-colors ${
                        selectedPR === pr.number
                          ? "bg-surface border-l-2 border-l-hblue-500"
                          : "hover:bg-surface"
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        <GitPullRequest
                          className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                            isInChangesTab ? "text-amber-500" : "text-success"
                          }`}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-medium text-foreground line-clamp-2">
                            {pr.title}
                          </p>
                          <p className="mt-0.5 text-[10px] text-muted">
                            #{pr.number} &middot; {pr.user?.login} &middot;{" "}
                            {timeAgo(pr.created_at)}
                          </p>
                          {pr.hasNewCommits &&
                            pr.reviewState === "CHANGES_REQUESTED" && (
                              <Badge
                                variant="info"
                                className="mt-1 text-[9px] px-1 py-0"
                              >
                                Updated
                              </Badge>
                            )}
                        </div>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* List collapse toggle */}
      {listCollapsed && (
        <div className="relative flex h-8 w-full shrink-0 items-center border-b border-border bg-surface-alt/50 xl:h-auto xl:w-3 xl:border-b-0 xl:border-r">
          <button
            onClick={() => setListCollapsed(false)}
            className="absolute left-1/2 top-1/2 z-10 flex h-6 w-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-surface text-muted shadow-sm hover:bg-surface-alt hover:text-foreground xl:-right-3 xl:left-auto xl:translate-x-0"
            title="Show PR list"
          >
            <PanelLeftOpen className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* ── Middle panel: Diff / details ──────────────────── */}
      <div className="flex h-[70dvh] min-h-[32rem] w-full shrink-0 flex-col overflow-hidden border-b border-border xl:h-full xl:min-h-0 xl:w-[440px] xl:border-b-0 xl:border-r">
        {!selectedPR ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6">
            <GitPullRequest className="h-10 w-10 text-muted opacity-30" />
            <p className="text-sm text-muted">Select a PR to review</p>
            <p className="text-center text-xs text-muted">
              Choose a pull request from the list to see the diff and preview
              the changes.
            </p>
          </div>
        ) : (
          <>
            {/* PR header bar */}
            <div className="shrink-0 border-b border-border bg-surface px-4 py-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm font-semibold text-foreground">
                    {activePR?.title}
                  </h3>
                  <p className="mt-0.5 text-xs text-muted">
                    #{activePR?.number} &middot;{" "}
                    {activePR?.head?.ref} &rarr; {activePR?.base?.ref}
                    {activePR?.changed_files != null && (
                      <>
                        {" "}
                        &middot; {activePR.changed_files} file
                        {activePR.changed_files !== 1 ? "s" : ""}
                      </>
                    )}
                    {activePR?.additions != null && (
                      <span className="ml-1 text-success">
                        +{activePR.additions}
                      </span>
                    )}
                    {activePR?.deletions != null && (
                      <span className="ml-1 text-danger">
                        -{activePR.deletions}
                      </span>
                    )}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {listCollapsed && (
                    <button
                      onClick={() => setListCollapsed(false)}
                      className="rounded p-1 text-muted hover:bg-surface-alt hover:text-foreground"
                      title="Show PR list"
                    >
                      <PanelLeftOpen className="h-3.5 w-3.5" />
                    </button>
                  )}
                  {!listCollapsed && (
                    <button
                      onClick={() => setListCollapsed(true)}
                      className="rounded p-1 text-muted hover:bg-surface-alt hover:text-foreground"
                      title="Collapse PR list"
                    >
                      <PanelLeftClose className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <a
                    href={activePR?.html_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded p-1 text-muted hover:bg-surface-alt hover:text-foreground"
                    title="View on GitHub"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              </div>

              {/* Review comment banner (for Changes Requested tab) */}
              {activePR?.reviewState === "CHANGES_REQUESTED" &&
                activePR?.reviewComment && (
                  <div className="mt-2 rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2">
                    <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-amber-600 dark:text-amber-400">
                      <MessageSquare className="h-3 w-3" />
                      Feedback from {activePR.reviewer}
                      {activePR.reviewedAt && (
                        <span className="font-normal text-muted">
                          &middot; {timeAgo(activePR.reviewedAt)}
                        </span>
                      )}
                    </div>
                    <div className="prose prose-sm max-w-none text-xs text-foreground">
                      <ReactMarkdown>{activePR.reviewComment}</ReactMarkdown>
                    </div>
                  </div>
                )}

              {/* View mode toggle: Diff / Preview */}
              {diff && !diffLoading && (
                <div className="mt-2 flex items-center gap-1 rounded-lg border border-border-light bg-surface-alt p-0.5">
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
                  <button
                    onClick={() => setViewMode("preview")}
                    className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      viewMode === "preview"
                        ? "bg-surface text-foreground shadow-sm"
                        : "text-muted hover:text-foreground"
                    }`}
                  >
                    <FileText className="h-3 w-3" />
                    Content
                  </button>
                </div>
              )}
            </div>

            {/* Scrollable body + diff (description sits inside the scroll
                area so a long PR body can't push the diff and action
                buttons off-screen). */}
            <div className="min-h-0 flex-1 overflow-y-auto">
              {activePR?.body && (
                <div className="border-b border-border-light bg-surface-alt/50 px-4 py-2">
                  <div className="prose prose-sm max-w-none text-xs text-muted">
                    <ReactMarkdown>{activePR.body}</ReactMarkdown>
                  </div>
                </div>
              )}

              <div className="px-4 py-3">
                {diffLoading ? (
                  <div className="flex items-center justify-center py-12">
                    <Loader2 className="h-5 w-5 animate-spin text-muted" />
                  </div>
                ) : diff ? (
                  viewMode === "diff" ? (
                    <DiffViewer diff={diff} />
                  ) : (
                    <div className="prose prose-sm max-w-none text-foreground">
                      <ReactMarkdown>
                        {extractAddedContent(diff)}
                      </ReactMarkdown>
                    </div>
                  )
                ) : null}
              </div>
            </div>

            {/* Result banners */}
            {mergeResult && (
              <div
                className={`flex items-center gap-1.5 border-t px-4 py-2 text-xs ${
                  mergeResult.includes("success")
                    ? "border-success/20 bg-success-light text-success"
                    : "border-danger/20 bg-danger-light text-danger"
                }`}
              >
                {mergeResult.includes("success") ? (
                  <GitMerge className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>{mergeResult}</span>
              </div>
            )}

            {reviewResult && (
              <div
                className={`flex items-center gap-1.5 border-t px-4 py-2 text-xs ${
                  reviewResult.success
                    ? "border-amber-500/20 bg-amber-500/5 text-amber-600 dark:text-amber-400"
                    : "border-danger/20 bg-danger-light text-danger"
                }`}
              >
                {reviewResult.success ? (
                  <MessageSquare className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>{reviewResult.message}</span>
              </div>
            )}

            {/* Request Changes input */}
            {requestingChanges && (
              <div className="shrink-0 border-t border-border bg-surface px-4 py-3">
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
                      handleRequestChanges();
                    }
                  }}
                />
                <div className="mt-1.5 flex items-center gap-2">
                  <button
                    onClick={handleRequestChanges}
                    disabled={submittingReview || !changeComment.trim()}
                    className="flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-amber-600 disabled:opacity-50"
                  >
                    {submittingReview ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Send className="h-3 w-3" />
                    )}
                    Submit
                  </button>
                  <button
                    onClick={() => {
                      setRequestingChanges(false);
                      setChangeComment("");
                    }}
                    className="rounded-lg px-3 py-1.5 text-xs font-medium text-muted transition-colors hover:text-foreground"
                  >
                    Cancel
                  </button>
                  <span className="ml-auto text-[10px] text-muted">
                    Ctrl+Enter
                  </span>
                </div>
              </div>
            )}

            {/* Action buttons */}
            <div className="shrink-0 border-t border-border bg-surface px-4 py-3">
              <div className="flex items-center gap-2">
                <button
                  onClick={handleMerge}
                  disabled={merging || !canEdit}
                  title={canEdit ? undefined : "You have view-only access to Review"}
                  className="flex items-center gap-1.5 rounded-lg bg-success px-3 py-2 text-xs font-semibold text-white transition-colors hover:opacity-90 disabled:opacity-50"
                >
                  {merging ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <GitMerge className="h-3.5 w-3.5" />
                  )}
                  Approve & Merge
                </button>
                {!requestingChanges && (
                  <button
                    onClick={() => setRequestingChanges(true)}
                    className="flex items-center gap-1.5 rounded-lg border border-amber-500/30 px-3 py-2 text-xs font-medium text-amber-600 transition-colors hover:bg-amber-500/10 dark:text-amber-400"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Request Changes
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </div>

      {/* ── Right panel: PR preview (Vercel deployment) ─────── */}
      <div className="flex h-[70dvh] min-h-[28rem] w-full shrink-0 flex-col xl:h-full xl:min-h-0 xl:min-w-0 xl:flex-1">
        {(() => {
          // Resolve which URL to show: PR preview deployment if READY,
          // otherwise fall back to production so the surrounding chrome
          // doesn't look empty while Vercel is still building.
          const previewReady = previewDeployment?.state === "READY" && previewDeployment.url;
          const iframeBaseUrl = previewReady ? previewDeployment!.url! : productionUrl;
          const iframeFullUrl = `${iframeBaseUrl}${previewPath}`;
          const isBuilding =
            previewDeployment?.state === "BUILDING" ||
            previewDeployment?.state === "QUEUED" ||
            previewDeployment?.state === "INITIALIZING" ||
            previewDeploymentLoading;
          const buildFailed = previewDeployment?.state === "ERROR" || previewDeployment?.state === "CANCELED";
          const noDeployment = previewDeployment?.state === "NOT_FOUND";

          return (
            <>
              {/* Preview toolbar */}
              <div className="flex items-center gap-2 border-b border-border bg-surface px-3 py-2">
                {previewReady ? (
                  <Badge variant="info" className="flex items-center gap-1">
                    PR Preview
                  </Badge>
                ) : isBuilding ? (
                  <Badge variant="warning" className="flex items-center gap-1">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    Building
                  </Badge>
                ) : buildFailed || noDeployment ? (
                  <Badge variant="success" className="flex items-center gap-1" title="No PR preview available - showing production">
                    Production (fallback)
                  </Badge>
                ) : (
                  <Badge variant="success" className="flex items-center gap-1">
                    Production
                  </Badge>
                )}

                {/* Path display */}
                <div className="flex flex-1 items-center rounded-lg border border-border bg-background px-2 py-1">
                  <Globe className="mr-1.5 h-3 w-3 shrink-0 text-muted" />
                  <span className="truncate text-xs text-muted" title={iframeFullUrl}>
                    {iframeFullUrl}
                  </span>
                </div>

                {/* Viewport toggles */}
                <div className="flex items-center gap-0.5 rounded-lg border border-border-light bg-surface-alt p-0.5">
                  {(
                    Object.entries(VIEWPORTS) as [
                      Viewport,
                      { width: string; label: string },
                    ][]
                  ).map(([key, v]) => (
                    <button
                      key={key}
                      onClick={() => setViewport(key)}
                      className={`rounded-md p-1.5 text-xs transition-colors ${
                        viewport === key
                          ? "bg-surface text-foreground shadow-sm"
                          : "text-muted hover:text-foreground"
                      }`}
                      title={v.label}
                    >
                      {key === "desktop" && <Monitor className="h-3.5 w-3.5" />}
                      {key === "tablet" && <Tablet className="h-3.5 w-3.5" />}
                      {key === "mobile" && <Smartphone className="h-3.5 w-3.5" />}
                    </button>
                  ))}
                </div>

                {/* External link */}
                <a
                  href={iframeFullUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-lg p-1.5 text-muted transition-colors hover:bg-surface-alt hover:text-foreground"
                  title="Open in new tab"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>

              {/* Iframe area */}
              <div className="relative flex flex-1 justify-center overflow-auto bg-neutral-100 dark:bg-neutral-900">
                {!selectedPR ? (
                  <div className="flex flex-col items-center justify-center gap-3">
                    <Globe className="h-10 w-10 text-muted opacity-30" />
                    <p className="text-sm text-muted">
                      Select a PR to preview the affected pages
                    </p>
                  </div>
                ) : (
                  <>
                    <iframe
                      src={iframeFullUrl}
                      style={{ width: VIEWPORTS[viewport].width }}
                      className="h-full border-0 bg-white"
                      title="PR preview"
                    />
                    {/* Overlay status while Vercel hasn't produced a preview yet */}
                    {isBuilding && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/85 p-6 text-center">
                        <Loader2 className="h-8 w-8 animate-spin text-hblue-500" />
                        <p className="text-sm font-medium text-foreground">Building PR preview…</p>
                        <p className="max-w-xs text-xs text-muted">
                          Vercel is deploying this branch. This usually takes 30–60 seconds.
                        </p>
                        {previewDeployment?.inspectorUrl && (
                          <a
                            href={previewDeployment.inspectorUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-xs text-hblue-500 underline"
                          >
                            View build logs
                          </a>
                        )}
                      </div>
                    )}
                    {(buildFailed || noDeployment) && (
                      <div className="absolute left-3 top-3 max-w-sm rounded-lg border border-border bg-surface px-3 py-2 text-xs shadow-md">
                        <p className="font-medium text-foreground">
                          {buildFailed ? "PR preview build failed" : "No PR preview deployment found"}
                        </p>
                        <p className="mt-0.5 text-muted">
                          {buildFailed
                            ? "Showing the current production page instead - the staged changes will NOT be visible."
                            : "Vercel hasn't created a deployment for this branch yet. Showing production."}
                        </p>
                        {previewDeployment?.error && (
                          <p className="mt-1 font-mono text-[10px] text-danger">{previewDeployment.error}</p>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            </>
          );
        })()}
      </div>
    </div>
  );
}
