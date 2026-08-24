/**
 * View-only preview of a Gmail receipt candidate - re-fetches from Gmail and
 * streams it inline. Persists nothing.
 *
 * GET /api/receipts/preview?messageId=…&mode=attachment&attachmentId=…
 * GET /api/receipts/preview?messageId=…&mode=body
 */

import { NextRequest, NextResponse } from "next/server";
import { requireView } from "@/lib/require-view";
import { getMessage, getAttachment, extractAttachments, extractBody } from "@/lib/gmail";
import { downloadDriveFile, getDriveFileMeta, DriveAccessError, isUnderFolder } from "@/lib/google-drive";
import { env } from "@/lib/env";

/**
 * Headers for previewed content. The body can be attacker-supplied HTML (an
 * emailed "receipt"), served on our own origin - so a locked-down CSP with
 * `script-src 'none'` is required or it becomes stored XSS. `nosniff` stops a
 * mislabelled body being reinterpreted as HTML. Filenames are quote/newline
 * stripped so they can't break out of the header.
 */
function previewHeaders(contentType: string, filename?: string): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": contentType,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy":
      "default-src 'none'; img-src * data: blob:; style-src 'unsafe-inline' *; font-src * data:; media-src *; frame-ancestors 'self'; script-src 'none'",
  };
  if (filename) {
    headers["Content-Disposition"] = `inline; filename="${filename.replace(/["\r\n]/g, "")}"`;
  }
  return headers;
}

export async function GET(req: NextRequest) {
  const gate = await requireView("receipts");
  if (gate instanceof NextResponse) return gate;
  const session = gate.session;

  const sp = req.nextUrl.searchParams;

  // Drive receipt preview - streamed via the service account (no user OAuth).
  const driveFileId = sp.get("fileId") || "";
  if (sp.get("source") === "drive" && driveFileId) {
    // Confine to the receipts folder tree - the service account can also read the
    // backup folder, so an arbitrary fileId must not be streamable from here.
    const receiptsFolder = env.GOOGLE_DRIVE_RECEIPTS_FOLDER_ID;
    if (!receiptsFolder || !(await isUnderFolder(driveFileId, receiptsFolder))) {
      return NextResponse.json({ error: "File is not in the receipts folder" }, { status: 403 });
    }
    try {
      const [meta, bytes] = await Promise.all([
        getDriveFileMeta(driveFileId),
        downloadDriveFile(driveFileId),
      ]);
      return new NextResponse(new Uint8Array(bytes), {
        headers: previewHeaders(meta.mimeType || "application/octet-stream", meta.name || "receipt"),
      });
    } catch (e) {
      const msg = e instanceof DriveAccessError ? e.message : e instanceof Error ? e.message : "Preview failed";
      return NextResponse.json({ error: msg }, { status: e instanceof DriveAccessError ? 403 : 500 });
    }
  }

  const token = session.accessToken;
  if (!token) {
    return NextResponse.json({ error: "No Google access token" }, { status: 403 });
  }

  const messageId = sp.get("messageId") || "";
  const mode = sp.get("mode") || "body";
  const attachmentId = sp.get("attachmentId") || "";
  if (!messageId) {
    return NextResponse.json({ error: "messageId required" }, { status: 400 });
  }

  try {
    const payload = await getMessage(token, messageId);

    if (mode === "attachment" && attachmentId) {
      const att = extractAttachments(payload).find((a) => a.attachmentId === attachmentId);
      const bytes = await getAttachment(token, messageId, attachmentId);
      return new NextResponse(new Uint8Array(bytes), {
        headers: previewHeaders(att?.mimeType || "application/octet-stream", att?.filename || "receipt"),
      });
    }

    const bodyContent = extractBody(payload);
    if (!bodyContent) {
      return NextResponse.json({ error: "No previewable content" }, { status: 404 });
    }
    return new NextResponse(bodyContent.content, {
      headers: previewHeaders(`${bodyContent.mimeType}; charset=utf-8`),
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Preview failed" },
      { status: 500 }
    );
  }
}
