/**
 * Merge a PR.
 * POST /api/pr/[id]/merge
 */

import { NextRequest, NextResponse } from "next/server";
import { requireView } from "@/lib/require-view";
import * as github from "@/lib/tools/github";

export async function POST(
  _req: NextRequest,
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
    const result = await github.mergePR(prNumber);
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to merge PR" },
      { status: 500 }
    );
  }
}
