/**
 * Analytics API route.
 *
 * GET /api/analytics?days=30
 *
 * Returns pageview trends, top pages, unique visitors, and live visitor count
 * from PostHog Cloud via HogQL queries.
 */

import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getAnalyticsSummary } from "@/lib/tools/posthog-api";
import { env } from "@/lib/env";

export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!env.POSTHOG_PERSONAL_API_KEY || !env.POSTHOG_PROJECT_ID) {
    return NextResponse.json(
      { error: "PostHog not configured (missing POSTHOG_PERSONAL_API_KEY or POSTHOG_PROJECT_ID)" },
      { status: 503 }
    );
  }

  const days = parseInt(req.nextUrl.searchParams.get("days") || "30", 10);

  try {
    const summary = await getAnalyticsSummary(days);
    return NextResponse.json(summary);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to fetch analytics" },
      { status: 500 }
    );
  }
}
