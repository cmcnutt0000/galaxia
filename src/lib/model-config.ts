/**
 * Provider-neutral workload profiles and output limits.
 *
 * The selected provider maps `primary` and `fast` to concrete model IDs in
 * lib/ai/config.ts. Each supported provider has a primary model for tools and
 * vision plus a faster model for short background tasks.
 */

export const MODEL_USAGE = {
  /** Classify user intent into system domains (~200ms, ~$0.001) */
  classify_intent: { profile: "fast", maxTokens: 256 },
  /** Suggest follow-up actions from Galaxia events (~300ms, ~$0.001) */
  suggest_actions: { profile: "fast", maxTokens: 512 },
  /** Generate a PR title from the staged file list (~300ms, ~$0.001) */
  suggest_pr_title: { profile: "fast", maxTokens: 64 },
  /** Main chat conversation with tool use.
   *  Multi-tool editing sessions need room for several tool round-trips and a
   *  complete final response. Providers bill actual usage, not this ceiling. */
  chat_conversation: { profile: "primary", maxTokens: 32000 },
  /** Receipt reading + matching to budget rows (vision + reasoning) */
  receipt_match: { profile: "primary", maxTokens: 4096 },
  /** Pick the matching receipt email from Gmail candidates (known target) */
  receipt_gmail_verify: { profile: "fast", maxTokens: 512 },
  /** Extract each contractor's payment line from a Gusto payroll email (text) */
  receipt_gusto_extract: { profile: "fast", maxTokens: 1024 },
  /** Extract vendor/amount/date from a Drive receipt file (vision; cached) */
  receipt_extract: { profile: "primary", maxTokens: 2048 },
  /** Match cached Drive receipt fields to a budget row (text only, cheap) */
  receipt_drive_match: { profile: "fast", maxTokens: 512 },
  /** Draft a CRM follow-up email from a template + deal/contact context */
  draft_followup_email: { profile: "primary", maxTokens: 4096 },
  /** Describe each Zotero collection's scope so the router knows what each is
   *  about - grounded in sample item titles; cached until collections change */
  /** Route the day's digest articles to Zotero collections in one batched call
   *  (~$0.001) - pre-selects the Feed collection dropdown, user confirms */
} as const;
