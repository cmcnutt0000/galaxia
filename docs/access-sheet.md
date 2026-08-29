# Access Google Sheet template

Galaxia can keep its user allowlist in sync with a Google Sheet, so who-can-see-what is managed in one place your whole team can read. This doc is the template: the tabs and layout the sync expects. As with the [budget sheet](ledger-template.md), the app is the reporting layer - the **sheet is the source of truth** for members.

You don't build this by hand: Galaxia **generates it for you** (see Setup), seeded with your current access so it starts as a faithful mirror.

---

## How it maps

Each **tab** is a Galaxia section. Everyone whose email appears on a tab may open that section.

| A tab named… | grants… |
|--------------|---------|
| `Dashboard`, `Gantt`, `Notes`, `Whiteboard`, `Contacts` | those tabs |
| `Newsletter Queue`, `Analytics`, `Wiki` | those tabs |
| `Budget`, `Paperwork`, `Receipts`, `Website`, `Review` | those tabs |

Tab names match a section's **label or id**, case-insensitively. A tab that names no section (e.g. the `Read me first` instructions tab) is ignored.

### The rules

- **Listed under a tab** → the person gets that section.
- **Removed from a tab** → that section is revoked.
- **Gone from every tab** → the person is removed from Galaxia entirely.
- **New email** → added as a **member, view-only** (edit rights stay manual in Admin → Users).
- **Admins are never touched.** An admin email in the sheet is left exactly as-is. Admin membership is managed only inside Galaxia.

Each section tab is just a column of emails (a header row and a name column are fine - the sync reads emails from anywhere on the tab).

---

## Applying changes

Nothing is written to Galaxia until it's applied, and it never surprises you:

- **Preview → Apply.** In **Admin → Users → Sync from Google Sheet**, an admin previews the exact diff (who's added, changed, removed) and clicks **Apply**.
- **Scheduled sync (needs a cron).** `vercel.json` ships a daily cron that hits `POST /api/admin/access-sync`, so on Vercel this runs automatically. On other hosts, schedule your own job against that endpoint with an `x-cron-secret: <ACCESS_SYNC_CRON_SECRET>` header. Without a cron, syncs only happen when an admin applies them.
- **Safety.** A sheet that reads empty or has no recognized tabs is refused rather than treated as "remove everyone," and the automatic run additionally bails if it would revoke an implausible share of members (a human applying from the preview can still do it).

---

## Setup

1. **Create a blank Google Sheet** in your own Drive.
2. **Share it with the service account** (`GOOGLE_SERVICE_ACCOUNT_EMAIL`, shown in Admin → Users) as **Editor** - the generator writes the tabs into it.
3. **Paste the sheet id** (the long string in its URL) into **Admin → Integrations → Access → Access sheet ID** and save.
4. **Generate template** in **Admin → Users** to create the section tabs, seeded with current access.
5. Edit the sheet, then **Preview → Apply** - or let the daily sync handle it.
