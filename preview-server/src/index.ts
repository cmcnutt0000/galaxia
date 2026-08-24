/**
 * Preview Server
 *
 * Lightweight Express server that runs on the Plane droplet alongside the
 * git repo. It provides:
 *
 * 1. File read/write API (used by Galaxia tool-executor on Vercel)
 * 2. Astro dev server management (start/stop/status)
 * 3. Staging session tracking (approve → PR+merge, reject → revert)
 *
 * The Astro dev server runs on ASTRO_PORT and serves the live preview.
 * This Express API runs on API_PORT.
 *
 * Environment variables:
 *   PREVIEW_SECRET       - shared secret for authenticating Galaxia requests
 *   REPO_PATH            - path to the git repo clone (default: ./repo)
 *   API_PORT             - port for this API server (default: 3100)
 *   ASTRO_PORT           - port for Astro dev server (default: 4321)
 *   GITHUB_TOKEN         - GitHub PAT for creating PRs on approve
 *   GITHUB_OWNER         - GitHub repo owner (required)
 *   GITHUB_REPO          - GitHub repo name (required)
 *   GITHUB_WEBHOOK_SECRET - secret for verifying GitHub webhook signatures
 */

import express from "express";
import cors from "cors";
import crypto from "crypto";
import { readFile, writeFile, mkdir, unlink, readdir, stat } from "fs/promises";
import { dirname, join, resolve, relative, isAbsolute, sep } from "path";
import { spawn, execSync, type ChildProcess } from "child_process";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const API_PORT = parseInt(process.env.API_PORT || "3100", 10);
const ASTRO_PORT = parseInt(process.env.ASTRO_PORT || "4321", 10);
const PREVIEW_SECRET = process.env.PREVIEW_SECRET || "";
if (!PREVIEW_SECRET) {
  console.error(
    "FATAL: PREVIEW_SECRET is not set. Refusing to start — the server exposes repo read/write, process spawn, and PR creation with the GitHub token, so it must never run with a known/absent secret."
  );
  process.exit(1);
}
const REPO_PATH = resolve(process.env.REPO_PATH || "./repo");
const GITHUB_TOKEN = process.env.GITHUB_TOKEN || "";
const GITHUB_OWNER = process.env.GITHUB_OWNER || "";
const GITHUB_REPO = process.env.GITHUB_REPO || "";
const GITHUB_DEFAULT_BRANCH = process.env.GITHUB_DEFAULT_BRANCH || "main";
const GITHUB_WEBHOOK_SECRET = process.env.GITHUB_WEBHOOK_SECRET || "";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface FileChange {
  action: "create" | "modify" | "delete";
  path: string;
  originalContent?: string;
  newContent?: string;
  // "utf-8" (text, default) or "base64" (binary images). Determines how the
  // stored content is decoded on revert and encoded into the GitHub blob.
  encoding?: "utf-8" | "base64";
  timestamp: number;
}

interface StagingSession {
  id: string;
  changes: FileChange[];
  createdAt: number;
}

type DevServerStatus = "stopped" | "starting" | "running" | "error";

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let activeSession: StagingSession | null = null;
let devProcess: ChildProcess | null = null;
let devStatus: DevServerStatus = "stopped";
let devError: string | null = null;
const devLogs: string[] = [];
const MAX_LOGS = 200;

function addLog(line: string) {
  devLogs.push(line);
  if (devLogs.length > MAX_LOGS) devLogs.shift();
}

// ---------------------------------------------------------------------------
// Git sync - make the local clone an exact mirror of origin/<branch>.
//
// Uses `fetch` + `reset --hard` instead of `pull --ff-only`. The clone is a
// disposable mirror, never a source of truth, so a stray local commit or a
// dirty working tree should never be able to wedge auto-sync. `--ff-only`
// could (and did) freeze the clone ~170 commits behind: a one-off commit made
// directly on the droplet diverged the branch, and every webhook pull after
// that failed with "not possible to fast-forward". `reset --hard` is
// idempotent and self-healing - it always converges on origin regardless of
// local state.
// ---------------------------------------------------------------------------

function syncRepoToOrigin(): string {
  const branch = GITHUB_DEFAULT_BRANCH.trim();
  execSync(`git fetch origin ${branch} --prune`, {
    cwd: REPO_PATH,
    timeout: 60000,
  });
  return execSync(`git reset --hard origin/${branch}`, {
    cwd: REPO_PATH,
    timeout: 30000,
  }).toString();
}

// ---------------------------------------------------------------------------
// Path safety
// ---------------------------------------------------------------------------

function safePath(relativePath: string): string {
  const abs = resolve(REPO_PATH, relativePath);
  // Boundary check, not a prefix check: `startsWith(REPO_PATH)` would let
  // `../repo-secrets/…` through when REPO_PATH is `/srv/repo`.
  const rel = relative(REPO_PATH, abs);
  if (rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel)) {
    throw new Error(`Path escapes repo root: ${relativePath}`);
  }
  return abs;
}

// Binary (non-text) file extensions the agent can read/write as base64.
const IMAGE_MEDIA_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

/** Guess a media type from a file path's extension, defaulting to octet-stream. */
function mediaTypeForPath(p: string): string {
  const ext = p.slice(p.lastIndexOf(".")).toLowerCase();
  return IMAGE_MEDIA_TYPES[ext] || "application/octet-stream";
}

/** True for extensions we treat as binary (base64) rather than utf-8 text. */
function isBinaryPath(p: string): boolean {
  const ext = p.slice(p.lastIndexOf(".")).toLowerCase();
  // SVG is XML text, so exclude it - it round-trips fine as utf-8.
  return ext in IMAGE_MEDIA_TYPES && ext !== ".svg";
}

/** Decode a stored FileChange's originalContent back into bytes for revert. */
function restoreBuffer(change: { originalContent?: string; encoding?: "utf-8" | "base64" }): Buffer {
  return Buffer.from(change.originalContent || "", change.encoding === "base64" ? "base64" : "utf-8");
}

// ---------------------------------------------------------------------------
// Auth middleware
// ---------------------------------------------------------------------------

function authMiddleware(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  const token = req.headers.authorization?.replace("Bearer ", "");
  if (token !== PREVIEW_SECRET) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  next();
}

// ---------------------------------------------------------------------------
// Express app
// ---------------------------------------------------------------------------

const app = express();
app.use(cors());

// -------------------------------------------------------------------------
// GitHub webhook - must be before express.json() to get raw body for HMAC
// -------------------------------------------------------------------------

app.post("/webhook/github", express.raw({ type: "application/json" }), (req, res) => {
  const rawBody = req.body as Buffer;

  // Fail closed: this handler runs before authMiddleware and does a destructive
  // `git fetch` + `git reset --hard`, so an unverified webhook must be refused,
  // not silently trusted, when no secret is configured.
  if (!GITHUB_WEBHOOK_SECRET) {
    res.status(503).json({ error: "Webhook not configured (GITHUB_WEBHOOK_SECRET unset)" });
    return;
  }
  const sig = req.headers["x-hub-signature-256"] as string | undefined;
  if (!sig) {
    res.status(401).json({ error: "Missing signature" });
    return;
  }
  const expected =
    "sha256=" +
    crypto.createHmac("sha256", GITHUB_WEBHOOK_SECRET).update(rawBody).digest("hex");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  // Length-check first: timingSafeEqual throws (500) on a length mismatch.
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    res.status(401).json({ error: "Invalid signature" });
    return;
  }

  const event = req.headers["x-github-event"] as string;
  const payload = JSON.parse(rawBody.toString());

  // Only act on pushes to the default branch
  if (event !== "push" || payload.ref !== `refs/heads/${GITHUB_DEFAULT_BRANCH}`) {
    res.json({ ok: true, action: "ignored", reason: `event=${event}, ref=${payload.ref}` });
    return;
  }

  // Don't clobber an in-progress staging session's working-tree edits.
  // A hard reset while someone is mid-session would revert their preview; the
  // next idle push will sync the clone forward.
  if (activeSession) {
    console.log(`[webhook] Skipped — active staging session ${activeSession.id}`);
    res.json({ ok: true, action: "skipped", reason: "active staging session" });
    return;
  }

  console.log(`[webhook] Push to ${GITHUB_DEFAULT_BRANCH} detected — syncing...`);

  try {
    const output = syncRepoToOrigin();
    console.log(`[webhook] Sync complete: ${output.trim()}`);
    res.json({ ok: true, action: "synced", output: output.trim() });
  } catch (err) {
    console.error(`[webhook] Sync failed:`, (err as Error).message);
    res.status(500).json({ error: (err as Error).message });
  }
});

// JSON body parser for all other routes
app.use(express.json({ limit: "10mb" }));

// Health check (no auth)
app.get("/health", (_req, res) => {
  res.json({ ok: true, repoPath: REPO_PATH, astroPort: ASTRO_PORT });
});

// All other routes require auth
app.use(authMiddleware);

// -------------------------------------------------------------------------
// File operations
// -------------------------------------------------------------------------

/** Read a file */
app.get("/files/read", async (req, res) => {
  try {
    const filePath = req.query.path as string;
    if (!filePath) {
      res.status(400).json({ error: "path query parameter required" });
      return;
    }
    const abs = safePath(filePath);
    const content = await readFile(abs, "utf-8");
    res.json({ path: filePath, content });
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      res.status(404).json({ error: `File not found: ${req.query.path}` });
      return;
    }
    res.status(500).json({ error: (err as Error).message });
  }
});

/** Read a binary file (image) as base64 so the agent can view it */
app.get("/files/read-binary", async (req, res) => {
  try {
    const filePath = req.query.path as string;
    if (!filePath) {
      res.status(400).json({ error: "path query parameter required" });
      return;
    }
    const abs = safePath(filePath);
    const buf = await readFile(abs);
    res.json({
      path: filePath,
      mediaType: mediaTypeForPath(filePath),
      data: buf.toString("base64"),
      bytes: buf.length,
    });
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      res.status(404).json({ error: `File not found: ${req.query.path}` });
      return;
    }
    res.status(500).json({ error: (err as Error).message });
  }
});

/** List a directory */
app.get("/files/list", async (req, res) => {
  try {
    const dirPath = req.query.path as string;
    if (!dirPath) {
      res.status(400).json({ error: "path query parameter required" });
      return;
    }
    const abs = safePath(dirPath);
    const entries = await readdir(abs, { withFileTypes: true });
    res.json({
      path: dirPath,
      entries: entries
        .filter((e) => !e.name.startsWith("."))
        .map((e) => ({
          name: e.name,
          path: join(dirPath, e.name).replace(/\\/g, "/"),
          type: e.isDirectory() ? "directory" : "file",
        })),
    });
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      res.status(404).json({ error: `Directory not found: ${req.query.path}` });
      return;
    }
    res.status(500).json({ error: (err as Error).message });
  }
});

/** Write files (tracked in staging session) */
app.post("/files/write", async (req, res) => {
  try {
    let operations = req.body.operations;
    if (!Array.isArray(operations)) operations = [operations];

    // Ensure session exists
    if (!activeSession || activeSession.changes.length === 0) {
      activeSession = {
        id: `staging-${Date.now()}`,
        changes: [],
        createdAt: Date.now(),
      };
    }

    for (const op of operations) {
      if (!op.path || !op.action) {
        res.status(400).json({ error: "Each operation needs 'action' and 'path'" });
        return;
      }

      const abs = safePath(op.path);

      if (op.action === "create" || op.action === "modify") {
        if (!op.content) {
          res.status(400).json({ error: `${op.action} requires 'content' for ${op.path}` });
          return;
        }

        // Save original for revert
        let original: string | undefined;
        try {
          original = await readFile(abs, "utf-8");
        } catch {
          // File doesn't exist
        }

        await mkdir(dirname(abs), { recursive: true });
        await writeFile(abs, op.content, "utf-8");

        activeSession.changes.push({
          action: original ? "modify" : "create",
          path: op.path,
          originalContent: original,
          newContent: op.content,
          timestamp: Date.now(),
        });
      } else if (op.action === "create_binary") {
        // Write a binary file (image) from base64. Bytes are decoded and
        // written verbatim - no utf-8 round-trip that would corrupt them.
        if (!op.content_base64) {
          res.status(400).json({ error: `create_binary requires 'content_base64' for ${op.path}` });
          return;
        }

        // Save original (base64) for revert if the file already exists.
        let original: string | undefined;
        try {
          original = (await readFile(abs)).toString("base64");
        } catch {
          // File doesn't exist
        }

        await mkdir(dirname(abs), { recursive: true });
        await writeFile(abs, Buffer.from(op.content_base64, "base64"));

        activeSession.changes.push({
          action: original ? "modify" : "create",
          path: op.path,
          originalContent: original,
          newContent: op.content_base64,
          encoding: "base64",
          timestamp: Date.now(),
        });
      } else if (op.action === "search_replace") {
        // Targeted find-and-replace within an existing file
        if (!op.search || op.replace === undefined) {
          res.status(400).json({ error: `search_replace requires 'search' and 'replace' for ${op.path}` });
          return;
        }

        let original: string;
        try {
          original = await readFile(abs, "utf-8");
        } catch {
          res.status(404).json({ error: `File not found for search_replace: ${op.path}` });
          return;
        }

        if (!original.includes(op.search)) {
          res.status(400).json({
            error: `Search text not found in ${op.path}. Make sure the search string matches exactly, including whitespace.`,
          });
          return;
        }

        // Use replaceAll when replace_all flag is set, otherwise replace first occurrence
        const newContent = op.replace_all
          ? original.replaceAll(op.search, op.replace)
          : original.replace(op.search, op.replace);
        await writeFile(abs, newContent, "utf-8");

        activeSession.changes.push({
          action: "modify",
          path: op.path,
          originalContent: original,
          newContent,
          timestamp: Date.now(),
        });
      } else if (op.action === "delete") {
        let original: string | undefined;
        try {
          original = await readFile(abs, "utf-8");
        } catch {
          continue; // File doesn't exist
        }
        await unlink(abs);
        activeSession.changes.push({
          action: "delete",
          path: op.path,
          originalContent: original,
          timestamp: Date.now(),
        });
      }
    }

    // Build summary
    const summary = getChangeSummary();
    res.json({
      filesChanged: operations.length,
      ...summary,
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// -------------------------------------------------------------------------
// Staging session
// -------------------------------------------------------------------------

function getChangeSummary() {
  if (!activeSession) return { totalChanges: 0, files: [] };
  const latest = new Map<string, FileChange>();
  for (const c of activeSession.changes) latest.set(c.path, c);
  return {
    totalChanges: latest.size,
    files: Array.from(latest.values()).map((c) => ({
      path: c.path,
      action: c.action,
      timestamp: c.timestamp,
    })),
  };
}

/** Get current staging session */
app.get("/session", (_req, res) => {
  res.json({
    active: activeSession !== null && activeSession.changes.length > 0,
    sessionId: activeSession?.id || null,
    createdAt: activeSession?.createdAt || null,
    ...getChangeSummary(),
  });
});

/** Approve: create PR for team review (no auto-merge) */
app.post("/session/approve", async (req, res) => {
  if (!activeSession || activeSession.changes.length === 0) {
    res.status(400).json({ error: "No staged changes to approve" });
    return;
  }

  if (!GITHUB_TOKEN) {
    res.status(500).json({ error: "GITHUB_TOKEN not configured" });
    return;
  }

  const title = req.body.title || "Staged changes from Galaxia";
  const description = req.body.description || "";

  try {
    // Deduplicate: latest change per path
    const latest = new Map<string, FileChange>();
    for (const c of activeSession.changes) latest.set(c.path, c);

    // Build operations for GitHub
    const ghOps: Array<{ action: string; path: string; content?: string; encoding?: "utf-8" | "base64" }> = [];
    for (const [, change] of latest) {
      if (change.action === "delete") {
        ghOps.push({ action: "delete", path: change.path });
      } else {
        const abs = safePath(change.path);
        // Binary files (images) must be committed as base64 or the blob is
        // corrupted; text files stay utf-8.
        const binary = change.encoding === "base64" || isBinaryPath(change.path);
        const content = binary
          ? (await readFile(abs)).toString("base64")
          : await readFile(abs, "utf-8");
        ghOps.push({
          action: change.action,
          path: change.path,
          content,
          encoding: binary ? "base64" : "utf-8",
        });
      }
    }

    // Create branch, commit, PR via GitHub API
    const result = await createGitHubPR(title, description, ghOps);

    // Revert local files so the droplet stays in sync with main. A skipped
    // delete never existed on the branch, so restoring it would leave the
    // preview holding an untracked file the PR knows nothing about.
    const skipped = new Set(result.skipped);
    for (const change of [...activeSession.changes].reverse()) {
      if (skipped.has(change.path)) continue;
      const abs = safePath(change.path);
      try {
        if (change.action === "create") {
          await unlink(abs);
        } else if (change.action === "modify" && change.originalContent !== undefined) {
          await writeFile(abs, restoreBuffer(change));
        } else if (change.action === "delete" && change.originalContent !== undefined) {
          await mkdir(dirname(abs), { recursive: true });
          await writeFile(abs, restoreBuffer(change));
        }
      } catch {
        // Best effort
      }
    }

    // Clear session
    activeSession = null;

    const skippedNote = result.skipped.length
      ? ` (${result.skipped.length} file${result.skipped.length === 1 ? "" : "s"} skipped — nothing to delete)`
      : "";
    res.json({
      success: true,
      pr_number: result.pr_number,
      pr_url: result.pr_url,
      branch: result.branch,
      skipped: result.skipped,
      message: `PR #${result.pr_number} created for team review${skippedNote}`,
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

/** Reject: revert all changes */
app.post("/session/reject", async (_req, res) => {
  if (!activeSession || activeSession.changes.length === 0) {
    res.json({ success: true, reverted: 0 });
    return;
  }

  let reverted = 0;
  for (const change of [...activeSession.changes].reverse()) {
    const abs = safePath(change.path);
    try {
      if (change.action === "create") {
        await unlink(abs);
        reverted++;
      } else if (change.action === "modify" && change.originalContent !== undefined) {
        await writeFile(abs, restoreBuffer(change));
        reverted++;
      } else if (change.action === "delete" && change.originalContent !== undefined) {
        await mkdir(dirname(abs), { recursive: true });
        await writeFile(abs, restoreBuffer(change));
        reverted++;
      }
    } catch {
      // Best effort
    }
  }

  activeSession = null;
  res.json({ success: true, reverted, message: `Reverted ${reverted} file(s)` });
});

/** Clear session without reverting */
app.post("/session/clear", (_req, res) => {
  activeSession = null;
  res.json({ success: true });
});

// -------------------------------------------------------------------------
// Dev server management
// -------------------------------------------------------------------------

app.get("/dev-server", async (_req, res) => {
  let healthy = false;
  if (devStatus === "running") {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3000);
      const r = await fetch(`http://127.0.0.1:${ASTRO_PORT}/`, { signal: controller.signal });
      clearTimeout(timeout);
      healthy = r.ok || r.status === 304;
    } catch {
      healthy = false;
    }
  }

  res.json({
    status: devStatus,
    port: ASTRO_PORT,
    healthy,
    error: devError,
    recentLogs: devLogs.slice(-20),
  });
});

app.post("/dev-server/start", (_req, res) => {
  if (devStatus === "running" || devStatus === "starting") {
    res.json({ status: devStatus, port: ASTRO_PORT });
    return;
  }

  devStatus = "starting";
  devError = null;
  devLogs.length = 0;

  const siteDir = join(REPO_PATH, "site");
  const proc = spawn("npx", ["astro", "dev", "--port", String(ASTRO_PORT), "--host", "0.0.0.0"], {
    cwd: siteDir,
    env: { ...process.env, FORCE_COLOR: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });

  devProcess = proc;

  proc.stdout?.on("data", (data: Buffer) => {
    const text = data.toString();
    addLog(text);
    if (text.includes(`localhost:${ASTRO_PORT}`)) {
      devStatus = "running";
    }
  });

  proc.stderr?.on("data", (data: Buffer) => {
    addLog(data.toString());
  });

  proc.on("error", (err) => {
    devStatus = "error";
    devError = err.message;
    devProcess = null;
  });

  proc.on("exit", (code) => {
    if (devStatus !== "stopped") {
      devStatus = "error";
      devError = `Process exited with code ${code}`;
    }
    devProcess = null;
  });

  res.json({ status: "starting", port: ASTRO_PORT });
});

app.post("/dev-server/stop", (_req, res) => {
  if (devProcess) {
    devStatus = "stopped";
    devProcess.kill("SIGTERM");
    devProcess = null;
  }
  res.json({ status: "stopped" });
});

// -------------------------------------------------------------------------
// GitHub API helpers (minimal - just what we need for approve flow)
// -------------------------------------------------------------------------

const ghHeaders = {
  Authorization: `Bearer ${GITHUB_TOKEN}`,
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
};

/**
 * GitHub errors arrive as a JSON blob. This message is shown to a person in the
 * Galaxia's change queue, so pull out the sentence and drop the envelope.
 */
function describeGitHubError(body: string): string {
  let parsed: { message?: string; errors?: Array<{ message?: string; field?: string; code?: string }> };
  try {
    parsed = JSON.parse(body);
  } catch {
    return body.slice(0, 300);
  }
  const parts = parsed.message ? [parsed.message] : [];
  for (const e of parsed.errors || []) {
    parts.push(e.message || [e.field, e.code].filter(Boolean).join(" "));
  }
  return parts.filter(Boolean).join(" — ") || body.slice(0, 300);
}

async function ghFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`https://api.github.com${path}`, {
    ...init,
    headers: { ...ghHeaders, ...init?.headers },
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GitHub API ${res.status}: ${describeGitHubError(body)}`);
  }
  return res.json() as Promise<T>;
}

/**
 * Is this path on the base branch? A staged delete can point at a file that
 * only ever existed inside the session - created and then removed by the AI,
 * or left behind by an earlier session. Passing that path to the tree API as a
 * deletion fails the whole request with `GitRPC::BadObjectState`, taking every
 * other change in the PR down with it.
 */
async function existsOnBranch(repo: string, branch: string, path: string): Promise<boolean> {
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  const res = await fetch(
    `https://api.github.com/repos/${repo}/contents/${encoded}?ref=${encodeURIComponent(branch)}`,
    { headers: ghHeaders }
  );
  return res.ok;
}

function slugify(str: string): string {
  return str
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 50);
}

async function createGitHubPR(
  title: string,
  description: string,
  operations: Array<{ action: string; path: string; content?: string; encoding?: "utf-8" | "base64" }>
): Promise<{ pr_number: number; pr_url: string; branch: string; skipped: string[] }> {
  const repo = `${GITHUB_OWNER}/${GITHUB_REPO}`;
  const branch = GITHUB_DEFAULT_BRANCH.trim();

  // 1. Get default branch SHA and its tree
  const ref = await ghFetch<{ object: { sha: string } }>(
    `/repos/${repo}/git/ref/heads/${branch}`
  );
  const baseSha = ref.object.sha;
  const baseCommit = await ghFetch<{ tree: { sha: string } }>(
    `/repos/${repo}/git/commits/${baseSha}`
  );

  // 2. Create blobs + tree
  const treeItems: Array<{ path: string; mode: string; type: string; sha?: string | null; content?: string }> = [];
  const included: typeof operations = [];
  const skipped: string[] = [];

  for (const op of operations) {
    if (op.action === "delete") {
      if (!(await existsOnBranch(repo, branch, op.path))) {
        skipped.push(op.path);
        continue;
      }
      treeItems.push({
        path: op.path,
        mode: "100644",
        type: "blob",
        sha: null,
      });
      included.push(op);
    } else if (op.content) {
      const blob = await ghFetch<{ sha: string }>(`/repos/${repo}/git/blobs`, {
        method: "POST",
        body: JSON.stringify({ content: op.content, encoding: op.encoding || "utf-8" }),
      });
      treeItems.push({
        path: op.path,
        mode: "100644",
        type: "blob",
        sha: blob.sha,
      });
      included.push(op);
    }
  }

  if (treeItems.length === 0) {
    throw new Error(
      `Nothing to open a PR with — every staged change was a delete of a file that isn't on ${branch}.`
    );
  }

  const tree = await ghFetch<{ sha: string }>(`/repos/${repo}/git/trees`, {
    method: "POST",
    body: JSON.stringify({ base_tree: baseCommit.tree.sha, tree: treeItems }),
  });

  // An identical tree means an empty commit, which GitHub then refuses to open
  // a PR for ("No commits between..."). Say so plainly instead.
  if (tree.sha === baseCommit.tree.sha) {
    throw new Error(
      `No difference from ${branch} — the staged files already match what's on the branch.`
    );
  }

  // 3. Create commit
  const commit = await ghFetch<{ sha: string }>(`/repos/${repo}/git/commits`, {
    method: "POST",
    body: JSON.stringify({
      message: title,
      tree: tree.sha,
      parents: [baseSha],
    }),
  });

  // 4. Point a new branch straight at the commit. Nothing is pushed until the
  //    commit exists, so a failure above leaves no orphan branch behind.
  const branchName = `staging/${slugify(title) || "changes"}-${Date.now()}`;
  await ghFetch(`/repos/${repo}/git/refs`, {
    method: "POST",
    body: JSON.stringify({ ref: `refs/heads/${branchName}`, sha: commit.sha }),
  });

  // 5. Open PR
  const fileList = included.map((op) => `- **${op.action}** \`${op.path}\``).join("\n");
  const skippedList = skipped.length
    ? `\n\n### Skipped\nNot on \`${branch}\`, so there was nothing to delete:\n${skipped
        .map((p) => `- \`${p}\``)
        .join("\n")}`
    : "";
  const prBody = `## Staged Changes\n\n${description}\n\n### Files\n${fileList}${skippedList}\n\n---\n*Approved via Galaxia*`;

  const pr = await ghFetch<{ number: number; html_url: string }>(
    `/repos/${repo}/pulls`,
    {
      method: "POST",
      body: JSON.stringify({
        title,
        head: branchName,
        base: branch,
        body: prBody,
      }),
    }
  );

  return { pr_number: pr.number, pr_url: pr.html_url, branch: branchName, skipped };
}

async function mergeGitHubPR(prNumber: number): Promise<void> {
  const repo = `${GITHUB_OWNER}/${GITHUB_REPO}`;
  await ghFetch(`/repos/${repo}/pulls/${prNumber}/merge`, {
    method: "PUT",
    body: JSON.stringify({ merge_method: "squash" }),
  });
}

// -------------------------------------------------------------------------
// Git pull (keep repo in sync)
// -------------------------------------------------------------------------

app.post("/git/pull", (_req, res) => {
  // Refuse to reset the working tree out from under an active staging session.
  if (activeSession) {
    res.status(409).json({
      error: `Active staging session ${activeSession.id} — refusing to reset working tree. Approve or reject it first.`,
    });
    return;
  }
  try {
    const output = syncRepoToOrigin();
    res.json({ success: true, output });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// -------------------------------------------------------------------------
// Start server
// -------------------------------------------------------------------------

app.listen(API_PORT, () => {
  console.log(`🚀 Preview Server running on port ${API_PORT}`);
  console.log(`   Repo path: ${REPO_PATH}`);
  console.log(`   Astro port: ${ASTRO_PORT}`);
  console.log(`   Auth: ${PREVIEW_SECRET === "dev-secret" ? "⚠️  Using default secret!" : "✓ Custom secret"}`);
});
