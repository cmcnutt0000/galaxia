# Preview server

The service that supports the **Website/Staging** tab. It lets the app edit
a connected **Astro** site. It keeps a copy of your site repo, makes changes
to the files, and when you approve, opens a GitHub pull request with the
changes.

It's optional. The rest of the app works without it. You need it only if you
want to edit a website through the Staging tab.

## What it runs

- An **Express API** (`API_PORT`, default `3100`) that the app talks to. Every
  request uses `PREVIEW_SECRET` to authenticate.
- An **Astro dev server** (`ASTRO_PORT`, default `4321`) that shows a live
  preview of the repo in `REPO_PATH`.

## Requirements

- Node.js 20+ (or Docker).
- A clone of the Astro site repo you want to edit, in `./repo` (or point
  `REPO_PATH` elsewhere).
- A GitHub token with permission to push branches and open PRs on that repo.

## Configure

Copy `.env.example` if it exists, or set these directly:

| Variable | Default | Purpose |
|----------|---------|---------|
| `PREVIEW_SECRET` | `dev-secret` | Secret the app uses to authenticate. **Set a real one.** |
| `REPO_PATH` | `./repo` | Path to the site repo clone. |
| `API_PORT` | `3100` | Port for the API. |
| `ASTRO_PORT` | `4321` | Port for the Astro dev server. |
| `GITHUB_TOKEN` | (none) | PAT used to open PRs on approve. |
| `GITHUB_OWNER` | (none) | Repo owner. Required for PRs. |
| `GITHUB_REPO` | (none) | Repo name. Required for PRs. |
| `GITHUB_DEFAULT_BRANCH` | `main` | Base branch for PRs. |
| `GITHUB_WEBHOOK_SECRET` | (none) | Verifies GitHub webhook signatures (optional). |

## Run

Clone the site repo, then start the server.

```bash
git clone <your-astro-site-repo> repo
cd repo && npm install && cd ..

npm install
npm run build && npm start
```

Or with Docker:

```bash
GITHUB_TOKEN=... GITHUB_OWNER=... GITHUB_REPO=... PREVIEW_SECRET=... \
  docker compose up -d
```

## Connect it to the app

In the app, go to **Admin → Appearance & integrations → Site & Staging** and set:

- `PREVIEW_SERVER_URL`, where this server is reachable (e.g.
  `https://preview.example.com` or `http://your-host:3100`)
- `PREVIEW_SERVER_SECRET`, the same value as `PREVIEW_SECRET` here
- `PREVIEW_SITE_URL`, the Astro dev server URL for the preview iframe

The Staging tab will then edit the repo, show the live preview, and open a PR on
approve.

> **Assumption:** the staged site is an **Astro** project in a GitHub repo the
> token can push to. Other frameworks aren't supported yet.
