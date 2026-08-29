/**
 * Server-side configuration accessor. Only import this in server components,
 * API routes, or server-only libraries.
 *
 * Each property resolves in this order: a value saved in Admin → Integrations
 * (the `app_settings` table, read through the synchronous cache in
 * `settings-store.ts`) → the matching environment variable → a built-in
 * default. Saving a value in Admin therefore takes effect without a redeploy.
 *
 * Bootstrap values that must exist before the database/auth do (TURSO_*,
 * GOOGLE_CLIENT_ID/SECRET, NEXTAUTH_*) are read straight from the environment
 * elsewhere and are intentionally not overridable here.
 *
 * Per-year budget spreadsheet ids (GOOGLE_SHEETS_BUDGET_ID_<year>) remain
 * environment-only for now; the single GOOGLE_SHEETS_BUDGET_ID is the one the
 * Budget tab reads and is configurable in Admin.
 */

import { settingsCacheGet } from "./settings-store";

/** Saved setting → environment variable → default. */
function cfg(key: string, fallback = ""): string {
  const saved = settingsCacheGet(key);
  if (saved != null && saved !== "") return saved;
  const fromEnv = process.env[key];
  if (fromEnv != null && fromEnv !== "") return fromEnv;
  return fallback;
}

export const env = {
  // --- AI ---
  get AI_PROVIDER() {
    return cfg("AI_PROVIDER");
  },
  get AI_API_KEY() {
    return cfg("AI_API_KEY");
  },
  get ANTHROPIC_API_KEY() {
    return cfg("ANTHROPIC_API_KEY");
  },
  get OPENAI_API_KEY() {
    return process.env.OPENAI_API_KEY || "";
  },
  get DEEPGRAM_API_KEY() {
    return cfg("DEEPGRAM_API_KEY");
  },

  // --- GitHub (Review + Website/Staging) ---
  get GITHUB_TOKEN() {
    return cfg("GITHUB_TOKEN");
  },
  get GITHUB_OWNER() {
    return cfg("GITHUB_OWNER");
  },
  get GITHUB_REPO() {
    return cfg("GITHUB_REPO");
  },
  get GITHUB_DEFAULT_BRANCH() {
    return cfg("GITHUB_DEFAULT_BRANCH", "main");
  },

  // --- Vercel (optional: staging preview-deployment status) ---
  get VERCEL_TOKEN() {
    return cfg("VERCEL_TOKEN");
  },
  get VERCEL_TEAM_ID() {
    return cfg("VERCEL_TEAM_ID");
  },
  get VERCEL_PROJECT_ID() {
    return cfg("VERCEL_PROJECT_ID");
  },

  // --- Preview server (Website/Staging) ---
  get PREVIEW_SERVER_URL() {
    return cfg("PREVIEW_SERVER_URL");
  },
  get PREVIEW_SERVER_SECRET() {
    return cfg("PREVIEW_SERVER_SECRET");
  },
  get PREVIEW_SITE_URL() {
    return cfg("PREVIEW_SITE_URL");
  },

  // --- Turso (bootstrap - environment only) ---
  get TURSO_DATABASE_URL() {
    return process.env.TURSO_DATABASE_URL || "";
  },
  get TURSO_AUTH_TOKEN() {
    return process.env.TURSO_AUTH_TOKEN || "";
  },

  // --- PostHog (Analytics) ---
  get POSTHOG_PERSONAL_API_KEY() {
    return cfg("POSTHOG_PERSONAL_API_KEY");
  },
  get POSTHOG_PROJECT_ID() {
    return cfg("POSTHOG_PROJECT_ID");
  },
  get POSTHOG_HOST() {
    return cfg("POSTHOG_HOST", "https://us.posthog.com");
  },

  // --- Google service account (Sheets + Drive) ---
  get GOOGLE_SERVICE_ACCOUNT_EMAIL() {
    return cfg("GOOGLE_SERVICE_ACCOUNT_EMAIL");
  },
  get GOOGLE_SERVICE_ACCOUNT_KEY() {
    return cfg("GOOGLE_SERVICE_ACCOUNT_KEY");
  },
  get GOOGLE_SHEETS_BUDGET_ID() {
    return cfg("GOOGLE_SHEETS_BUDGET_ID");
  },
  // Per-year budget spreadsheets remain environment-only (dynamic keys).
  get GOOGLE_SHEETS_BUDGET_ID_2023() {
    return process.env.GOOGLE_SHEETS_BUDGET_ID_2023 || "";
  },
  get GOOGLE_SHEETS_BUDGET_ID_2024() {
    return process.env.GOOGLE_SHEETS_BUDGET_ID_2024 || "";
  },
  get GOOGLE_SHEETS_BUDGET_ID_2025() {
    return process.env.GOOGLE_SHEETS_BUDGET_ID_2025 || "";
  },
  get GOOGLE_SHEETS_BUDGET_ID_2026() {
    return process.env.GOOGLE_SHEETS_BUDGET_ID_2026 || "";
  },
  get GOOGLE_SHEETS_BUDGET_ID_2027() {
    return process.env.GOOGLE_SHEETS_BUDGET_ID_2027 || "";
  },
  get GOOGLE_DRIVE_RECEIPTS_FOLDER_ID() {
    return cfg("GOOGLE_DRIVE_RECEIPTS_FOLDER_ID");
  },
  get GOOGLE_DRIVE_BACKUP_FOLDER_ID() {
    return cfg("GOOGLE_DRIVE_BACKUP_FOLDER_ID");
  },

  // --- Access ---
  get ALLOWED_DOMAIN() {
    return cfg("ALLOWED_DOMAIN");
  },
  get GOOGLE_SHEETS_ACCESS_ID() {
    return cfg("GOOGLE_SHEETS_ACCESS_ID");
  },
} as const;
