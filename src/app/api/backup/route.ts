/**
 * Nightly backup of the whole Turso database to Google Drive.
 *
 * GET  /api/backup              - run a backup (Vercel Cron, or an admin)
 * GET  /api/backup?download=1   - download the dump straight to the browser (admin)
 * GET  /api/backup?list=1       - list what's currently stored (admin)
 * POST /api/backup              - run a backup now (admin, "Back up now" button)
 *
 * Auth mirrors the Discord cron route: Vercel Cron's `Authorization: Bearer
 * <CRON_SECRET>`, or `x-cron-secret: <BACKUP_CRON_SECRET>`, or a signed-in Galaxia
 * admin. A backup is a full copy of every contact, invoice and note in the
 * database, so the human path is admin-only rather than any signed-in user.
 *
 * `?download=1` exists so there is always a way to get the data out that
 * doesn't depend on Drive, the service account, or this route's own upload
 * path working.
 */

import { NextRequest, NextResponse } from "next/server";
import { gzipSync } from "zlib";
import { timingSafeEqual } from "crypto";
import { requireAdmin } from "@/lib/require-view";
import {
  dumpDatabase,
  backupFileName,
  backupDate,
  selectExpired,
  DEFAULT_RETENTION,
} from "@/lib/backup";
import { listFolderFiles, uploadDriveFile, trashDriveFile } from "@/lib/google-drive";
import { env } from "@/lib/env";

export const runtime = "nodejs";
// Dumping every table and uploading it takes longer than the default ceiling.
export const maxDuration = 300;

const VERCEL_CRON_SECRET = process.env.CRON_SECRET || ""; // Vercel auto-injects this
const BACKUP_CRON_SECRET = process.env.BACKUP_CRON_SECRET || "";

// Constant-time string compare so a secret can't be recovered byte-by-byte from
// response timing.
function safeEq(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

async function authorize(req: NextRequest): Promise<{ who: string } | NextResponse> {
  const authz = req.headers.get("authorization");
  if (VERCEL_CRON_SECRET && safeEq(authz ?? "", `Bearer ${VERCEL_CRON_SECRET}`)) return { who: "cron" };
  const secret = req.headers.get("x-cron-secret");
  if (BACKUP_CRON_SECRET && safeEq(secret ?? "", BACKUP_CRON_SECRET)) return { who: "cron" };

  const gate = await requireAdmin();
  if (gate instanceof NextResponse) return gate;
  return { who: gate.session.user.email };
}

interface RunSummary {
  ok: boolean;
  by: string;
  file: string;
  tableCount: number;
  rowCount: number;
  bytes: number;
  uploaded: boolean;
  /** Moved to the Drive trash, not permanently deleted. */
  pruned: { name: string; reason: string }[];
  pruneError?: string;
  warning?: string;
}

/** Dump, compress, upload, then prune whatever aged out. */
async function runBackup(who: string): Promise<NextResponse> {
  const folderId = env.GOOGLE_DRIVE_BACKUP_FOLDER_ID;
  const startedAt = new Date();

  const dump = await dumpDatabase();
  const body = gzipSync(Buffer.from(JSON.stringify(dump)), { level: 9 });
  const name = backupFileName(startedAt);

  const summary: RunSummary = {
    ok: true,
    by: who,
    file: name,
    tableCount: dump.tableCount,
    rowCount: dump.rowCount,
    bytes: body.length,
    uploaded: false,
    pruned: [],
  };

  // A dump that can't be stored is a failed backup, not a warning - the whole
  // point is the second copy. Report it as an error the cron will surface.
  if (!folderId) {
    return NextResponse.json(
      {
        ...summary,
        ok: false,
        error:
          "GOOGLE_DRIVE_BACKUP_FOLDER_ID is not set — the dump ran but has nowhere to go. " +
          "Create a folder in a Shared Drive, share it with the service account as Content manager, " +
          "and set the folder id.",
      },
      { status: 503 }
    );
  }

  await uploadDriveFile({
    folderId,
    name,
    mimeType: "application/gzip",
    body,
  });
  summary.uploaded = true;

  // Retention runs after a successful upload, never before - a failed upload
  // must not also cost us the old copies. Pruning failures are reported but
  // don't fail the run: the backup itself is already safely stored, and a
  // folder that grows too big is a much smaller problem than a red cron
  // masking a successful backup.
  const stored = await listFolderFiles(folderId);
  const expired = selectExpired(stored, startedAt, DEFAULT_RETENTION);
  for (const f of expired) {
    try {
      await trashDriveFile(f.id);
      summary.pruned.push({ name: f.name, reason: f.reason });
    } catch (e) {
      summary.pruneError = e instanceof Error ? e.message : "Failed to prune old backups";
      break;
    }
  }

  if (dump.rowCount === 0) {
    summary.warning = "The dump contains no rows — check TURSO_DATABASE_URL is set in this environment.";
  }

  return NextResponse.json(summary);
}

/** What's stored right now, newest first, with what retention would drop. */
async function listBackups(): Promise<NextResponse> {
  const folderId = env.GOOGLE_DRIVE_BACKUP_FOLDER_ID;
  if (!folderId) {
    return NextResponse.json({ error: "GOOGLE_DRIVE_BACKUP_FOLDER_ID is not set" }, { status: 503 });
  }
  const stored = await listFolderFiles(folderId);
  const now = new Date();
  const expiring = new Set(selectExpired(stored, now).map((f) => f.id));
  const backups = stored
    .map((f) => ({ ...f, at: backupDate(f.name) }))
    .filter((f) => f.at !== null)
    .sort((a, b) => b.at!.getTime() - a.at!.getTime())
    .map((f) => ({
      name: f.name,
      size: f.size,
      at: f.at!.toISOString(),
      ageDays: Math.floor((now.getTime() - f.at!.getTime()) / 86_400_000),
      expiringNextRun: expiring.has(f.id),
    }));

  return NextResponse.json({
    count: backups.length,
    latest: backups[0]?.at ?? null,
    retention: DEFAULT_RETENTION,
    backups,
  });
}

/** The dump as a plain .json download - the Drive-independent escape hatch. */
async function downloadBackup(): Promise<NextResponse> {
  const dump = await dumpDatabase();
  const name = backupFileName(new Date()).replace(/\.gz$/, "");
  return new NextResponse(JSON.stringify(dump, null, 2), {
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });
}

function fail(e: unknown): NextResponse {
  return NextResponse.json(
    { ok: false, error: e instanceof Error ? e.message : "Backup failed" },
    { status: 500 }
  );
}

export async function GET(req: NextRequest) {
  const who = await authorize(req);
  if (who instanceof NextResponse) return who;

  const params = new URL(req.url).searchParams;
  // download/list return the entire dataset, so they need an admin session - a
  // leaked cron secret may trigger a backup RUN, but must never exfiltrate data.
  if ((params.get("download") || params.get("list")) && who.who === "cron") {
    return NextResponse.json({ error: "Admin session required" }, { status: 403 });
  }
  try {
    if (params.get("download")) return await downloadBackup();
    if (params.get("list")) return await listBackups();
    return await runBackup(who.who);
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: NextRequest) {
  const who = await authorize(req);
  if (who instanceof NextResponse) return who;
  try {
    return await runBackup(who.who);
  } catch (e) {
    return fail(e);
  }
}
