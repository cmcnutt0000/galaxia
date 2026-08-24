/**
 * Bulk Google Drive receipt scan for a year - streams progress as SSE.
 *
 * POST /api/receipts/drive-scan  { year }
 *
 * Lists the receipts folder (the year-named subfolder when present, else the
 * whole folder) recursively, reads each file's vendor/amount/date with Claude
 * vision - caching the result so unchanged files are never re-read - and
 * suggests a budget row for each. Already-linked files are skipped. Nothing is
 * uploaded or written until the user approves (see /api/receipts/approve).
 *
 * Streams events (`data: {json}\n\n`):
 *   start    { total, folder }
 *   progress { index, total, label, cached }
 *   found    { candidate }     // readable file (bestMatch may be null)
 *   skipped  { file }          // couldn't read an amount
 *   done     { scanned, foundCount, skippedCount, linkedCount, cachedCount }
 *   error    { error }
 */

import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { requireView } from "@/lib/require-view";
import { env } from "@/lib/env";
import { getExpenseRows, type ExpenseRow } from "@/lib/receipts";
import {
  listFolderFilesRecursive,
  findChildFolder,
  downloadDriveFile,
  DriveAccessError,
  type DriveFile,
} from "@/lib/google-drive";
import {
  extractReceiptFields,
  matchFieldsToRows,
  getDriveReceiptMap,
  upsertDriveExtract,
  type DriveExtract,
} from "@/lib/receipts-drive";

export const maxDuration = 300;

// Download/memory guard. Oversized images are downscaled before the vision read
// (see fitImageForVision), so this only skips pathologically large files; the
// user can still link those manually. PDFs are usually well under this.
const MAX_BYTES = 24 * 1024 * 1024;

export async function POST(req: NextRequest) {
  const gate = await requireView("receipts"); // read-only scan; the write is on approve
  if (gate instanceof NextResponse) return gate;

  const body = await req.json().catch(() => ({}));
  const year = String(body.year || "");
  if (!/^\d{4}$/.test(year)) {
    return Response.json({ error: "year is required" }, { status: 400 });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (e: Record<string, unknown>) =>
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`));

      try {
        const rootId = env.GOOGLE_DRIVE_RECEIPTS_FOLDER_ID;
        if (!rootId) {
          send({ type: "error", error: "No receipts Drive folder configured" });
          controller.close();
          return;
        }

        // Scan the year-named subfolder when it exists; else the whole folder.
        let scanId = rootId;
        let folderLabel = "receipts folder";
        try {
          const yearFolder = await findChildFolder(rootId, year);
          if (yearFolder) {
            scanId = yearFolder;
            folderLabel = year;
          }
        } catch (e) {
          if (e instanceof DriveAccessError) {
            send({ type: "error", error: e.message });
            controller.close();
            return;
          }
          throw e;
        }

        let files: DriveFile[];
        let candidates: ExpenseRow[];
        let cache: Awaited<ReturnType<typeof getDriveReceiptMap>>;
        try {
          [files, candidates, cache] = await Promise.all([
            listFolderFilesRecursive(scanId),
            getExpenseRows(year),
            getDriveReceiptMap(),
          ]);
        } catch (e) {
          send({ type: "error", error: e instanceof Error ? e.message : "Failed to read Drive folder" });
          controller.close();
          return;
        }

        send({ type: "start", total: files.length, folder: folderLabel });
        let foundCount = 0;
        let skippedCount = 0;
        let linkedCount = 0;
        let cachedCount = 0;

        for (let i = 0; i < files.length; i++) {
          const file = files[i];
          const cached = cache.get(file.id);

          // Already linked to a budget row → drop from the list.
          if (cached?.status === "linked") {
            linkedCount++;
            continue;
          }

          const isCached = !!cached && cached.modifiedTime === file.modifiedTime;
          if (isCached) cachedCount++;
          send({
            type: "progress",
            index: i + 1,
            total: files.length,
            label: file.folderPath ? `${file.folderPath}/${file.name}` : file.name,
            cached: isCached,
          });

          // Resolve the extracted fields - reuse the cache when the file is
          // unchanged, otherwise download + read it once and cache the result.
          let fields: DriveExtract;
          let note = "";
          if (isCached && cached) {
            fields = { vendor: cached.vendor, amount: cached.amount, receiptDate: cached.receiptDate };
            note = cached.scanNote;
          } else {
            try {
              if (file.size && file.size > MAX_BYTES) {
                throw new Error(`file too large to read (${(file.size / 1048576).toFixed(0)} MB)`);
              }
              const buf = await downloadDriveFile(file.id);
              fields = await extractReceiptFields(buf, file.mimeType);
            } catch (e) {
              fields = { vendor: "", amount: 0, receiptDate: "" };
              note = e instanceof Error ? e.message : "could not read file";
            }
            // Cache the result (success or failure) keyed by this modifiedTime so
            // we don't re-download an unchanged file next scan.
            await upsertDriveExtract({ file, extract: fields, scanNote: note });
          }

          if (!fields.amount) {
            skippedCount++;
            send({ type: "skipped", file: { id: file.id, name: file.name, path: file.folderPath, note: note || "no amount read" } });
            continue;
          }

          let match;
          try {
            match = await matchFieldsToRows(fields, candidates);
          } catch (e) {
            match = { bestMatch: null, alternates: [], alreadyLinked: false, vendorMatch: true, notes: e instanceof Error ? e.message : "match failed" };
          }

          // If the matched budget row already has a receipt, this receipt was
          // approved before (here or via Gmail/manual) - don't surface it again.
          if (match.bestMatch && match.alreadyLinked) {
            linkedCount++;
            continue;
          }

          foundCount++;
          send({
            type: "found",
            candidate: {
              id: randomUUID(),
              source: "drive",
              fileId: file.id,
              fileName: file.name,
              vendor: fields.vendor,
              amount: fields.amount,
              receiptDate: fields.receiptDate,
              bestMatch: match.bestMatch,
              alternates: match.alternates,
              alreadyApproved: match.alreadyLinked,
              vendorMatch: match.vendorMatch,
              notes: (file.folderPath ? `${file.folderPath} · ` : "") + (match.notes || ""),
            },
          });
        }

        send({ type: "done", scanned: files.length, foundCount, skippedCount, linkedCount, cachedCount });
      } catch (e) {
        send({ type: "error", error: e instanceof Error ? e.message : "Drive scan failed" });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
