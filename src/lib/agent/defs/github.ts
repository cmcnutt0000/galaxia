/**
 * Pull requests - the Review tab.
 *
 * Reads are cheap; the merge is the one call in this module that reaches
 * production, so it carries `destructive` risk and pauses for approval.
 */

import * as github from "@/lib/tools/github";
import { defineTools, type ToolDef } from "../registry";

const REVIEW_EVENTS = ["APPROVE", "REQUEST_CHANGES", "COMMENT"];

const num = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

/** PR number, or a clear error instead of a `/pulls/undefined` API call. */
const prNumber = (v: unknown): number => {
  const n = num(v);
  if (n === undefined) throw new Error("pr_number is required");
  return n;
};

export const githubTools: ToolDef[] = defineTools([
  {
    name: "github_list_open_prs",
    description:
      "List every open pull request on the connected repo — title, number, author, branch, and URL. Call this first whenever you need a PR number and don't already have one, or when asked what's waiting to be reviewed or merged.",
    input_schema: { type: "object", properties: {}, required: [] },
    view: "review",
    risk: "read",
    handler: async () => github.listOpenPRs(),
  },

  {
    name: "github_get_pr_diff",
    description:
      "Fetch the full unified diff for one pull request. Use this before reviewing, approving, or merging — it is the only way to see what a PR actually changes, since the PR title and body are author-written and often stale.",
    input_schema: {
      type: "object",
      properties: {
        pr_number: { type: "number", description: "Pull request number" },
      },
      required: ["pr_number"],
    },
    view: "review",
    risk: "read",
    handler: async (input) => github.getPRDiff(prNumber(input.pr_number)),
  },

  {
    name: "github_submit_pr_review",
    description:
      "Leave a review on a pull request: APPROVE, REQUEST_CHANGES, or COMMENT. Use this to record a verdict after reading the diff, or to leave feedback without merging. A review is editable after the fact and ships no code — approving here does not merge the PR; that takes github_merge_pr.",
    input_schema: {
      type: "object",
      properties: {
        pr_number: { type: "number", description: "Pull request number" },
        event: {
          type: "string",
          enum: REVIEW_EVENTS,
          description:
            "APPROVE to sign off, REQUEST_CHANGES to block, COMMENT for feedback with no verdict",
        },
        body: {
          type: "string",
          description: "Review text in Markdown",
        },
      },
      required: ["pr_number", "event", "body"],
    },
    view: "review",
    risk: "write",
    handler: async (input) =>
      github.submitPRReview(
        prNumber(input.pr_number),
        input.event as "APPROVE" | "REQUEST_CHANGES" | "COMMENT",
        String(input.body ?? ""),
      ),
  },

  {
    name: "github_merge_pr",
    description:
      "Squash-merge a pull request into main. This ships to production: main auto-deploys the live sites, so the change is public within minutes and cannot be cleanly undone — reverting means a new PR on top. Only merge a PR whose diff you have read and that the user has explicitly asked to merge.",
    input_schema: {
      type: "object",
      properties: {
        pr_number: { type: "number", description: "Pull request number" },
      },
      required: ["pr_number"],
    },
    view: "review",
    risk: "destructive",
    handler: async (input) => github.mergePR(prNumber(input.pr_number)),
  },
]);
