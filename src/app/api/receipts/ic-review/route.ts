/**
 * Record a reviewer's internal-control decision on a receipt row.
 *
 * POST /api/receipts/ic-review
 *   { year, sheet, row, reviewer: "a"|"b", action: "approve"|"reject", reason? }
 *
 * approve → checks Authorized Use + Receipt and stamps the reviewer's date.
 * reject  → stamps the date and appends "Rejected (<reviewer name>): <reason>" to Notes.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireView } from "@/lib/require-view";
import { reviewInternalControl, REVIEWERS, type Reviewer } from "@/lib/receipts";

export async function POST(req: NextRequest) {
  try {
    const gate = await requireView("receipts", { write: true });
    if (gate instanceof NextResponse) return gate;

    const b = await req.json().catch(() => ({}));
    const year = String(b.year || "");
    const sheet = String(b.sheet || "");
    const row = Number(b.row || 0);
    const reviewer = String(b.reviewer || "") as Reviewer;
    const action = String(b.action || "");
    const reason = b.reason ? String(b.reason) : undefined;

    if (!/^\d{4}$/.test(year) || !sheet || !row) {
      return NextResponse.json({ error: "year, sheet and row are required" }, { status: 400 });
    }
    if (!(reviewer in REVIEWERS)) {
      return NextResponse.json({ error: "Valid reviewer is required" }, { status: 400 });
    }
    if (action !== "approve" && action !== "reject") {
      return NextResponse.json({ error: "action must be approve or reject" }, { status: 400 });
    }
    if (action === "reject" && !reason?.trim()) {
      return NextResponse.json({ error: "A reason is required to reject" }, { status: 400 });
    }

    await reviewInternalControl({ year, sheet, row, reviewer, action, reason });
    return NextResponse.json({ ok: true, action });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to record review" },
      { status: 500 }
    );
  }
}
