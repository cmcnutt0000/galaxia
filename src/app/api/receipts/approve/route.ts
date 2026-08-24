/**
 * Approve a receipt match - the ONLY place a receipt becomes permanent.
 *
 * Manual (multipart/form-data): file + year, sheet, row, label, vendor, amount,
 *   receiptDate, force. The browser re-sends the file it held in memory.
 *
 * Gmail (application/json): { source:"gmail", messageId, mode, attachmentId,
 *   year, sheet, row, label, vendor, amount, receiptDate, fileName, force }.
 *   The file is re-fetched from Gmail (and rendered to PDF for email bodies).
 *
 * Group (Gusto payroll): the JSON body may carry `group: [{sheet, row, name,
 *   amount}, …]` - one payroll email covering many rows. The file is resolved
 *   ONCE and the same receipt links to every row; rows that already have a
 *   receipt are skipped (not 409ed) and reported back, unless force is set.
 *
 * Rejection is handled entirely client-side now - nothing was ever stored.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireView } from "@/lib/require-view";
import { commitReceipt } from "@/lib/receipts";
import { getMessage, getAttachment, extractAttachments, extractBody, GmailScopeError } from "@/lib/gmail";
import { downloadDriveFile, getDriveFileMeta, DriveAccessError } from "@/lib/google-drive";
import { markDriveReceiptLinked } from "@/lib/receipts-drive";
import { launchBrowser, renderHtmlToPdf, escapeHtml } from "@/lib/pdf";

export const maxDuration = 120;

export async function POST(req: NextRequest) {
  try {
    const gate = await requireView("receipts", { write: true });
    if (gate instanceof NextResponse) return gate;
    const session = gate.session;
    const email = session.user?.email || "";
    const ct = req.headers.get("content-type") || "";

    // -----------------------------------------------------------------------
    // Resolve the file bytes + metadata + target from the request.
    // -----------------------------------------------------------------------
    let buf: Buffer;
    let mediaType: string;
    let fileName: string;
    let year: string, sheet: string, row: number, label: string;
    let vendor: string, amount: number, receiptDate: string | null, force: boolean;
    let driveFileId: string | null = null;
    let group: { sheet: string; row: number; name: string; amount: number }[] | null = null;

    if (ct.includes("multipart/form-data")) {
      const form = await req.formData();
      const file = form.get("file");
      if (!(file instanceof File)) {
        return NextResponse.json({ error: "file is required" }, { status: 400 });
      }
      buf = Buffer.from(await file.arrayBuffer());
      mediaType = file.type || "application/octet-stream";
      fileName = file.name;
      year = String(form.get("year") || "");
      sheet = String(form.get("sheet") || "");
      row = Number(form.get("row") || 0);
      label = String(form.get("label") || "Receipt");
      vendor = String(form.get("vendor") || "");
      amount = Number(form.get("amount") || 0);
      receiptDate = form.get("receiptDate") ? String(form.get("receiptDate")) : null;
      force = String(form.get("force")) === "true";
    } else {
      const b = await req.json().catch(() => ({}));
      year = String(b.year || "");
      sheet = String(b.sheet || "");
      row = Number(b.row || 0);
      label = String(b.label || "Receipt");
      vendor = String(b.vendor || "");
      amount = Number(b.amount || 0);
      receiptDate = b.receiptDate ? String(b.receiptDate) : null;
      force = Boolean(b.force);
      if (Array.isArray(b.group)) {
        group = (b.group as Record<string, unknown>[])
          .map((g) => ({
            sheet: String(g.sheet || ""),
            row: Number(g.row || 0),
            name: String(g.name || "").trim(),
            amount: Number(g.amount || 0),
          }))
          .filter((g) => g.sheet && g.row > 0);
        if (!group.length) group = null;
      }

      const source = String(b.source || "gmail");

      if (source === "drive") {
        // Drive receipt - re-fetched via the service account (no user OAuth).
        const fileId = String(b.fileId || "");
        if (!fileId) {
          return NextResponse.json({ error: "fileId required" }, { status: 400 });
        }
        driveFileId = fileId;
        const meta = await getDriveFileMeta(fileId);
        buf = await downloadDriveFile(fileId);
        mediaType = meta.mimeType || "application/octet-stream";
        fileName = meta.name || String(b.fileName || "receipt");
      } else {
      const token = session.accessToken;
      if (!token) {
        return NextResponse.json({ error: "No Google access token", needsReconsent: true }, { status: 403 });
      }
      const messageId = String(b.messageId || "");
      const mode = String(b.mode || "body");
      if (!messageId) {
        return NextResponse.json({ error: "messageId required" }, { status: 400 });
      }

      if (mode === "attachment") {
        const attachmentId = String(b.attachmentId || "");
        const payload = await getMessage(token, messageId);
        const att = extractAttachments(payload).find((a) => a.attachmentId === attachmentId);
        buf = Buffer.from(await getAttachment(token, messageId, attachmentId));
        mediaType = att?.mimeType || "application/octet-stream";
        fileName = att?.filename || String(b.fileName || "receipt");
      } else {
        const payload = await getMessage(token, messageId);
        const bodyContent = extractBody(payload);
        if (!bodyContent) {
          return NextResponse.json({ error: "Email has no previewable body" }, { status: 422 });
        }
        const html =
          bodyContent.mimeType === "text/html"
            ? bodyContent.content
            : `<pre style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;white-space:pre-wrap;word-wrap:break-word;padding:24px;font-size:13px;">${escapeHtml(bodyContent.content)}</pre>`;
        const browser = await launchBrowser();
        try {
          buf = await renderHtmlToPdf(browser, html);
        } finally {
          await browser.close().catch(() => {});
        }
        mediaType = "application/pdf";
        fileName = String(b.fileName || "receipt.pdf");
      }
      }
    }

    if (!/^\d{4}$/.test(year) || (!group && (!sheet || !row))) {
      return NextResponse.json({ error: "year, sheet and row are required" }, { status: 400 });
    }

    // Group approval: one file, many rows. Occupied rows are skipped and
    // reported rather than failing the whole payroll run.
    if (group) {
      const linked: { sheet: string; row: number }[] = [];
      const skipped: { sheet: string; row: number }[] = [];
      for (const g of group) {
        const r = await commitReceipt({
          year,
          sheet: g.sheet,
          row: g.row,
          label: g.name ? `Gusto — ${g.name}` : label || "Gusto payroll",
          buf, mediaType, fileName,
          vendor: g.name || vendor,
          amount: g.amount || amount,
          receiptDate,
          createdBy: email,
          force,
        });
        if ("needsForce" in r) skipped.push({ sheet: g.sheet, row: g.row });
        else linked.push({ sheet: r.sheet, row: r.row });
      }
      return NextResponse.json({ ok: true, status: "approved", linked, skipped });
    }

    const result = await commitReceipt({
      year, sheet, row, label: label || vendor || "Receipt",
      buf, mediaType, fileName, vendor, amount, receiptDate,
      createdBy: email, force,
    });

    if ("needsForce" in result) {
      return NextResponse.json({ error: "Row already has a receipt", needsForce: true }, { status: 409 });
    }
    // A linked Drive receipt drops out of future scans.
    if (driveFileId) {
      await markDriveReceiptLinked(driveFileId, result.sheet, result.row);
    }
    return NextResponse.json({ ok: true, status: "approved", sheet: result.sheet, row: result.row });
  } catch (e) {
    if (e instanceof GmailScopeError) {
      return NextResponse.json({ error: e.message, needsReconsent: true }, { status: 403 });
    }
    if (e instanceof DriveAccessError) {
      return NextResponse.json({ error: e.message }, { status: 403 });
    }
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to approve receipt" },
      { status: 500 }
    );
  }
}
