/**
 * List open PRs, enriched with review state for tab sorting.
 * GET /api/pr
 *
 * Each PR includes:
 *   reviewState: "CHANGES_REQUESTED" | "APPROVED" | null
 *   reviewComment: string | null   — body of the latest actionable review
 *   reviewer: string | null        — who left the review
 *   reviewedAt: string | null      — when the review was submitted
 *   hasNewCommits: boolean         — true if PR was updated after the latest review
 */

import { NextResponse } from "next/server";
import { requireView } from "@/lib/require-view";
import * as github from "@/lib/tools/github";

export interface PRWithReview extends github.GitHubPR {
  reviewState: "CHANGES_REQUESTED" | "APPROVED" | null;
  reviewComment: string | null;
  reviewer: string | null;
  reviewedAt: string | null;
  hasNewCommits: boolean;
}

export async function GET() {
  const gate = await requireView("review");
  if (gate instanceof NextResponse) return gate;

  try {
    const prs = await github.listOpenPRs();

    // Enrich each PR with review state (in parallel)
    const enriched: PRWithReview[] = await Promise.all(
      prs.map(async (pr) => {
        try {
          const review = await github.getLatestReviewState(pr.number);
          if (!review) {
            return {
              ...pr,
              reviewState: null,
              reviewComment: null,
              reviewer: null,
              reviewedAt: null,
              hasNewCommits: false,
            };
          }

          // Check if PR has been updated (new commits) after the review
          const prUpdated = new Date(pr.updated_at).getTime();
          const reviewTime = new Date(review.submitted_at).getTime();
          const hasNewCommits = prUpdated > reviewTime;

          return {
            ...pr,
            reviewState: review.state as "CHANGES_REQUESTED" | "APPROVED",
            reviewComment: review.body,
            reviewer: review.reviewer,
            reviewedAt: review.submitted_at,
            hasNewCommits,
          };
        } catch {
          // If review fetch fails, treat as no review
          return {
            ...pr,
            reviewState: null,
            reviewComment: null,
            reviewer: null,
            reviewedAt: null,
            hasNewCommits: false,
          };
        }
      })
    );

    return NextResponse.json(enriched);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to list PRs" },
      { status: 500 }
    );
  }
}
