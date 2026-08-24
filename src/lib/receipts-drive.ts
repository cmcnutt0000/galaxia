/**
 * Google Drive receipt source for the reconciliation tool.
 *
 * Two-stage, cache-friendly design so re-scans are cheap:
 *   1. extractReceiptFields - vision read of a file → {vendor, amount, date}.
 *      This is the expensive step, so the result is cached in `drive_receipts`
 *      keyed by Drive file id + modifiedTime. Unchanged files are never re-read.
 *   2. matchFieldsToRows - cheap text-only match of the cached fields against
 *      the selected year's budget rows. Re-run every scan (rows change as
 *      receipts get linked), but uses Haiku, not vision.
 *
 * Once a Drive receipt is linked to a budget row, its cache row flips to
 * status='linked' and it drops out of future scans.
 *
 * Server-only.
 */

import { env } from "@/lib/env";
import { getDb } from "@/lib/db";
import { ensureInit } from "@/lib/pm-store";
import { MODEL_USAGE } from "@/lib/model-config";
import { parseDate, type ExpenseRow, type MatchSuggestion } from "@/lib/receipts";
import { fitImageForVision } from "@/lib/image";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface DriveExtract {
  vendor: string;
  amount: number; // positive receipt total
  receiptDate: string; // YYYY-MM-DD or ""
}

export interface DriveReceiptRecord extends DriveExtract {
  fileId: string;
  fileName: string;
  mimeType: string;
  folderPath: string;
  modifiedTime: string;
  scanNote: string;
  status: string; // unlinked | linked
  matchedSheet: string | null;
  matchedRow: number | null;
}

export interface DriveMatchResult {
  bestMatch: MatchSuggestion | null;
  alternates: { sheet: string; row: number; reason: string }[];
  alreadyLinked: boolean;
  vendorMatch: boolean;
  notes: string;
}

interface ClaudeContentBlock {
  type: string;
  text?: string;
  source?: { type: "base64"; media_type: string; data: string };
  input?: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Stage 1 - vision extraction (cached)
// ---------------------------------------------------------------------------

const EXTRACT_TOOL = {
  name: "report_receipt",
  description: "Report the vendor, total amount, and date read off a receipt or invoice.",
  input_schema: {
    type: "object" as const,
    properties: {
      vendor: { type: "string", description: "Merchant/vendor name, e.g. Meijer. Empty if unreadable." },
      amount: { type: "number", description: "Receipt/invoice grand total as a positive number. 0 if unreadable." },
      receipt_date: { type: "string", description: "Date as YYYY-MM-DD, or empty if unreadable." },
    },
    required: ["vendor", "amount", "receipt_date"],
  },
};

/**
 * Read one receipt file (image or PDF) and extract its vendor/total/date.
 * No budget context - this is the cacheable, file-only step.
 */
export async function extractReceiptFields(buf: Buffer, mediaType: string): Promise<DriveExtract> {
  const apiKey = env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set");

  // Downscale oversized images so they fit the vision input (one time per file -
  // the result is cached, so an unchanged file is never re-read or re-downscaled).
  const fitted = await fitImageForVision(buf, mediaType);
  const isPdf = fitted.mediaType === "application/pdf";
  const data = fitted.buf.toString("base64");
  mediaType = fitted.mediaType;
  const fileBlock: ClaudeContentBlock = isPdf
    ? { type: "document", source: { type: "base64", media_type: "application/pdf", data } }
    : { type: "image", source: { type: "base64", media_type: mediaType, data } };

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: MODEL_USAGE.receipt_extract.model,
      max_tokens: MODEL_USAGE.receipt_extract.maxTokens,
      tools: [EXTRACT_TOOL],
      tool_choice: { type: "tool", name: "report_receipt" },
      messages: [
        {
          role: "user",
          content: [
            fileBlock,
            {
              type: "text",
              text:
                "Read this receipt or invoice and report the vendor, the grand total " +
                "(the final amount charged, including tax), and the date.",
            },
          ],
        },
      ],
    }),
  });

  if (!res.ok) {
    throw new Error(`Receipt extract error: ${res.status} ${(await res.text()).slice(0, 200)}`);
  }
  const json = (await res.json()) as { content: ClaudeContentBlock[] };
  const inp = (json.content.find((b) => b.type === "tool_use")?.input || {}) as Record<string, unknown>;
  return {
    vendor: String(inp.vendor || ""),
    amount: Math.abs(Number(inp.amount || 0)),
    receiptDate: parseDate(inp.receipt_date || ""), // normalize 5/8/26 → 2026-05-08
  };
}

// ---------------------------------------------------------------------------
// Stage 2 - text match against budget rows (cheap, per-scan)
// ---------------------------------------------------------------------------

const DRIVE_MATCH_TOOL = {
  name: "report_match",
  description: "Report the budget row that best matches the receipt fields.",
  input_schema: {
    type: "object" as const,
    properties: {
      best_match: {
        type: ["object", "null"],
        properties: {
          sheet: { type: "string" },
          row: { type: "number" },
          confidence: { type: "string", enum: ["high", "medium", "low"] },
          reason: { type: "string", description: "ONE short phrase, max ~10 words" },
        },
      },
      alternates: {
        type: "array",
        items: {
          type: "object",
          properties: { sheet: { type: "string" }, row: { type: "number" }, reason: { type: "string" } },
        },
      },
      already_linked: { type: "boolean", description: "True if the best-match row already has a receipt (hasReceipt=yes)" },
      vendor_match: { type: "boolean", description: "true ONLY if the receipt vendor clearly matches the row description; false if matched mainly on amount" },
      notes: { type: "string" },
    },
    required: ["best_match", "already_linked", "vendor_match"],
  },
};

function buildCandidateText(candidates: ExpenseRow[]): string {
  return candidates
    .map(
      (c) =>
        `sheet=${c.sheet} row=${c.row} date=${c.date} amount=${c.amount.toFixed(2)} ` +
        `desc="${c.description}" hasReceipt=${c.hasReceipt ? "yes" : "no"}`
    )
    .join("\n");
}

/**
 * Match already-extracted receipt fields to a budget row. Text only (no image),
 * so it's cheap enough to re-run on every scan as rows fill in.
 */
export async function matchFieldsToRows(
  fields: DriveExtract,
  candidates: ExpenseRow[]
): Promise<DriveMatchResult> {
  const apiKey = env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set");

  const system = [
    {
      type: "text",
      text:
        "You reconcile a receipt against a nonprofit's bank-fed budget rows. The " +
        "receipt's vendor, total, and date are already extracted. Find the single " +
        "budget row that best matches. Rules:\n" +
        "1. The amount must match the receipt total (compare to the ABSOLUTE value " +
        "of the row amount, which is negative for debits). A cent-level match is strong.\n" +
        "2. When rows share an amount, use the DATE — the bank-post date is usually " +
        "0-5 days after the receipt date. Pick the closest plausible row.\n" +
        "3. Cross-check the row description against the vendor. Set vendor_match=true " +
        "ONLY when they clearly agree; false when you matched mainly on the amount.\n" +
        "4. If the best row already has a receipt (hasReceipt=yes), still report it " +
        "but set already_linked=true.\n" +
        "5. If nothing matches confidently, set best_match to null. List up to 3 alternates.\n" +
        "Keep every reason/notes to ONE short phrase (max ~10 words). Always call report_match.",
    },
    {
      type: "text",
      text: "Candidate budget rows:\n" + buildCandidateText(candidates),
      cache_control: { type: "ephemeral" },
    },
  ];

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: MODEL_USAGE.receipt_drive_match.model,
      max_tokens: MODEL_USAGE.receipt_drive_match.maxTokens,
      system,
      tools: [DRIVE_MATCH_TOOL],
      tool_choice: { type: "tool", name: "report_match" },
      messages: [
        {
          role: "user",
          content:
            `Receipt fields:\n  vendor: ${fields.vendor || "(unknown)"}\n` +
            `  amount: $${fields.amount.toFixed(2)}\n` +
            `  date: ${fields.receiptDate || "(unknown)"}\n\n` +
            `Match it to the single best budget row, or null if none fit.`,
        },
      ],
    }),
  });

  if (!res.ok) {
    throw new Error(`Drive match error: ${res.status} ${(await res.text()).slice(0, 200)}`);
  }
  const json = (await res.json()) as { content: ClaudeContentBlock[] };
  const inp = (json.content.find((b) => b.type === "tool_use")?.input || {}) as Record<string, unknown>;
  const bm = inp.best_match as Record<string, unknown> | null;

  // Cross-check already_linked against candidate data we control.
  let alreadyLinked = Boolean(inp.already_linked);
  if (bm && typeof bm.row === "number") {
    const cand = candidates.find((c) => c.sheet === bm.sheet && c.row === bm.row);
    if (cand?.hasReceipt) alreadyLinked = true;
  }

  return {
    bestMatch: bm
      ? {
          sheet: String(bm.sheet || ""),
          row: Number(bm.row || 0),
          confidence: (["high", "medium", "low"].includes(String(bm.confidence))
            ? bm.confidence
            : "low") as MatchSuggestion["confidence"],
          reason: String(bm.reason || ""),
        }
      : null,
    alternates: Array.isArray(inp.alternates)
      ? (inp.alternates as Record<string, unknown>[]).slice(0, 3).map((a) => ({
          sheet: String(a.sheet || ""),
          row: Number(a.row || 0),
          reason: String(a.reason || ""),
        }))
      : [],
    alreadyLinked,
    vendorMatch: inp.vendor_match !== false,
    notes: String(inp.notes || ""),
  };
}

// ---------------------------------------------------------------------------
// Cache store (Turso `drive_receipts`)
// ---------------------------------------------------------------------------

function rowToDriveReceipt(r: Record<string, unknown>): DriveReceiptRecord {
  return {
    fileId: String(r.file_id),
    fileName: String(r.file_name || ""),
    mimeType: String(r.mime_type || ""),
    folderPath: String(r.folder_path || ""),
    modifiedTime: r.modified_time ? String(r.modified_time) : "",
    vendor: String(r.vendor || ""),
    amount: Number(r.amount || 0),
    receiptDate: r.receipt_date ? String(r.receipt_date) : "",
    scanNote: String(r.scan_note || ""),
    status: String(r.status || "unlinked"),
    matchedSheet: r.matched_sheet ? String(r.matched_sheet) : null,
    matchedRow: r.matched_row != null ? Number(r.matched_row) : null,
  };
}

/** All cached rows, keyed by file id (for a scan to consult in one read). */
export async function getDriveReceiptMap(): Promise<Map<string, DriveReceiptRecord>> {
  await ensureInit();
  const { rows } = await getDb().execute("SELECT * FROM drive_receipts");
  const map = new Map<string, DriveReceiptRecord>();
  for (const r of rows) {
    const rec = rowToDriveReceipt(r as Record<string, unknown>);
    map.set(rec.fileId, rec);
  }
  return map;
}

/**
 * Upsert a file's extracted fields. Preserves an existing linked status so a
 * re-extract of an already-linked file doesn't resurrect it into the scan list.
 */
export async function upsertDriveExtract(opts: {
  file: { id: string; name: string; mimeType: string; folderPath: string; modifiedTime: string };
  extract: DriveExtract;
  scanNote?: string;
}): Promise<void> {
  await ensureInit();
  const { file, extract } = opts;
  await getDb().execute({
    sql: `INSERT INTO drive_receipts
      (file_id, file_name, mime_type, folder_path, modified_time, vendor, amount, receipt_date, scan_note, extracted_at, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), 'unlinked')
      ON CONFLICT(file_id) DO UPDATE SET
        file_name = excluded.file_name,
        mime_type = excluded.mime_type,
        folder_path = excluded.folder_path,
        modified_time = excluded.modified_time,
        vendor = excluded.vendor,
        amount = excluded.amount,
        receipt_date = excluded.receipt_date,
        scan_note = excluded.scan_note,
        extracted_at = datetime('now'),
        updated_at = datetime('now')`,
    args: [
      file.id, file.name, file.mimeType, file.folderPath, file.modifiedTime,
      extract.vendor, extract.amount, extract.receiptDate || null, opts.scanNote || "",
    ],
  });
}

/**
 * Mark a Drive receipt as linked to a budget row - drops it from future scans.
 * Upserts so it records the link even if the file was approved without a prior
 * scan (e.g. a stale cache).
 */
export async function markDriveReceiptLinked(
  fileId: string,
  sheet: string,
  row: number
): Promise<void> {
  await ensureInit();
  await getDb().execute({
    sql: `INSERT INTO drive_receipts (file_id, status, matched_sheet, matched_row, linked_at)
      VALUES (?, 'linked', ?, ?, datetime('now'))
      ON CONFLICT(file_id) DO UPDATE SET
        status = 'linked', matched_sheet = excluded.matched_sheet,
        matched_row = excluded.matched_row, linked_at = datetime('now'), updated_at = datetime('now')`,
    args: [fileId, sheet, row],
  });
}
