/**
 * Get PR diff.
 * GET /api/pr/[id]/diff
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
    const diff = await github.getPRDiff(prNumber);
    return NextResponse.json({ diff });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to get diff" },
      { status: 500 }
    );
  }
}
