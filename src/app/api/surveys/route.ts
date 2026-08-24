/**
 * Surveys API route.
 *
 * GET  /api/surveys         - List all surveys with response counts
 * POST /api/surveys         - Create a new survey
 */

import { NextRequest, NextResponse } from "next/server";
import { requireView } from "@/lib/require-view";
import {
  listSurveys,
  createSurvey,
  getSurveyResults,
} from "@/lib/tools/posthog-api";
import { env } from "@/lib/env";

export async function GET() {
  const gate = await requireView("analytics");
  if (gate instanceof NextResponse) return gate;

  if (!env.POSTHOG_PERSONAL_API_KEY || !env.POSTHOG_PROJECT_ID) {
    return NextResponse.json(
      { error: "PostHog not configured" },
      { status: 503 }
    );
  }

  try {
    const surveys = await listSurveys();

    // Fetch response counts in parallel
    const withCounts = await Promise.all(
      surveys.map(async (s) => {
        const { totalResponses } = await getSurveyResults(s.id).catch(
          () => ({ totalResponses: 0 })
        );
        return { ...s, totalResponses };
      })
    );

    return NextResponse.json(withCounts);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to fetch surveys" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const gate = await requireView("analytics", { write: true });
  if (gate instanceof NextResponse) return gate;

  if (!env.POSTHOG_PERSONAL_API_KEY || !env.POSTHOG_PROJECT_ID) {
    return NextResponse.json(
      { error: "PostHog not configured" },
      { status: 503 }
    );
  }

  try {
    const body = await req.json();
    const survey = await createSurvey(body);
    return NextResponse.json(survey, { status: 201 });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to create survey" },
      { status: 500 }
    );
  }
}
