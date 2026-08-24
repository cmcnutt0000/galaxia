/**
 * GET /api/financials/render
 *
 * The printable document itself. `format=html` (default) returns a standalone
 * page with a print button - open it in a tab and use the browser's own dialog,
 * which is the most reliable route to a PDF. `format=pdf` renders the same HTML
 * through headless Chromium and returns the file.
 *
 * Query: year, compare=1, docs=id,id, format=html|pdf, refresh=1, download=1
 */

import { NextRequest, NextResponse } from "next/server";
import { requireView } from "@/lib/require-view";
import { buildDocuments } from "@/lib/financials/build";
import { renderPage } from "@/lib/financials/render";
import { launchBrowser, renderHtmlToPdf } from "@/lib/pdf";

// Chromium cold start plus a dozen Sheets round trips.
export const maxDuration = 120;

function fileName(year: number, docIds: string[]): string {
  const stem = docIds.length === 1 ? docIds[0] : "financial-statements";
  return `${stem}-${year}`;
}

export async function GET(req: NextRequest) {
  const gate = await requireView("financials");
  if (gate instanceof NextResponse) return gate;

  const params = req.nextUrl.searchParams;
  const year = Number(params.get("year")) || new Date().getFullYear();
  const compare = params.get("compare") === "1";
  const refresh = params.get("refresh") === "1";
  const format = params.get("format") === "pdf" ? "pdf" : "html";
  const docIds = (params.get("docs") || "").split(",").filter(Boolean);

  let result;
  try {
    result = await buildDocuments({ year, compare, docIds, refresh });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to build financial statements";
    return new NextResponse(`<!doctype html><meta charset="utf-8"><body style="font:14px system-ui;padding:2rem">${msg}</body>`, {
      status: 500,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  }

  const html = renderPage(result.docs, {
    org: result.org,
    generatedAt: new Date().toISOString(),
    generatedBy: gate.session.user.email,
    // The tab's preview iframe has its own print control in the sidebar; a
    // second button floating above the page inside it is just clutter.
    withPrintButton: format === "html" && params.get("embed") !== "1",
  });

  if (format === "html") {
    return new NextResponse(html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }

  let browser;
  try {
    browser = await launchBrowser();
    const pdf = await renderHtmlToPdf(browser, html);
    const disposition = params.get("download") === "0" ? "inline" : "attachment";
    return new NextResponse(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${disposition}; filename="${fileName(year, docIds)}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return NextResponse.json(
      {
        error: e instanceof Error ? e.message : "PDF rendering failed",
        hint: "Use the HTML view and print from the browser instead - it produces the same document.",
      },
      { status: 500 }
    );
  } finally {
    await browser?.close().catch(() => {});
  }
}
