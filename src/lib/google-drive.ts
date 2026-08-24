/**
 * Google Drive API client using the same service-account identity as the Sheets
 * client (separate token - Drive needs its own scope). Lists a receipts folder
 * recursively and downloads file bytes for the receipt scanner, and uploads the
 * nightly database backup.
 *
 * Setup: the receipts folder must be shared with GOOGLE_SERVICE_ACCOUNT_EMAIL
 * (Viewer) and the Drive API must be enabled in the service account's Cloud
 * project. Both failure modes surface actionable errors below.
 *
 * **Reads and writes use different scopes.** Everything the receipt scanner
 * does asks for `drive.readonly`; only the backup upload path asks for the
 * read-write scope, and it asks for its own token. Tokens are cached per
 * scope, so a bug in a read path can't reach a write credential.
 *
 * Server-only - no external dependencies (raw REST, mirroring google-sheets.ts).
 */

import { createSign } from "crypto";
import { env } from "@/lib/env";

const DRIVE_BASE = "https://www.googleapis.com/drive/v3";
const UPLOAD_BASE = "https://www.googleapis.com/upload/drive/v3";
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.readonly";
/**
 * Write scope for backups. `drive.file` would be tighter, but it only grants
 * access to files the app itself created - it cannot see a destination folder
 * a human created and shared, which is exactly how the backup folder is set
 * up. A service account's reach is bounded by what's shared with it either way.
 */
const DRIVE_RW_SCOPE = "https://www.googleapis.com/auth/drive";

/** Thrown when the service account can't see the folder (not shared with it). */
export class DriveAccessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DriveAccessError";
  }
}

// ---------------------------------------------------------------------------
// Service-account JWT auth (own token, drive.readonly scope)
// ---------------------------------------------------------------------------

const cachedTokens = new Map<string, { token: string; expires: number }>();

function base64url(data: string | Buffer): string {
  const b = typeof data === "string" ? Buffer.from(data) : data;
  return b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function getAccessToken(scope: string = DRIVE_SCOPE): Promise<string> {
  const cached = cachedTokens.get(scope);
  if (cached && Date.now() < cached.expires - 60_000) return cached.token;
  if (!env.GOOGLE_SERVICE_ACCOUNT_EMAIL || !env.GOOGLE_SERVICE_ACCOUNT_KEY) {
    throw new Error("Google service account not configured");
  }

  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64url(
    JSON.stringify({
      iss: env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
      scope,
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    })
  );
  const key = env.GOOGLE_SERVICE_ACCOUNT_KEY.replace(/\\n/g, "\n");
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${payload}`);
  const signature = base64url(signer.sign(key));
  const jwt = `${header}.${payload}.${signature}`;

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${jwt}`,
  });
  if (!res.ok) {
    throw new Error(`Google auth failed: ${(await res.text()).slice(0, 300)}`);
  }
  const data = await res.json();
  const entry = { token: data.access_token as string, expires: Date.now() + data.expires_in * 1000 };
  cachedTokens.set(scope, entry);
  return entry.token;
}

async function dFetch(path: string, init: RequestInit = {}, scope = DRIVE_SCOPE): Promise<Response> {
  const token = await getAccessToken(scope);
  const res = await fetch(`${path.startsWith("http") ? "" : DRIVE_BASE}${path}`, {
    ...init,
    headers: { ...init.headers, Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const body = await res.text();
    if (/has not been used in project|accessNotConfigured|SERVICE_DISABLED/i.test(body)) {
      const m = body.match(/"message":\s*"([^"]+)"/);
      throw new Error(`Google Drive API not enabled: ${m ? m[1] : body.slice(0, 200)}`);
    }
    if (/storageQuotaExceeded/i.test(body)) {
      // Service accounts have no Drive storage of their own, so they can't own
      // a file inside someone's My Drive. A Shared Drive owns its own storage,
      // which is why the backup folder needs to live in one.
      throw new DriveAccessError(
        `The service account has no storage quota of its own, so it can't own a file in a My Drive folder. ` +
          `Move the destination folder into a Shared Drive and share that drive with ` +
          `${env.GOOGLE_SERVICE_ACCOUNT_EMAIL} as Content manager.`
      );
    }
    if (res.status === 404 || res.status === 403) {
      const writing = init.method && init.method !== "GET";
      throw new DriveAccessError(
        writing
          ? `The service account (${env.GOOGLE_SERVICE_ACCOUNT_EMAIL}) can't modify this file — ` +
            `it likely has Viewer or Contributor access where the operation needs more. ` +
            `Drive said: ${body.slice(0, 200)}`
          : `Drive folder not accessible to the service account (${env.GOOGLE_SERVICE_ACCOUNT_EMAIL}). ` +
            `Share the folder with that address (Viewer).`
      );
    }
    throw new Error(`Drive API ${res.status}: ${body.slice(0, 200)}`);
  }
  return res;
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  modifiedTime: string;
  folderPath: string; // human-readable path from the scanned root, e.g. "2026/MAY"
}

const FOLDER_MIME = "application/vnd.google-apps.folder";

/** Receipt file types we can read (mirrors the manual-upload allow-list). */
export const SCANNABLE_MIME = new Set([
  "image/png", "image/jpeg", "image/webp", "image/gif", "application/pdf",
]);

// ---------------------------------------------------------------------------
// Listing
// ---------------------------------------------------------------------------

interface RawDriveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
}

/** One page-through of a folder's direct children. */
async function listChildren(folderId: string): Promise<RawDriveFile[]> {
  const out: RawDriveFile[] = [];
  let pageToken = "";
  do {
    const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
    const fields = encodeURIComponent("nextPageToken,files(id,name,mimeType,size,modifiedTime)");
    const pageParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "";
    const res = await dFetch(
      `/files?q=${q}&fields=${fields}&pageSize=1000&orderBy=folder,name` +
        `&supportsAllDrives=true&includeItemsFromAllDrives=true${pageParam}`
    );
    const data = (await res.json()) as { files?: RawDriveFile[]; nextPageToken?: string };
    out.push(...(data.files || []));
    pageToken = data.nextPageToken || "";
  } while (pageToken);
  return out;
}

/**
 * Walk a folder and all nested subfolders, returning every scannable receipt
 * file with its path from the scanned root. Depth-capped to avoid pathological
 * trees; folders are followed breadth-first.
 */
export async function listFolderFilesRecursive(
  rootId: string,
  maxDepth = 6
): Promise<DriveFile[]> {
  const out: DriveFile[] = [];
  const queue: { id: string; path: string; depth: number }[] = [{ id: rootId, path: "", depth: 0 }];
  while (queue.length) {
    const { id, path, depth } = queue.shift()!;
    const children = await listChildren(id);
    for (const c of children) {
      if (c.mimeType === FOLDER_MIME) {
        if (depth < maxDepth) {
          queue.push({ id: c.id, path: path ? `${path}/${c.name}` : c.name, depth: depth + 1 });
        }
        continue;
      }
      if (!SCANNABLE_MIME.has(c.mimeType)) continue;
      out.push({
        id: c.id,
        name: c.name,
        mimeType: c.mimeType,
        size: c.size ? Number(c.size) : 0,
        modifiedTime: c.modifiedTime || "",
        folderPath: path,
      });
    }
  }
  return out;
}

/** Find a direct child subfolder by exact name (case-insensitive). */
export async function findChildFolder(parentId: string, name: string): Promise<string | null> {
  const children = await listChildren(parentId);
  const hit = children.find(
    (c) => c.mimeType === FOLDER_MIME && c.name.trim().toLowerCase() === name.trim().toLowerCase()
  );
  return hit?.id || null;
}

// ---------------------------------------------------------------------------
// Download
// ---------------------------------------------------------------------------

/** Download a file's raw bytes. */
export async function downloadDriveFile(fileId: string): Promise<Buffer> {
  const res = await dFetch(`/files/${fileId}?alt=media&supportsAllDrives=true`);
  return Buffer.from(await res.arrayBuffer());
}

// ---------------------------------------------------------------------------
// Write (backups only - see DRIVE_RW_SCOPE)
// ---------------------------------------------------------------------------

/**
 * Every non-folder file directly inside a folder, without the receipt-scanner's
 * mime filter. Used to enumerate stored backups for retention.
 */
export async function listFolderFiles(folderId: string): Promise<DriveFile[]> {
  const children = await listChildren(folderId);
  return children
    .filter((c) => c.mimeType !== FOLDER_MIME)
    .map((c) => ({
      id: c.id,
      name: c.name,
      mimeType: c.mimeType,
      size: c.size ? Number(c.size) : 0,
      modifiedTime: c.modifiedTime || "",
      folderPath: "",
    }));
}

/**
 * Upload bytes as a new file in `folderId`. Multipart (metadata + content in
 * one request) - backups are single-digit megabytes, well under the 5 MB
 * threshold where a resumable upload would start to earn its complexity.
 */
export async function uploadDriveFile(input: {
  folderId: string;
  name: string;
  mimeType: string;
  body: Buffer;
}): Promise<{ id: string; name: string; size: number }> {
  const boundary = `galaxia-${Math.random().toString(36).slice(2)}`;
  const metadata = JSON.stringify({ name: input.name, parents: [input.folderId] });
  const multipart = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
        `--${boundary}\r\nContent-Type: ${input.mimeType}\r\n\r\n`
    ),
    input.body,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);

  const res = await dFetch(
    `${UPLOAD_BASE}/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,size`,
    {
      method: "POST",
      headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
      body: new Uint8Array(multipart),
    },
    DRIVE_RW_SCOPE
  );
  const d = (await res.json()) as RawDriveFile;
  return { id: d.id, name: d.name, size: d.size ? Number(d.size) : input.body.length };
}

/**
 * Move a file to the Drive trash. Only ever called with ids we uploaded.
 *
 * Trash rather than `DELETE` for two reasons. A Shared Drive **Contributor**
 * can trash but cannot permanently delete - only a Content manager can - so a
 * permanent delete makes retention fail on the perfectly reasonable permission
 * level the folder is likely to be shared at. And an automated pruner that can
 * only ever move backups to a 30-day trash is the version of this you want when
 * the retention rule turns out to be wrong.
 *
 * Trashed files drop out of `listFolderFiles` (it filters `trashed = false`),
 * so they stop counting as stored backups immediately.
 */
export async function trashDriveFile(fileId: string): Promise<void> {
  await dFetch(
    `/files/${fileId}?supportsAllDrives=true`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ trashed: true }),
    },
    DRIVE_RW_SCOPE
  );
}

/** Lightweight metadata for one file (name, mimeType, size). */
export async function getDriveFileMeta(
  fileId: string
): Promise<{ name: string; mimeType: string; size: number; modifiedTime: string }> {
  const fields = encodeURIComponent("id,name,mimeType,size,modifiedTime");
  const res = await dFetch(`/files/${fileId}?fields=${fields}&supportsAllDrives=true`);
  const d = (await res.json()) as RawDriveFile;
  return {
    name: d.name,
    mimeType: d.mimeType,
    size: d.size ? Number(d.size) : 0,
    modifiedTime: d.modifiedTime || "",
  };
}

async function fileParents(fileId: string): Promise<string[]> {
  const res = await dFetch(`/files/${fileId}?fields=parents&supportsAllDrives=true`);
  const d = (await res.json()) as { parents?: string[] };
  return d.parents ?? [];
}

/**
 * Whether `fileId` lives under `ancestorId` anywhere in the folder tree. Used to
 * confine the receipts preview to the receipts folder (files sit in year
 * subfolders), so a receipts-only user can't stream, say, the backup dump by id.
 * Walks parents breadth-first with a depth bound; returns false on any error.
 */
export async function isUnderFolder(
  fileId: string,
  ancestorId: string,
  maxDepth = 6
): Promise<boolean> {
  if (!fileId || !ancestorId) return false;
  try {
    let level = [fileId];
    const seen = new Set<string>();
    for (let depth = 0; depth < maxDepth && level.length; depth++) {
      const next: string[] = [];
      for (const id of level) {
        if (id === ancestorId) return true;
        if (seen.has(id)) continue;
        seen.add(id);
        next.push(...(await fileParents(id)));
      }
      level = next;
    }
  } catch {
    return false;
  }
  return false;
}
