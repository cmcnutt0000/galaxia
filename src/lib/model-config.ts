/**
 * Centralized model configuration for Galaxia AI system.
 *
 * Different tasks use different models for cost/speed optimization:
 * - Primary (Opus 5): Conversations, content creation, tool use
 * - Fast (Haiku): Classification, routing, quick lookups
 *
 * Token budgets below are larger than they look. Opus 5 thinks by default, and
 * `max_tokens` caps thinking AND the visible response together — a ceiling
 * sized for Sonnet's answer alone gets spent on reasoning and truncates
 * mid-sentence. Every primary-model budget was raised when we moved off Sonnet.
 */

export const MODELS = {
  /** Complex reasoning, content creation, multi-tool conversations */
  primary: "claude-opus-5",
  /** Classification, routing, simple suggestions — fast and cheap */
  fast: "claude-haiku-4-5-20251001",
} as const;

export const MODEL_USAGE = {
  /** Classify user intent into system domains (~200ms, ~$0.001) */
  classify_intent: { model: MODELS.fast, maxTokens: 256 },
  /** Suggest follow-up actions from Galaxia events (~300ms, ~$0.001) */
  suggest_actions: { model: MODELS.fast, maxTokens: 512 },
  /** Generate a PR title from the staged file list (~300ms, ~$0.001) */
  suggest_pr_title: { model: MODELS.fast, maxTokens: 64 },
  /** Main chat conversation with tool use.
   *  Multi-tool editing sessions (list -> read -> edit -> explain) burn
   *  through tokens fast; 4096 was cutting Claude off mid-tool-call. We're
   *  billed per actual token used, so a large ceiling adds headroom without
   *  raising the cost of short turns. */
  chat_conversation: { model: MODELS.primary, maxTokens: 32000 },
  /** Orchestrator: route prompt to personas (~200ms) */
  /** Orchestrator: persona response (shorter than full chat).
   *  2048 was fine for a non-thinking Sonnet answer but is not a safe ceiling
   *  once reasoning shares the budget — a persona could spend it all thinking
   *  and return nothing. */
  /** Receipt reading + matching to budget rows (vision + reasoning) */
  receipt_match: { model: MODELS.primary, maxTokens: 4096 },
  /** Pick the matching receipt email from Gmail candidates (known target) */
  receipt_gmail_verify: { model: MODELS.fast, maxTokens: 512 },
  /** Extract each contractor's payment line from a Gusto payroll email (text) */
  receipt_gusto_extract: { model: MODELS.fast, maxTokens: 1024 },
  /** Extract vendor/amount/date from a Drive receipt file (vision; cached) */
  receipt_extract: { model: MODELS.primary, maxTokens: 2048 },
  /** Match cached Drive receipt fields to a budget row (text only, cheap) */
  receipt_drive_match: { model: MODELS.fast, maxTokens: 512 },
  /** Draft a CRM follow-up email from a template + deal/contact context */
  draft_followup_email: { model: MODELS.primary, maxTokens: 4096 },
  /** Describe each Zotero collection's scope so the router knows what each is
   *  about — grounded in sample item titles; cached until collections change */
  /** Route the day's digest articles to Zotero collections in one batched call
   *  (~$0.001) — pre-selects the Feed collection dropdown, user confirms */
} as const;
