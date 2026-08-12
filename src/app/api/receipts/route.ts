/**
 * Receipt reconciliation API (match-only).
 *
 * GET  /api/receipts?year=2026
 *   → { receipts } — previously approved receipts for that year.
 *
 * POST /api/receipts   (multipart/form-data)
 *   fields: year, files[] (up to 20), optional hint (single-file re-match)
 *   → { results } — per file: a match candidate. NOTHING is uploaded or stored
 *      here; the file stays in the browser and is sent again on approval.
 */

import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { requireView } from "@/lib/require-view";
import {
  getExpenseRows,
  matchReceiptWithClaude,
  sha256,
  findReceiptByHash,
  listReceipts,
} from "@/lib/receipts";
import { fitImageForVision } from "@/lib/image";

export const maxDuration = 300;

const MAX_FILES = 20;
const ALLOWED = new Set([
  "image/png", "image/jpeg", "image/webp", "image/gif", "application/pdf",
]);

export async function GET(req: NextRequest) {
  const gate = await requireView("receipts");
  if (gate instanceof NextResponse) return gate;
  const year = req.nextUrl.searchParams.get("year") || "";
  if (!year) return NextResponse.json({ error: "year is required" }, { status: 400 });
  try {
    const receipts = await listReceipts(year);
    return NextResponse.json({ receipts });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to list receipts" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const gate = await requireView("receipts", { write: true });
  if (gate instanceof NextResponse) return gate;

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "Expected multipart/form-data" }, { status: 400 });
  }

  const year = String(form.get("year") || "");
  if (!/^\d{4}$/.test(year)) {
    return NextResponse.json({ error: "Valid year is required" }, { status: 400 });
  }
  const hint = form.get("hint") ? String(form.get("hint")) : undefined;

  const files = form.getAll("files").filter((f): f is File => f instanceof File);
  if (!files.length) {
    return NextResponse.json({ error: "No files uploaded" }, { status: 400 });
  }
  if (files.length > MAX_FILES) {
    return NextResponse.json({ error: `Too many files (max ${MAX_FILES})` }, { status: 400 });
  }

  let candidates;
  try {
    candidates = await getExpenseRows(year);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to read budget sheet" },
      { status: 500 }
    );
  }

  const results = [];
  for (const file of files) {
    const id = randomUUID();
    try {
      if (file.type && !ALLOWED.has(file.type)) {
        throw new Error(`Unsupported file type: ${file.type}`);
      }
      const buf = Buffer.from(await file.arrayBuffer());
      const mediaType = file.type || "image/jpeg";
      const hash = sha256(buf); // hash the original for dedup

      // Informational only: have we already approved this exact file before?
      const existing = await findReceiptByHash(hash);

      // Downscale oversized images for the vision read; the original is what the
      // browser re-sends on approval, so storage keeps full resolution.
      const fitted = await fitImageForVision(buf, mediaType);
      const match = await matchReceiptWithClaude(
        fitted.buf.toString("base64"),
        fitted.mediaType,
        candidates,
        hint
      );

      results.push({
        id,
        source: "manual",
        fileName: file.name,
        vendor: match.vendor,
        amount: match.amount,
        receiptDate: match.receiptDate,
        bestMatch: match.bestMatch,
        alternates: match.alternates,
        alreadyApproved: !!existing,
        vendorMatch: match.vendorMatch,
        notes: existing ? "This exact file was already approved." : match.notes,
        error: null,
      });
    } catch (e) {
      results.push({
        id,
        source: "manual",
        fileName: file.name,
        vendor: "",
        amount: 0,
        receiptDate: "",
        bestMatch: null,
        alternates: [],
        alreadyApproved: false,
        notes: "",
        error: e instanceof Error ? e.message : "Failed to process file",
      });
    }
  }

  return NextResponse.json({ results });
}
