# Galaxia

Galaxia is an open-source organization hub for small teams and nonprofits. It helps a small team manage their daily work in one place. Instead of using many separate tools for tasks, notes, newsletters, analytics, and finances, a small team can use one self-hosted app.

The app uses many open-source tools that are put together into one dashboard.

> **Status: pre-release (v0.x).** Galaxia started as the internal dashboard of a small education nonprofit and is now becoming a product that any small team can use. There may be rough edges and changes as the setup and configuration are finished.

## What it does

Each tab is a focused tool:

- **Projects and tasks:** a Gantt timeline and task board for planning work.
- **Content calendar:** schedule posts and campaigns across channels.
- **Notes and wiki:** meeting notes and a living knowledge base, edited together in real time.
- **Whiteboard:** a shared canvas for sketching and diagramming.
- **Contacts:** a lightweight CRM for the people and organizations you work with.
- **Newsletter:** build and preview email newsletters section by section.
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

**Full setup (real Google sign-in, integrations, companion services, and deploying) is in [`docs/SETUP.md`](docs/SETUP.md).**

### Minimum configuration

To sign in with Google you need OAuth credentials and a secret; everything else can be added later from the Admin panel. See [`.env.example`](.env.example) for the full list and comments.

## Setup and data

Only two things are required to run it: a database and a way to sign in. Every integration (AI features, Google Sheets and Drive, GitHub, analytics) is optional and gets set up inside the app, from the Admin panel, with no redeploy. A tab whose integration is not configured shows a setup card instead of an error, so a half-finished install is still usable.

It is self-hosted and runs on your own database, so the data stays with you. The finance module never becomes a second book of record: the Google Sheet you already keep stays the source of truth, and the app is only the reporting layer over it.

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
- **AI:** the Anthropic API for chat and summaries, Deepgram for note transcription
- **Analytics:** PostHog
- **PDF and print:** Puppeteer with a headless Chromium, for the finance statements and receipts
- **Storage and images:** Vercel Blob, sharp
- **Integrations:** Google Sheets and Drive, the GitHub API
- **Companion service:** an Express preview server (in `preview-server/`) that powers the Website/Staging tab
- **Deploy:** Vercel

## License

Released under the [MIT license](LICENSE).
