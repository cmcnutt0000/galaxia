# Setup & deployment

Galaxia is a Next.js app that uses [Turso](https://turso.tech) (libSQL). Everything except the database and Google sign-in is optional and can be set up in-app from **Admin → Appearance & integrations**. A tab that isn't set up shows a setup card instead of an error.

- [Requirements](#requirements)
- [Run it locally](#run-it-locally)
- [Sign-in and the first admin](#sign-in-and-the-first-admin)
- [Configuring integrations](#configuring-integrations)
- [Companion services (optional)](#companion-services-optional)
- [Deploying](#deploying)
- [Backups](#backups)

## Requirements

- **Node.js 20+** and npm.
- **A database.** For local development, a local file works without an account (`TURSO_DATABASE_URL=file:galaxia-dev.db`). For shared or deployed use, use a free [Turso](https://turso.tech) database.
- **Google OAuth credentials** for real sign-in (or use the dev bypass below to explore without them).

## Run it locally

```bash
npm install
cp .env.example .env.local
```

Fill in `.env.local`. The minimum to start and explore:

```bash
# A stable secret (or the session breaks on restart). Generate it in a shell and
# paste the output: this file does NOT run commands, so a literal $(…) would
# become a fixed, known secret:  openssl rand -base64 32
AUTH_SECRET=paste-a-random-32-byte-string-here
NEXTAUTH_URL=http://localhost:3000

# A persistent local database (shared across the app's server bundles;
# a bare :memory: DB is per-connection and won't persist sign-in):
TURSO_DATABASE_URL=file:galaxia-dev.db

# Explore without setting up Google OAuth: adds a one-click "Dev sign-in"
# (local admin) to the login page. Development only; see the note below.
DEV_AUTH_BYPASS=true
```

```bash
npm run dev
```

Open http://localhost:3000, click **Dev sign-in (local admin)**, and you're in.
On first run the database is created, migrated, and seeded with a small sample
(a few projects, and a Social Media project whose Content Calendar is
pre-populated).

> **The dev bypass is local-only.** It activates only when
> `NODE_ENV=development` **and** `DEV_AUTH_BYPASS=true`, so it can never run in a
> production build. Never set `DEV_AUTH_BYPASS` in a deployed environment.

To use real Google sign-in instead, create an OAuth client at
[Google Cloud → Credentials](https://console.cloud.google.com/apis/credentials)
(Authorized redirect URI `http://localhost:3000/api/auth/callback/google`), set
`GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`, and leave `DEV_AUTH_BYPASS` unset.

## Sign-in and the first admin

Sign-in is controlled by two things: an optional **allowed domain** and an
**allowlist** (`hud_users`).

- **First sign-in becomes admin.** On a fresh install the first person to sign
  in (via Google or the dev bypass) is made an admin automatically. Everyone
  after that is added by an admin in **Admin → Users & access**.
- **Allowed domain** (optional): set `ALLOWED_DOMAIN=example.org` (or configure
  it in Admin) to restrict sign-in to one Google Workspace domain. Blank allows
  any Google account.
- **Sign-in fails closed.** If the database is unreachable the app denies
  sign-in rather than letting anyone in. Set `EMERGENCY_ADMIN_EMAIL` (comma-
  separated) as a break-glass, those accounts are always allowed in and made
  admins.

### Users and permissions

Manage members in **Admin → Users & access**. Each member row has two per-tab sets:

- **`allowed_views`:** which tabs the member can open.
- **`editable_views`:** the subset of those tabs they can also write to. A tab
  a member can open but not edit is read-only for them.

Admins always have every tab and full edit rights. For members, each granted
tab shows a per-tab toggle reading **"can edit"** or **"view only"**; granting a
tab defaults it to editable, and flipping the toggle makes it read-only.
Editable rights can never exceed allowed ones, dropping a tab drops its edit
right too.

> A one-time migration in `src/lib/access.ts` backfilled `editable_views` to
> equal `allowed_views` on the release that added per-tab edit rights, so every
> pre-existing grant stayed fully editable and nobody lost access. It runs only
> on the column-creating migration, so a deliberately view-only grant is never
> re-widened on a later boot.

## Configuring integrations

Open **Admin → Appearance & integrations**. Each value is stored in the database
and overrides the matching environment variable immediately, no redeploy.
Secrets are write-only (you see whether one is set, never the value). Each
connectable integration has a **Test** button that runs a live check.

| Group | Powers | Keys |
|-------|--------|------|
| Appearance | Name/tagline/heading font, accent colour, and logo shown across the app | `ORG_NAME`, `ORG_TAGLINE`, `ORG_HEADING_FONT`, `ORG_ACCENT`, `ORG_LOGO` |
| AI | Chat, tools, summaries, vision, PDF reading, transcription | `AI_PROVIDER`, `AI_API_KEY`, `DEEPGRAM_API_KEY` |
| Analytics | Analytics tab | `POSTHOG_*` |
| Google & Finance | Budget, Paperwork, Receipts, Backups | `GOOGLE_SERVICE_ACCOUNT_*`, `GOOGLE_SHEETS_BUDGET_ID`, `GOOGLE_DRIVE_*` |
| Site & Staging | Review tab, Website/Staging | `GITHUB_*`, `PREVIEW_SERVER_*`, `STAGING_SITES` |
| Realtime | Live collaboration + presence | `YJS_WS_URL` |
| Access | Sign-in domain | `ALLOWED_DOMAIN` |

Database-only tabs (Dashboard, Gantt, Notes, Wiki, Contacts, Whiteboard,
Newsletter Queue) work with no integrations at all.

### AI providers

Choose `anthropic` or `openai` as `AI_PROVIDER`, then add the matching API key
as `AI_API_KEY`. The Setup Wizard calls the second option ChatGPT (OpenAI).
Galaxia selects models that support chat, function tools, images, and PDFs, so
you do not need to configure an API URL or model ID.

For an environment-only setup, you can leave `AI_PROVIDER` and `AI_API_KEY`
blank and set exactly one of `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`. Galaxia
will detect the provider from that key name.

Galaxia defines tools once with provider-neutral JSON Schema and translates
them at the API boundary. Anthropic uses its Messages tool format and OpenAI
uses Chat Completions function calling. Existing `ANTHROPIC_API_KEY` and
`OPENAI_API_KEY` environment variables are recognized, although new
installations should use `AI_API_KEY`.
An OpenAI API key is separate from a ChatGPT subscription.

> **The finance tabs (Budget, Paperwork, Receipts) have extra requirements and
> assumptions:** they read a Google Sheet with a specific layout and were built
> around a particular accounting setup. Read [`docs/FINANCE.md`](FINANCE.md)
> before enabling them, and set up your book of record from the template in
> [`docs/ledger-template.md`](ledger-template.md) (tabs, columns, and an
> importable CSV starter).

## Companion services (optional)

Two features rely on small companion services. Both are optional; the app runs
fine without them.

- **Real-time collaboration** (Notes, Wiki, Whiteboard live editing + presence)
  needs a [Yjs](https://github.com/yjs/y-websocket) WebSocket server. Run one and
  set its URL as `YJS_WS_URL` (Admin → Realtime) or the build-time
  `NEXT_PUBLIC_YJS_WS_URL`. Without it, those tabs still work solo.
- **Website/Staging** (editing a connected Astro site through the app) needs the
  companion **preview server** in [`preview-server/`](../preview-server). See its
  folder for a Dockerfile and setup; then set `PREVIEW_SERVER_URL` /
  `PREVIEW_SERVER_SECRET` / `PREVIEW_SITE_URL` in Admin. If the staged repo
  contains more than one site (e.g. a main site and a PD site), describe them
  with **`STAGING_SITES`:** a list of `{ label, contentDir, pagesDir, urlBase }`
  entries edited through the **Staging sites editor** in Admin → Site & Staging.
  It maps a changed file path to the preview URL to open and scopes each site's
  content changes; leave it blank for a single site rooted at `src/content/` and
  `src/pages/`.

## Deploying

The app deploys cleanly to [Vercel](https://vercel.com):

1. Create a **Turso** database and copy its URL + auth token.
2. Import the repo into Vercel.
3. Set environment variables (see `.env.example`). At minimum:
   `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `AUTH_SECRET`, `NEXTAUTH_URL`
   (your deployed URL), `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and
   `EMERGENCY_ADMIN_EMAIL` (so you can get in the first time).
4. Add your production redirect URI to the Google OAuth client:
   `https://your-domain/api/auth/callback/google`.
5. Deploy, sign in (you become admin), and finish configuration in Admin.

## Backups

A nightly job dumps the whole database to a Google Drive folder in a Shared
Drive (see `GOOGLE_DRIVE_BACKUP_FOLDER_ID`). On Vercel it runs from the cron in
`vercel.json` (`GET /api/backup`), authenticated with the Vercel-injected
`CRON_SECRET`.

There is no backup UI in the app; the manual paths are all through the
`/api/backup` route or a script, as a signed-in admin:

- **`GET /api/backup?download=1`** in the browser, downloads a plain-JSON dump
  straight to you, bypassing Drive entirely (the escape hatch when Drive or the
  service account isn't working). `?list=1` lists what's stored.
- **`POST /api/backup`:** runs a backup now (dump → upload → prune).
- **`npx tsx --env-file=.env.local scripts/backup-db.mts`:** dumps the live
  database to a local file; needs only `TURSO_*`. Restore with
  `scripts/restore-db.mts`.

Off-Vercel automation can trigger a run by sending `BACKUP_CRON_SECRET` as the
`x-cron-secret` header to `/api/backup`.

## Development checks

`npm run check` runs the in-memory check scripts, no database, no network,
nothing written anywhere. Each guards one area:

| Script | Guards |
|--------|--------|
| `check-access` | Auth allowlist: first-run bootstrap, fail-closed sign-in, break-glass admin, sign-in domain, and view/edit rights. |
| `check-financials` | The cash-basis statement ties (assets = liabilities + net assets, net-asset and cash rollforwards, functional total = total expenses, program grid, monthly glance). |
| `check-calendar` | Content Calendar geometry: year start, quarter tiling, positioning, stream style. |
| `check-streams` | Content Calendar per-project streams. |
| `check-settings` | Runtime settings store + env resolution (DB over env, clearing falls back to env, unknown keys rejected). |
| `check-ai-provider` | Anthropic and OpenAI request formatting, tool calls, images, and PDFs. |
| `check-widgets` | Saved dashboard layouts reject stale IDs, duplicates, and invalid geometry. |
| `check-avatar` | Member avatar rules (pick round-trips, sign-in doesn't clobber it, junk rejected, defaults). |
| `check-backup` | Backups discover every table, carry indexes, round-trip wide values, and refuse a non-backup file. |
| `check-gusto` | The Gusto payroll receipt matcher. |

Run `npm run check` before touching statement math (`check-financials`) or
access logic (`check-access`).
