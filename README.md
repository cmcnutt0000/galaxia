# Galaxia

Galaxia is an open-source organization hub for small teams and nonprofits. It helps a small team manage their daily work in one place. Instead of using many separate tools for tasks, notes, newsletters, analytics, and finances, a small team can use one self-hosted app.

The app uses many open-source tools that are put together into one dashboard.

> **Status: pre-release (v0.x).** Galaxia is under active development. There may be rough edges and changes as setup and configuration are refined.

## What it does

Each tab is a focused tool:

- **Projects and tasks:** a Gantt timeline and task board for planning work.
- **Content calendar:** schedule posts and campaigns across channels.
- **Notes and wiki:** meeting notes and a living knowledge base, edited together in real time.
- **Whiteboard:** a shared canvas for sketching and diagramming.
- **Contacts:** a lightweight CRM for the people and organizations you work with.
- **Newsletter Queue:** collect ideas and links for the next issue, then archive the queue when it is sent.
- **Analytics:** site traffic and survey results in one view.
- **Finance:** turn a Google Sheet you already keep into printable, cash-basis nonprofit statements, a budget, and a receipts-to-ledger reconciliation.

Which tabs a person sees and whether they can edit or only read a tab is set per member in an Admin panel.

## Quick start

```bash
npm install
cp .env.example .env.local
```

Set three things in `.env.local` to explore locally without Google OAuth:

```bash
# Generate the secret in a shell and paste the output. `.env.local` does NOT
# run commands, so a literal $(…) here would become a fixed, known secret:
#   openssl rand -base64 32
AUTH_SECRET=paste-a-random-32-byte-string-here
TURSO_DATABASE_URL=file:galaxia-dev.db   # persistent local DB
DEV_AUTH_BYPASS=true                     # adds a one-click "Dev sign-in"
```

```bash
npm run dev
```

Open http://localhost:3000 and click **Dev sign-in (local admin)**. On first run the database is seeded with a small sample (including a Social Media project whose Content Calendar is pre-populated). The dev bypass is development-only and can never activate in a production build.

**Full setup, including deployment and companion services, is in [`docs/SETUP.md`](docs/SETUP.md).**

## Configuration overview

On a new installation, admins see a **Setup Wizard** tab. It writes branding, integration keys, Google service-account details, and spreadsheet IDs to the same settings used by **Admin > Appearance & integrations**. Every step can be skipped. The wizard tells you where to finish that work later, and the tab disappears after you finalize setup.

The database and sign-in settings must exist before the app can open. Put these in `.env.local` during local development or in your host's environment settings for a deployed app:

| Key | How to get it |
| --- | --- |
| `AUTH_SECRET` | Generate a random value with `openssl rand -base64 32`. |
| `TURSO_DATABASE_URL` | Create a Turso database, or use a local `file:` URL while developing. |
| `TURSO_AUTH_TOKEN` | Copy the database token from Turso. A local `file:` database does not need one. |
| `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` | Create a Google OAuth Web application using the steps below. |

### Google sign-in and user access

Google user access powers sign-in, Calendar, and Gmail. It is separate from the service account used for Sheets and Drive.

1. Create or select a project in [Google Cloud Console](https://console.cloud.google.com/).
2. Configure the OAuth consent screen.
3. Enable the Gmail API and Google Calendar API.
4. Create an OAuth client with the **Web application** type.
5. Add `http://localhost:3000/api/auth/callback/google` as an authorized redirect URI for local use. Add `https://YOUR-DOMAIN/api/auth/callback/google` for production.
6. Save the client ID as `GOOGLE_CLIENT_ID` and the client secret as `GOOGLE_CLIENT_SECRET`, then restart or redeploy the app.
7. Sign in with Google and approve the requested Calendar and Gmail permissions. The first approved account becomes an admin on a fresh installation.

To limit sign-in to one Google Workspace domain, set `ALLOWED_DOMAIN` in the Setup Wizard or under **Admin > Appearance & integrations > Access**. Add team members and choose their visible and editable tabs under **Admin > Users & access**.

### Google Sheets and Drive

Finance reports, receipt folders, backups, and the optional access spreadsheet use a Google service account.

1. In Google Cloud, enable the Google Sheets API and Google Drive API.
2. Create a service account under **IAM & Admin > Service Accounts**.
3. Create a JSON key for it. Keep this file private.
4. Copy `client_email` into **Google service account email** and `private_key` into **Google service account private key** in the Setup Wizard or Admin.
5. Create the spreadsheets and Drive folders you want Galaxia to use. Share each one with the service-account email as an editor.
6. Copy each resource ID from its URL into the matching Admin field. The budget and access spreadsheets should start blank.
7. Use the Setup Wizard template buttons, **Budget > Generate template**, or **Admin > Users & access > Sync from Google Sheet** to create the required tabs.

### GitHub review and website editing

The Review and Website tabs use a GitHub token to read files, create branches and commits, open pull requests, submit reviews, and merge approved work.

1. In GitHub, open **Settings > Developer settings > Personal access tokens > Fine-grained tokens**.
2. Limit repository access to the site repository Galaxia will manage.
3. Grant **Contents: Read and write**, **Pull requests: Read and write**, and **Metadata: Read-only** permissions.
4. Create the token and save it immediately. GitHub shows it only once.
5. In the Setup Wizard or **Admin > Appearance & integrations > Site & Staging**, set `GITHUB_TOKEN`, `GITHUB_OWNER`, `GITHUB_REPO`, and `GITHUB_DEFAULT_BRANCH`.
6. Click **Test** next to the token. Add the preview-server and Vercel values in the same Admin section only if you want local content previews or Vercel deployment status.

### Optional service keys

Each optional service can be configured independently in the Setup Wizard or Admin:

- `AI_PROVIDER` and `AI_API_KEY` configure chat, summaries, vision, PDF reading, and tool use. Choose Anthropic or ChatGPT (OpenAI). Galaxia selects the models and API endpoint for you. You can instead set exactly one of `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`, and Galaxia will detect the provider.
- `DEEPGRAM_API_KEY` enables live transcription in Notes.
- `POSTHOG_PERSONAL_API_KEY`, `POSTHOG_PROJECT_ID`, and `POSTHOG_HOST` enable analytics reporting.
- `VERCEL_TOKEN`, `VERCEL_TEAM_ID`, and `VERCEL_PROJECT_ID` show deployment status for pull-request previews.
- `YJS_WS_URL` enables live collaboration and presence. Without it, Notes, Wiki, and Whiteboard still work for one person at a time.

See [`.env.example`](.env.example) for every supported variable and [`docs/SETUP.md`](docs/SETUP.md) for deployment and companion-service details.

The AI tools use one provider-neutral JSON Schema definition. Galaxia converts that definition and the conversation history into Anthropic Messages or OpenAI Chat Completions at the network boundary. Existing `ANTHROPIC_API_KEY` and `OPENAI_API_KEY` environment variables remain valid fallbacks. An OpenAI API key is separate from a ChatGPT subscription.

## Setup and data

Only two things are required to run it: a database and a way to sign in. Every integration (AI features, Google Sheets and Drive, GitHub, analytics) is optional and gets set up inside the app, from the Admin panel, with no redeploy. A tab whose integration is not configured shows a setup card instead of an error, so a half-finished install is still usable.

It is self-hosted and runs on your own database, so the data stays with you. The finance module never becomes a second book of record: the Google Sheet you already keep stays the source of truth, and the app is only the reporting layer over it.

The Whiteboard uses the open-source Excalidraw package embedded in Galaxia. It is a built-in feature, not a connection to an Excalidraw account. Board data is stored in Galaxia's database, and optional live collaboration uses your configured Yjs server.

## What's in the box

- **`/`**: the Next.js dashboard app (this repo root).
- **`preview-server/`**: an optional companion service (Express, with a Dockerfile) that powers the Website/Staging tab. It manages a dev server for a site repo you're editing and serves it back to Galaxia for preview. See [`preview-server/`](preview-server) for setup.

## Stack

- **Framework:** Next.js 16 (App Router), React 19, TypeScript
- **Database:** Turso (libSQL)
- **Auth:** NextAuth (Auth.js) with Google OAuth, restricted by domain
- **UI:** Tailwind CSS v4, Radix UI and shadcn/ui, Kibo UI, Lucide icons, Sonner for toasts
- **Tables:** TanStack Table and TanStack Virtual
- **Real-time editing:** Yjs over a y-websocket server, with TipTap for notes and the wiki
- **Whiteboard:** Excalidraw
- **Charts:** Recharts
- **Drag and drop:** dnd-kit
- **AI:** Anthropic or ChatGPT through the OpenAI API; Deepgram for note transcription
- **Analytics:** PostHog
- **PDF and print:** Puppeteer with a headless Chromium, for the finance statements and receipts
- **Storage and images:** Vercel Blob, sharp
- **Integrations:** Google Sheets and Drive, the GitHub API
- **Companion service:** an Express preview server (in `preview-server/`) that powers the Website/Staging tab
- **Deploy:** Vercel

## License

Released under the [MIT license](LICENSE).
