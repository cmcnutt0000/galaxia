/**
 * GitHub API client — ported from worker/src/github.ts
 *
 * Creates branches, commits, and pull requests via the GitHub REST API.
 */

import { env } from "@/lib/env";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface GitHubRef {
  ref: string;
  object: { sha: string };
}

interface GitHubBlob {
  sha: string;
}

interface GitHubTree {
  sha: string;
}

interface GitHubCommit {
  sha: string;
}

export interface GitHubPR {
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
}

interface GitHubEvent {
  id: string;
  type: string;
  actor: { login: string };
  created_at: string;
  payload: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// API client
// ---------------------------------------------------------------------------

async function ghFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const url = `https://api.github.com/repos/${env.GITHUB_OWNER}/${env.GITHUB_REPO}${path}`;
  const response = await fetch(url, {
    ...options,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "galaxia",
      ...(options.headers as Record<string, string> || {}),
    },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`GitHub API ${response.status} ${env.GITHUB_OWNER}/${env.GITHUB_REPO}${path}: ${errorText}`);
  }

  return response.json() as Promise<T>;
}

// ---------------------------------------------------------------------------
// Branch + Commit + PR workflow
// ---------------------------------------------------------------------------

async function getDefaultBranchSha(): Promise<string> {
  const branch = (env.GITHUB_DEFAULT_BRANCH || "main").trim();
  const ref = await ghFetch<GitHubRef>(
    `/git/ref/heads/${branch}`
  );
  return ref.object.sha;
}

async function createBranch(branchName: string): Promise<string> {
  const baseSha = await getDefaultBranchSha();
  await ghFetch<GitHubRef>("/git/refs", {
    method: "POST",
    body: JSON.stringify({
      ref: `refs/heads/${branchName}`,
      sha: baseSha,
    }),
  });
  return baseSha;
}

export async function getFileContent(
  path: string,
  ref?: string
): Promise<string | null> {
  try {
    const query = ref ? `?ref=${ref}` : "";
    const content = await ghFetch<{ content: string }>(
      `/contents/${path}${query}`
    );
    return atob(content.content.replace(/\n/g, ""));
  } catch {
    return null;
  }
}

async function createCommit(
  branchName: string,
  baseSha: string,
  files: Array<{ path: string; content: string }>,
  message: string
): Promise<string> {
  const treeItems = [];
  for (const file of files) {
    const blob = await ghFetch<GitHubBlob>("/git/blobs", {
      method: "POST",
      body: JSON.stringify({ content: file.content, encoding: "utf-8" }),
    });
    treeItems.push({
      path: file.path,
      mode: "100644" as const,
      type: "blob" as const,
      sha: blob.sha,
    });
  }

  const tree = await ghFetch<GitHubTree>("/git/trees", {
    method: "POST",
    body: JSON.stringify({ base_tree: baseSha, tree: treeItems }),
  });

  const commit = await ghFetch<GitHubCommit>("/git/commits", {
    method: "POST",
    body: JSON.stringify({
      message,
      tree: tree.sha,
      parents: [baseSha],
    }),
  });

  await ghFetch(`/git/refs/heads/${branchName}`, {
    method: "PATCH",
    body: JSON.stringify({ sha: commit.sha }),
  });

  return commit.sha;
}

async function openPR(
  branchName: string,
  title: string,
  body: string
): Promise<GitHubPR> {
  const base = (env.GITHUB_DEFAULT_BRANCH || "main").trim();
  if (!base) {
    throw new Error(`GITHUB_DEFAULT_BRANCH is empty. env value: '${env.GITHUB_DEFAULT_BRANCH}'`);
  }
  const prPayload = { title, body, head: branchName, base };
  try {
    return await ghFetch<GitHubPR>("/pulls", {
      method: "POST",
      body: JSON.stringify(prPayload),
    });
  } catch (error) {
    // Re-throw with the full payload for debugging
    throw new Error(
      `Failed to create PR. Payload: ${JSON.stringify({ head: branchName, base, repo: `${env.GITHUB_OWNER}/${env.GITHUB_REPO}` })}. Original error: ${error instanceof Error ? error.message : error}`
    );
  }
}

/**
 * Full workflow: create branch → commit files → open PR.
 */
export async function createPRWithFiles(opts: {
  branchName: string;
  files: Array<{ path: string; content: string }>;
  commitMessage: string;
  prTitle: string;
  prBody: string;
}): Promise<{ pr_url: string; pr_number: number; branch: string }> {
  const baseSha = await createBranch(opts.branchName);
  await createCommit(opts.branchName, baseSha, opts.files, opts.commitMessage);
  const pr = await openPR(opts.branchName, opts.prTitle, opts.prBody);
  return {
    pr_url: pr.html_url,
    pr_number: pr.number,
    branch: opts.branchName,
  };
}

// ---------------------------------------------------------------------------
// PR management
// ---------------------------------------------------------------------------

export async function listOpenPRs(): Promise<GitHubPR[]> {
  return ghFetch<GitHubPR[]>("/pulls?state=open&sort=updated&direction=desc");
}

export async function getPR(prNumber: number): Promise<GitHubPR> {
  return ghFetch<GitHubPR>(`/pulls/${prNumber}`);
}

export async function getPRDiff(prNumber: number): Promise<string> {
  const url = `https://api.github.com/repos/${env.GITHUB_OWNER}/${env.GITHUB_REPO}/pulls/${prNumber}`;
  const response = await fetch(url, {
    headers: {
      Accept: "application/vnd.github.v3.diff",
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "galaxia",
    },
  });
  if (!response.ok) {
    throw new Error(`GitHub API ${response.status}: ${await response.text()}`);
  }
  return response.text();
}

export async function mergePR(
  prNumber: number,
  mergeMethod: "merge" | "squash" | "rebase" = "squash"
): Promise<{ sha: string; merged: boolean }> {
  return ghFetch(`/pulls/${prNumber}/merge`, {
    method: "PUT",
    body: JSON.stringify({ merge_method: mergeMethod }),
  });
}

// ---------------------------------------------------------------------------
// PR Reviews
// ---------------------------------------------------------------------------

export interface GitHubReview {
  id: number;
  user: { login: string; avatar_url: string };
  body: string;
  state: "APPROVED" | "CHANGES_REQUESTED" | "COMMENTED" | "DISMISSED" | "PENDING";
  submitted_at: string;
}

/**
 * List reviews on a PR — returns all reviews in chronological order.
 */
export async function listPRReviews(prNumber: number): Promise<GitHubReview[]> {
  return ghFetch<GitHubReview[]>(`/pulls/${prNumber}/reviews`);
}

/**
 * Submit a review on a PR.
 * Use event "REQUEST_CHANGES" to request changes, or "APPROVE" to approve.
 */
export async function submitPRReview(
  prNumber: number,
  event: "APPROVE" | "REQUEST_CHANGES" | "COMMENT",
  body: string
): Promise<GitHubReview> {
  return ghFetch<GitHubReview>(`/pulls/${prNumber}/reviews`, {
    method: "POST",
    body: JSON.stringify({ event, body }),
  });
}

/**
 * Dismiss a review (e.g. when PR is updated and stale review should be cleared).
 */
export async function dismissReview(
  prNumber: number,
  reviewId: number,
  message: string = "Dismissed — new changes pushed"
): Promise<GitHubReview> {
  return ghFetch<GitHubReview>(`/pulls/${prNumber}/reviews/${reviewId}/dismissals`, {
    method: "PUT",
    body: JSON.stringify({ message }),
  });
}

/**
 * Get the latest actionable review state for a PR.
 * Returns the most recent non-COMMENTED, non-PENDING review, or null.
 */
export async function getLatestReviewState(prNumber: number): Promise<{
  state: GitHubReview["state"];
  body: string;
  reviewer: string;
  submitted_at: string;
} | null> {
  const reviews = await listPRReviews(prNumber);
  // Find the latest APPROVED or CHANGES_REQUESTED review
  const actionable = reviews
    .filter((r) => r.state === "APPROVED" || r.state === "CHANGES_REQUESTED")
    .sort((a, b) => new Date(b.submitted_at).getTime() - new Date(a.submitted_at).getTime());

  if (actionable.length === 0) return null;

  const latest = actionable[0];
  return {
    state: latest.state,
    body: latest.body,
    reviewer: latest.user.login,
    submitted_at: latest.submitted_at,
  };
}

// ---------------------------------------------------------------------------
// Activity feed
// ---------------------------------------------------------------------------

export async function getRecentEvents(): Promise<GitHubEvent[]> {
  return ghFetch<GitHubEvent[]>("/events?per_page=20");
}

// ---------------------------------------------------------------------------
// Content changes — recent commits touching content directories
// ---------------------------------------------------------------------------

export interface ContentCommit {
  sha: string;
  message: string;
  author: string;
  date: string;
  files: Array<{
    filename: string;
    status: string; // "added" | "modified" | "removed"
    additions: number;
    deletions: number;
  }>;
}

/**
 * Get recent commits that touch a specific path prefix.
 * Uses the GitHub Commits API with the `path` parameter.
 */
export async function getRecentCommitsForPath(
  pathPrefix: string,
  limit: number = 20
): Promise<ContentCommit[]> {
  // Get commit list for the path
  const commits = await ghFetch<
    Array<{
      sha: string;
      commit: {
        message: string;
        author: { name: string; date: string };
      };
    }>
  >(`/commits?path=${encodeURIComponent(pathPrefix)}&per_page=${limit}`);

  // Fetch file details for each commit (in parallel, max 10)
  const detailed = await Promise.all(
    commits.slice(0, 10).map(async (c) => {
      try {
        const detail = await ghFetch<{
          files?: Array<{
            filename: string;
            status: string;
            additions: number;
            deletions: number;
          }>;
        }>(`/commits/${c.sha}`);

        // Filter to only files within the content path
        const contentFiles = (detail.files || []).filter((f) =>
          f.filename.startsWith(pathPrefix)
        );

        return {
          sha: c.sha,
          message: c.commit.message,
          author: c.commit.author.name,
          date: c.commit.author.date,
          files: contentFiles,
        };
      } catch {
        return {
          sha: c.sha,
          message: c.commit.message,
          author: c.commit.author.name,
          date: c.commit.author.date,
          files: [],
        };
      }
    })
  );

  // Filter out commits with no matching content files
  return detailed.filter((c) => c.files.length > 0);
}

// ---------------------------------------------------------------------------
// Directory listing (for AI to browse content collections)
// ---------------------------------------------------------------------------

export interface GitHubTreeEntry {
  path: string;
  type: "blob" | "tree";
  size?: number;
}

/**
 * List files in a directory on the default branch.
 * Uses the Trees API for efficient recursive listing.
 */
export async function listDirectory(
  dirPath: string
): Promise<GitHubTreeEntry[]> {
  try {
    // Get the tree SHA for the directory
    const contents = await ghFetch<
      Array<{
        name: string;
        path: string;
        type: "file" | "dir";
        size?: number;
      }>
    >(`/contents/${dirPath}?ref=${env.GITHUB_DEFAULT_BRANCH}`);

    return contents.map((item) => ({
      path: item.path,
      type: item.type === "dir" ? "tree" : "blob",
      size: item.size,
    }));
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Multi-file commit with deletions
// ---------------------------------------------------------------------------

interface FileOperation {
  action: "create" | "modify" | "delete";
  path: string;
  content?: string;
}

/**
 * Create a PR with multiple file operations (create, modify, delete).
 * Extends createPRWithFiles to support deletions via the Git Trees API.
 */
export async function createPRWithOperations(opts: {
  branchName: string;
  operations: FileOperation[];
  commitMessage: string;
  prTitle: string;
  prBody: string;
}): Promise<{ pr_url: string; pr_number: number; branch: string }> {
  const baseSha = await createBranch(opts.branchName);

  // Build tree items — deletions use sha: null
  const treeItems = [];
  for (const op of opts.operations) {
    if (op.action === "delete") {
      treeItems.push({
        path: op.path,
        mode: "100644" as const,
        type: "blob" as const,
        sha: null,
      });
    } else {
      // create or modify — upload blob first
      const blob = await ghFetch<GitHubBlob>("/git/blobs", {
        method: "POST",
        body: JSON.stringify({ content: op.content || "", encoding: "utf-8" }),
      });
      treeItems.push({
        path: op.path,
        mode: "100644" as const,
        type: "blob" as const,
        sha: blob.sha,
      });
    }
  }

  const tree = await ghFetch<GitHubTree>("/git/trees", {
    method: "POST",
    body: JSON.stringify({ base_tree: baseSha, tree: treeItems }),
  });

  const commit = await ghFetch<GitHubCommit>("/git/commits", {
    method: "POST",
    body: JSON.stringify({
      message: opts.commitMessage,
      tree: tree.sha,
      parents: [baseSha],
    }),
  });

  await ghFetch(`/git/refs/heads/${opts.branchName}`, {
    method: "PATCH",
    body: JSON.stringify({ sha: commit.sha }),
  });

  const pr = await openPR(opts.branchName, opts.prTitle, opts.prBody);
  return {
    pr_url: pr.html_url,
    pr_number: pr.number,
    branch: opts.branchName,
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/[\s_]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
}
