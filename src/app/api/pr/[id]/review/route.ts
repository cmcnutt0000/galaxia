/**
 * PR Review management.
 * GET  /api/pr/[id]/review — get latest review state
 * POST /api/pr/[id]/review — submit a review (REQUEST_CHANGES or APPROVE)
 */

import { NextRequest, NextResponse } from "next/server";
import { requireView } from "@/lib/require-view";
import * as github from "@/lib/tools/github";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const gate = await requireView("review");
  if (gate instanceof NextResponse) return gate;

  const { id } = await params;
  const prNumber = parseInt(id, 10);
  if (isNaN(prNumber)) {
    return NextResponse.json({ error: "Invalid PR number" }, { status: 400 });
  }

  try {
    const reviewState = await github.getLatestReviewState(prNumber);
    return NextResponse.json(reviewState);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to get review state" },
      { status: 500 }
    );
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const gate = await requireView("review", { write: true });
  if (gate instanceof NextResponse) return gate;

  const { id } = await params;
  const prNumber = parseInt(id, 10);
  if (isNaN(prNumber)) {
    return NextResponse.json({ error: "Invalid PR number" }, { status: 400 });
  }

  try {
    const body = await req.json();
    const { event, comment } = body as {
      event: "APPROVE" | "REQUEST_CHANGES" | "COMMENT";
      comment: string;
    };

    if (!event || !comment) {
      return NextResponse.json(
        { error: "Missing event or comment" },
        { status: 400 }
      );
    }

    const review = await github.submitPRReview(prNumber, event, comment);
    return NextResponse.json(review);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to submit review" },
      { status: 500 }
    );
  }
}
