/**
 * Integration settings schema — the single list of configurable keys.
 *
 * Client-safe: metadata only, never values. Both the Admin → Integrations UI
 * and the server-side settings store import this so they can't drift. A key
 * here is stored in the `app_settings` table and, once set, overrides the
 * matching environment variable at runtime (see `settings-store.ts` + `env.ts`).
 *
 * Bootstrap variables that must exist BEFORE the database/auth do — TURSO_*,
 * GOOGLE_CLIENT_ID/SECRET, NEXTAUTH_* — are deliberately NOT here; they stay
 * environment-only. Per-year budget sheet ids (GOOGLE_SHEETS_BUDGET_ID_<year>)
 * also stay env-only for now (dynamic keys).
 */

import { HEADING_FONTS } from "./org-config";

export type SettingGroup =
  | "Appearance"
  | "AI"
  | "Analytics"
  | "Google & Finance"
  | "Site & Staging"
  | "Realtime"
  | "Access";

export interface SettingDef {
  key: string;
  label: string;
  group: SettingGroup;
  /** Secret values are never returned to the client — the UI shows only whether one is set. */
  secret: boolean;
  placeholder?: string;
  help?: string;
  /** Multi-line input (e.g. a PEM key). */
  multiline?: boolean;
  /**
   * Test id for /api/admin/settings/test. Set on the one key per integration
   * that triggers a live connection check in the Admin UI.
   */
  test?: string;
  /** When present, the Admin UI renders a dropdown of these choices. */
  options?: { value: string; label: string }[];
  /** Special input rendering in the Admin UI. */
  inputType?: "color" | "image";
}

/** Ordered so the Admin UI renders groups top-to-bottom. */
export const SETTING_GROUPS: SettingGroup[] = [
  "Appearance",
  "AI",
  "Analytics",
  "Google & Finance",
  "Site & Staging",
  "Realtime",
  "Access",
];

export const SETTING_DEFS: SettingDef[] = [
  // --- Appearance ---
  {
    key: "ORG_NAME",
    label: "Organization name",
    group: "Appearance",
    secret: false,
    placeholder: "Galaxia",
    help: "Shown in the header, on the sign-in page, and in the browser tab.",
  },
  {
    key: "ORG_TAGLINE",
    label: "Tagline",
    group: "Appearance",
    secret: false,
    placeholder: "Organization Hub",
    help: "A short subtitle shown under the name on the sign-in page.",
  },
  {
    key: "ORG_HEADING_FONT",
    label: "Heading font",
    group: "Appearance",
    secret: false,
    options: HEADING_FONTS,
    help: "The typeface used for headings and primary buttons.",
  },
  {
    key: "ORG_ACCENT",
    label: "Accent color",
    group: "Appearance",
    secret: false,
    inputType: "color",
    help: "Primary action + focus color. Pick one with enough contrast for white text. Clear to keep the built-in teal.",
  },
  {
    key: "ORG_LOGO",
    label: "Logo",
    group: "Appearance",
    secret: false,
    inputType: "image",
    placeholder: "https://… or use Upload",
    help: "Shown in the header and on the sign-in page. Upload an image or paste a URL; clear to use the built-in mark.",
  },

  // --- AI ---
  {
    key: "ANTHROPIC_API_KEY",
    test: "anthropic",
    label: "Anthropic API key",
    group: "AI",
    secret: true,
    placeholder: "sk-ant-...",
    help: "Enables chat, summaries, and other AI-assisted actions across the app.",
  },
  {
    key: "DEEPGRAM_API_KEY",
    test: "deepgram",
    label: "Deepgram API key",
    group: "AI",
    secret: true,
    help: "Live transcription for audio recording in the Notes tab.",
  },

  // --- Analytics ---
  {
    key: "POSTHOG_PERSONAL_API_KEY",
    test: "posthog",
    label: "PostHog personal API key",
    group: "Analytics",
    secret: true,
    help: "Server-side key used to query analytics for the Analytics tab.",
  },
  {
    key: "POSTHOG_PROJECT_ID",
    label: "PostHog project ID",
    group: "Analytics",
    secret: false,
  },
  {
    key: "POSTHOG_HOST",
    label: "PostHog host",
    group: "Analytics",
    secret: false,
    placeholder: "https://us.posthog.com",
  },

  // --- Google & Finance ---
  {
    key: "GOOGLE_SERVICE_ACCOUNT_EMAIL",
    label: "Google service account email",
    group: "Google & Finance",
    secret: false,
    placeholder: "name@project.iam.gserviceaccount.com",
    help: "A service account is a robot Google account Galaxia signs in as to read and write your sheets and Drive folders. Create one in Google Cloud Console (IAM & Admin → Service Accounts), paste its email here, and share each sheet or folder with that email the way you'd share with a person.",
  },
  {
    key: "GOOGLE_SERVICE_ACCOUNT_KEY",
    test: "google",
    label: "Google service account private key",
    group: "Google & Finance",
    secret: true,
    multiline: true,
    placeholder: "-----BEGIN PRIVATE KEY-----",
  },
  {
    key: "GOOGLE_SHEETS_BUDGET_ID",
    label: "Budget spreadsheet ID",
    group: "Google & Finance",
    secret: false,
    help: "The long id from the sheet URL. Powers the Budget and Paperwork tabs. You don't need to structure it yourself: link a blank sheet, then click Generate template on the Budget tab to create the starter Ledger.",
  },
  {
    key: "GOOGLE_DRIVE_RECEIPTS_FOLDER_ID",
    label: "Receipts Drive folder ID",
    group: "Google & Finance",
    secret: false,
  },
  {
    key: "GOOGLE_DRIVE_BACKUP_FOLDER_ID",
    label: "Backup Drive folder ID",
    group: "Google & Finance",
    secret: false,
    help: "Destination for nightly database backups. Must live in a Shared Drive.",
  },

  // --- Site & Staging ---
  {
    key: "GITHUB_TOKEN",
    test: "github",
    label: "GitHub token",
    group: "Site & Staging",
    secret: true,
    help: "Powers the Review tab and Website/Staging PRs.",
  },
  { key: "GITHUB_OWNER", label: "GitHub owner", group: "Site & Staging", secret: false },
  { key: "GITHUB_REPO", label: "GitHub repo", group: "Site & Staging", secret: false },
  {
    key: "GITHUB_DEFAULT_BRANCH",
    label: "GitHub default branch",
    group: "Site & Staging",
    secret: false,
    placeholder: "main",
  },
  {
    key: "PREVIEW_SERVER_URL",
    test: "preview",
    label: "Preview server URL",
    group: "Site & Staging",
    secret: false,
    help: "The companion preview-server that drives the Website/Staging tab.",
  },
  {
    key: "PREVIEW_SERVER_SECRET",
    label: "Preview server secret",
    group: "Site & Staging",
    secret: true,
  },
  {
    key: "PREVIEW_SITE_URL",
    label: "Preview site URL",
    group: "Site & Staging",
    secret: false,
  },
  {
    key: "STAGING_SITES",
    label: "Staging site map",
    group: "Site & Staging",
    secret: false,
    multiline: true,
    help: "JSON list describing the sub-sites inside the staged repo. Each entry is { label, contentDir, pagesDir, urlBase } and is used to turn a changed file path into the preview URL to open. Leave blank for a single site rooted at src/content/ and src/pages/. The Admin editor writes this for you.",
  },

  // --- Realtime ---
  {
    key: "YJS_WS_URL",
    label: "Collaboration server URL",
    group: "Realtime",
    secret: false,
    placeholder: "wss://your-host:1234",
    help: "Yjs WebSocket server that powers live collaboration and presence in Notes, Wiki, and the Whiteboard. Without it those tabs still work solo.",
  },

  // --- Access ---
  {
    key: "ALLOWED_DOMAIN",
    label: "Allowed sign-in domain",
    group: "Access",
    secret: false,
    placeholder: "example.org",
    help: "Restrict Google sign-in to one Workspace domain. Leave blank to allow any Google account.",
  },
  {
    key: "GOOGLE_SHEETS_ACCESS_ID",
    label: "Access sheet ID",
    group: "Access",
    secret: false,
    help: "The sheet that lists who can open each tab. This is a separate spreadsheet from the budget one. You don't need to structure it yourself: link a blank sheet, then use Admin → Users → Sync from Google Sheet to generate the template tabs.",
  },
];

export const SETTING_KEYS: string[] = SETTING_DEFS.map((d) => d.key);

export function isSettingKey(key: string): boolean {
  return SETTING_KEYS.includes(key);
}

export function settingDef(key: string): SettingDef | undefined {
  return SETTING_DEFS.find((d) => d.key === key);
}
