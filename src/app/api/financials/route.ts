/**
 * GET /api/financials
 *
 * Statement documents as structured JSON, for the on-screen preview.
 *
 * Query: year, compare=1, docs=id,id, refresh=1
 * Omitting `docs` builds every document.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireView } from "@/lib/require-view";
import { buildDocuments, availableYears } from "@/lib/financials/build";
import { DOCUMENTS, AUDIENCES, FACT_DIMENSIONS } from "@/lib/financials/statements";

export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const gate = await requireView("financials");
  if (gate instanceof NextResponse) return gate;

  const params = req.nextUrl.searchParams;
  const year = Number(params.get("year")) || new Date().getFullYear();
  const compare = params.get("compare") === "1";
  const refresh = params.get("refresh") === "1";
  const docIds = (params.get("docs") || "").split(",").filter(Boolean);

  const catalog = DOCUMENTS.map(({ id, title, blurb, audience }) => ({ id, title, blurb, audience }));

  try {
    const result = await buildDocuments({ year, compare, docIds, refresh });
    return NextResponse.json({
      ...result,
      catalog,
      audiences: AUDIENCES,
      dimensions: FACT_DIMENSIONS,
      years: availableYears(),
    });
  } catch (e) {
    return NextResponse.json(
      {
        error: e instanceof Error ? e.message : "Failed to build financial statements",
        catalog,
        audiences: AUDIENCES,
        years: availableYears(),
      },
      { status: 500 }
    );
  }
}
