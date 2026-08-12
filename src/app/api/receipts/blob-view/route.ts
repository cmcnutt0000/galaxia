/**
 * Inline viewer for receipt blobs. Vercel Blob serves some types (notably
 * text/html) with Content-Disposition: attachment, which makes an <iframe>
 * trigger a download instead of rendering. This proxies the blob from our own
 * origin with Content-Disposition: inline so it renders in-place, and strips
 * scripts via CSP so a crafted email-body receipt can't run code.
 *
 * GET /api/receipts/blob-view?url=<public vercel blob url>
 */

import { NextRequest, NextResponse } from "next/server";
import { requireView } from "@/lib/require-view";

export async function GET(req: NextRequest) {
  const gate = await requireView("receipts");
  if (gate instanceof NextResponse) return gate;

  const raw = req.nextUrl.searchParams.get("url") || "";
  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    return NextResponse.json({ error: "Invalid url" }, { status: 400 });
  }
  // SSRF guard: only proxy our own public Blob store.
  if (target.protocol !== "https:" || !/\.public\.blob\.vercel-storage\.com$/i.test(target.hostname)) {
    return NextResponse.json({ error: "Only Vercel Blob URLs are allowed" }, { status: 400 });
  }

  try {
    const upstream = await fetch(target.toString());
    if (!upstream.ok || !upstream.body) {
      return NextResponse.json({ error: `Upstream ${upstream.status}` }, { status: 502 });
    }
    const contentType = upstream.headers.get("content-type") || "application/octet-stream";
    return new NextResponse(upstream.body, {
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": "inline",
        // Render visuals but never execute scripts from a receipt.
        "Content-Security-Policy":
          "default-src 'none'; img-src * data: blob:; style-src 'unsafe-inline' *; font-src * data:; media-src *; frame-ancestors 'self'; script-src 'none'",
        "X-Frame-Options": "SAMEORIGIN",
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to fetch blob" },
      { status: 502 }
    );
  }
}
