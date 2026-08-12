/**
 * Preview deployment status.
 *
 * GET /api/preview?branch=ai/my-branch-name
 * GET /api/preview?pr=42
 *
 * Returns the Vercel preview deployment status and URL for a branch or PR.
 * Used by the staging dashboard to poll until the preview is ready,
 * then render it in an iframe.
 */

import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getPreviewForBranch, getPreviewForPR } from "@/lib/tools/vercel";

export async function GET(request: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = request.nextUrl;
  const branch = searchParams.get("branch");
  const pr = searchParams.get("pr");

  if (!branch && !pr) {
    return NextResponse.json(
      { error: "Provide ?branch=name or ?pr=number" },
      { status: 400 }
    );
  }

  try {
    const status = pr
      ? await getPreviewForPR(parseInt(pr, 10))
      : await getPreviewForBranch(branch!);

    return NextResponse.json(status);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to check preview" },
      { status: 500 }
    );
  }
}
