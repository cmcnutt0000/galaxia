/**
 * Internal-controls queue: receipts a reviewer hasn't signed off yet.
 *
 * GET /api/receipts/ic?year=2026&reviewer=a|b  → { rows }
 */

import { NextRequest, NextResponse } from "next/server";
import { requireView } from "@/lib/require-view";
import { getInternalControlRows, REVIEWERS, type Reviewer } from "@/lib/receipts";

export const maxDuration = 120;

export async function GET(req: NextRequest) {
  const gate = await requireView("receipts");
  if (gate instanceof NextResponse) return gate;

  const year = req.nextUrl.searchParams.get("year") || "";
  const reviewer = (req.nextUrl.searchParams.get("reviewer") || "") as Reviewer;
  if (!/^\d{4}$/.test(year)) {
    return NextResponse.json({ error: "Valid year is required" }, { status: 400 });
  }
  if (!(reviewer in REVIEWERS)) {
    return NextResponse.json({ error: "Valid reviewer is required" }, { status: 400 });
  }

  try {
    const rows = await getInternalControlRows(year, reviewer);
    return NextResponse.json({ rows });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to load internal-control rows" },
      { status: 500 }
    );
  }
}
