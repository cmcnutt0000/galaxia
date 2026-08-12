/**
 * Which integration settings a tab needs before it can do anything.
 *
 * Client-safe. A tab listed here shows a setup prompt (SetupCard) instead of
 * its own broken/empty state until every key is configured (in Admin →
 * Integrations or the environment). Tabs that only need the database — Gantt,
 * Notes, Wiki, Contacts, Whiteboard, Newsletter, Dashboard — are not listed and
 * always render. AI (Anthropic) and transcription (Deepgram) are enhancements
 * that individual tabs degrade without, not whole-tab gates.
 */

import type { ViewMode } from "@/types/views";

export interface ViewRequirement {
  /** All of these setting keys must be set for the tab to work. */
  keys: string[];
  /** Short name of the service, e.g. "PostHog". */
  service: string;
  /** One line on what the tab does once connected. */
  help: string;
}

export const VIEW_REQUIREMENTS: Partial<Record<ViewMode, ViewRequirement>> = {
  analytics: {
    keys: ["POSTHOG_PERSONAL_API_KEY", "POSTHOG_PROJECT_ID"],
    service: "PostHog",
    help: "Site traffic and survey results are read from PostHog.",
  },
  budget: {
    keys: ["GOOGLE_SERVICE_ACCOUNT_KEY", "GOOGLE_SHEETS_BUDGET_ID"],
    service: "Google Sheets",
    help: "The Budget tab reads your finances from a Google Sheet via a service account.",
  },
  financials: {
    keys: ["GOOGLE_SERVICE_ACCOUNT_KEY", "GOOGLE_SHEETS_BUDGET_ID"],
    service: "Google Sheets",
    help: "Printable statements are built from the same budget spreadsheet.",
  },
  receipts: {
    keys: ["GOOGLE_SERVICE_ACCOUNT_KEY", "GOOGLE_DRIVE_RECEIPTS_FOLDER_ID"],
    service: "Google Drive",
    help: "Receipts are matched against the budget sheet and a Drive folder.",
  },
  staging: {
    keys: ["PREVIEW_SERVER_URL"],
    service: "the preview server",
    help: "Website editing runs against the companion preview server.",
  },
  review: {
    keys: ["GITHUB_TOKEN"],
    service: "GitHub",
    help: "Pull requests are read and merged through the GitHub API.",
  },
};

/** Keys missing for a view given a configured-status map. Empty = ready. */
export function missingKeysForView(
  view: ViewMode,
  configured: Record<string, boolean>
): string[] {
  const req = VIEW_REQUIREMENTS[view];
  if (!req) return [];
  return req.keys.filter((k) => !configured[k]);
}
