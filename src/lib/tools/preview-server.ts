/**
 * Preview server client - calls the remote preview server API on the droplet.
 *
 * This replaces direct filesystem access (local-site.ts) for production use.
 * The preview server manages:
 *   - File reads/writes on the repo clone
 *   - Astro dev server lifecycle
 *   - Staging session tracking (approve → PR+merge, reject → revert)
 */

import { env } from "@/lib/env";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface StagedFile {
  path: string;
  action: "create" | "modify" | "delete";
  timestamp: number;
}

export interface StagingData {
  active: boolean;
  sessionId: string | null;
  createdAt: number | null;
  totalChanges: number;
  files: StagedFile[];
}

export interface DevServerStatus {
  status: "stopped" | "starting" | "running" | "error";
  port: number;
  healthy: boolean;
  error: string | null;
  recentLogs: string[];
}

// ---------------------------------------------------------------------------
// Fetch helper
// ---------------------------------------------------------------------------

async function previewFetch<T>(
  path: string,
  init?: RequestInit
): Promise<T> {
  const url = `${env.PREVIEW_SERVER_URL}${path}`;
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${env.PREVIEW_SERVER_SECRET}`,
      ...init?.headers,
    },
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Preview server ${res.status}: ${body}`);
  }

  return res.json() as Promise<T>;
}

// ---------------------------------------------------------------------------
// File operations
// ---------------------------------------------------------------------------

export async function readFile(filePath: string): Promise<{ path: string; content: string }> {
  return previewFetch(`/files/read?path=${encodeURIComponent(filePath)}`);
}

export async function listDirectory(
  dirPath: string
): Promise<{
  path: string;
  entries: Array<{ name: string; path: string; type: "file" | "directory" }>;
}> {
  return previewFetch(`/files/list?path=${encodeURIComponent(dirPath)}`);
}

export async function writeFiles(
  operations: Array<{
    action: "create" | "modify" | "delete" | "search_replace" | "create_binary";
    path: string;
    content?: string;
    content_base64?: string;
    search?: string;
    replace?: string;
    replace_all?: boolean;
  }>
): Promise<{ filesChanged: number; totalChanges: number; files: StagedFile[] }> {
  return previewFetch("/files/write", {
    method: "POST",
    body: JSON.stringify({ operations }),
  });
}

export async function readBinaryFile(
  filePath: string
): Promise<{ path: string; mediaType: string; data: string; bytes: number }> {
  return previewFetch(`/files/read-binary?path=${encodeURIComponent(filePath)}`);
}

// ---------------------------------------------------------------------------
// Staging session
// ---------------------------------------------------------------------------

export async function getSession(): Promise<StagingData> {
  return previewFetch("/session");
}

export async function approveSession(
  title: string,
  description?: string
): Promise<{
  success: boolean;
  pr_number: number;
  pr_url: string;
  branch: string;
  merged: boolean;
  /** Staged deletes dropped from the PR - the file wasn't on the base branch. */
  skipped: string[];
  message: string;
}> {
  return previewFetch("/session/approve", {
    method: "POST",
    body: JSON.stringify({ title, description }),
  });
}

export async function rejectSession(): Promise<{
  success: boolean;
  reverted: number;
  message: string;
}> {
  return previewFetch("/session/reject", { method: "POST" });
}

export async function clearSession(): Promise<{ success: boolean }> {
  return previewFetch("/session/clear", { method: "POST" });
}

// ---------------------------------------------------------------------------
// Dev server
// ---------------------------------------------------------------------------

export async function getDevServerStatus(): Promise<DevServerStatus> {
  return previewFetch("/dev-server");
}

export async function startDevServer(): Promise<{ status: string; port: number }> {
  return previewFetch("/dev-server/start", { method: "POST" });
}

export async function stopDevServer(): Promise<{ status: string }> {
  return previewFetch("/dev-server/stop", { method: "POST" });
}

// ---------------------------------------------------------------------------
// Git
// ---------------------------------------------------------------------------

export async function gitPull(): Promise<{ success: boolean; output: string }> {
  return previewFetch("/git/pull", { method: "POST" });
}

// ---------------------------------------------------------------------------
// Health check
// ---------------------------------------------------------------------------

export async function healthCheck(): Promise<{ ok: boolean; repoPath: string; astroPort: number }> {
  // Health check doesn't require auth
  const url = `${env.PREVIEW_SERVER_URL}/health`;
  const res = await fetch(url);
  return res.json();
}
