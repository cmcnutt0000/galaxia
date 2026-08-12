/**
 * Galaxia access control — server-only.
 *
 * `hud_users` is the allowlist: signing in with an allowed-domain
 * Google account is NOT enough — the email must also have a row here (added by
 * an admin in the Admin tab). Each row carries a role and the set of views the
 * user can open. Admins implicitly get every view plus the Admin tab.
 *
 * Never import from "use client" components — go through /api/admin/users.
 */

import { getDb } from "./db";
import { env } from "./env";
import { ALL_MANAGEABLE_VIEW_IDS, type ViewMode } from "@/types/views";

export type HudRole = "admin" | "member";

export interface HudUser {
  email: string;
  name: string;
  role: HudRole;
  /** views the user may open. */
  allowedViews: ViewMode[];
  /** subset of allowedViews the user may also edit (write). admins edit all. */
  editableViews: ViewMode[];
  createdAt: string;
  updatedAt: string;
}

/**
 * The Google Workspace domain sign-in is restricted to, from Admin →
 * Integrations (or the ALLOWED_DOMAIN env var). Blank means any Google account
 * is allowed in — the hud_users allowlist is then the only gate.
 */
export function allowedDomain(): string {
  return env.ALLOWED_DOMAIN.trim().toLowerCase();
}

// ---------------------------------------------------------------------------
// Table
// ---------------------------------------------------------------------------

let ensured = false;

async function ensureTable(): Promise<void> {
  if (ensured) return;
  const db = getDb();

  await db.execute({
    sql: `CREATE TABLE IF NOT EXISTS hud_users (
      email TEXT PRIMARY KEY,
      name TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL DEFAULT 'member',
      allowed_views TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    args: [],
  });

  // Per-view edit rights (2026-08). `editable_views` is the subset of
  // `allowed_views` a member may write, not just open. When the column is first
  // added, backfill it to equal allowed_views so existing members keep the
  // pre-feature behavior (a granted tab was fully editable); the backfill runs
  // only on the ALTER that creates the column, never again, so a deliberately
  // view-only grant is not clobbered on a later boot.
  try {
    await db.execute({
      sql: `ALTER TABLE hud_users ADD COLUMN editable_views TEXT NOT NULL DEFAULT '[]'`,
      args: [],
    });
    await db.execute({ sql: `UPDATE hud_users SET editable_views = allowed_views`, args: [] });
  } catch {
    // column already exists — nothing to migrate
  }

  // No users are seeded: on a fresh install the first person to sign in becomes
  // the admin (see getOrBootstrapUser). Everyone after that is added by an admin
  // in the Admin tab.

  // Migration (2026-07): "dashboard" used to be always-on and absent from
  // allowed_views. Rows that had every OTHER manageable view (i.e. the seeded
  // full-access team) get it added; targeted grants stay exactly as chosen.
  const nonDashboard = ALL_MANAGEABLE_VIEW_IDS.filter((v) => v !== "dashboard");
  const { rows: allRows } = await db.execute({ sql: "SELECT email, allowed_views FROM hud_users", args: [] });
  for (const row of allRows) {
    let views: string[] = [];
    try {
      const parsed = JSON.parse(String((row as Record<string, unknown>).allowed_views || "[]"));
      if (Array.isArray(parsed)) views = parsed;
    } catch {
      continue;
    }
    if (!views.includes("dashboard") && nonDashboard.every((v) => views.includes(v))) {
      await db.execute({
        sql: "UPDATE hud_users SET allowed_views = ?, updated_at = datetime('now') WHERE email = ?",
        args: [JSON.stringify([...views, "dashboard"]), String((row as Record<string, unknown>).email)],
      });
    }
  }

  ensured = true;
}

// ---------------------------------------------------------------------------
// Row mapping + small read cache (auth + API guards hit this on every request)
// ---------------------------------------------------------------------------

function parseViews(raw: unknown): ViewMode[] {
  try {
    const parsed = JSON.parse(String(raw || "[]"));
    return Array.isArray(parsed) ? (parsed as ViewMode[]) : [];
  } catch {
    // corrupt JSON → treat as none
    return [];
  }
}

function rowToUser(row: Record<string, unknown>): HudUser {
  const allowed = parseViews(row.allowed_views);
  // editable can only be a subset of allowed; intersect defensively so a stale
  // grant can never let someone edit a view they can't even open.
  const editable = parseViews(row.editable_views).filter((v) => allowed.includes(v));
  return {
    email: String(row.email),
    name: String(row.name || ""),
    role: row.role === "admin" ? "admin" : "member",
    allowedViews: allowed,
    editableViews: editable,
    createdAt: String(row.created_at || ""),
    updatedAt: String(row.updated_at || ""),
  };
}

const CACHE_TTL_MS = 30_000;
const cache = new Map<string, { user: HudUser | null; at: number }>();

function invalidate(email?: string) {
  if (email) cache.delete(email.toLowerCase());
  else cache.clear();
}

export async function getHudUser(email: string): Promise<HudUser | null> {
  const key = email.trim().toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.user;

  await ensureTable();
  const db = getDb();
  const { rows } = await db.execute({
    sql: "SELECT * FROM hud_users WHERE lower(email) = ?",
    args: [key],
  });
  const user = rows.length ? rowToUser(rows[0] as Record<string, unknown>) : null;
  cache.set(key, { user, at: Date.now() });
  return user;
}

/** How many users are in the allowlist. Used to detect a fresh install. */
export async function countHudUsers(): Promise<number> {
  await ensureTable();
  const { rows } = await getDb().execute({
    sql: "SELECT COUNT(*) as cnt FROM hud_users",
    args: [],
  });
  return Number((rows[0] as Record<string, unknown>).cnt) || 0;
}

/**
 * Resolve the signing-in user, bootstrapping the very first one as admin.
 *
 * On a fresh install the allowlist is empty, so nobody could ever sign in. The
 * first Google account that clears the domain check is made an admin with every
 * view; from then on the allowlist is authoritative and this just reads it.
 */
export async function getOrBootstrapUser(
  email: string,
  name?: string
): Promise<HudUser | null> {
  const existing = await getHudUser(email);
  if (existing) return existing;
  if ((await countHudUsers()) > 0) return null;
  // First-run bootstrap is only safe when a sign-in domain decides who can be
  // first. With a blank ALLOWED_DOMAIN (any Google account), auto-promoting the
  // first sign-in to admin means a fresh public deploy is claimable by whoever
  // loads /login first. Refuse; the operator seeds the first admin by setting a
  // domain or via the EMERGENCY_ADMIN_EMAIL escape hatch (handled in auth.ts).
  if (!allowedDomain()) return null;
  return addHudUser({
    email,
    name,
    role: "admin",
    allowedViews: [...ALL_MANAGEABLE_VIEW_IDS],
  });
}

/**
 * Upsert an email as an admin with every view (idempotent; promotes an
 * existing member to admin). Used by the break-glass EMERGENCY_ADMIN_EMAIL
 * path so that account can always get in and manage the allowlist.
 */
export async function ensureAdminUser(email: string, name?: string): Promise<void> {
  const key = email.trim().toLowerCase();
  await ensureTable();
  const allViews = JSON.stringify(ALL_MANAGEABLE_VIEW_IDS);
  await getDb().execute({
    sql: `INSERT INTO hud_users (email, name, role, allowed_views) VALUES (?, ?, 'admin', ?)
          ON CONFLICT(email) DO UPDATE SET role = 'admin',
            allowed_views = excluded.allowed_views, updated_at = datetime('now')`,
    args: [key, name?.trim() || "", allViews],
  });
  invalidate(key);
}

/** True when the user may open the given view. */
export function canAccessView(user: HudUser, view: ViewMode): boolean {
  if (user.role === "admin") return true;
  if (view === "admin") return false;
  return user.allowedViews.includes(view);
}

/** True when the user may edit (write to) the given view. Admins always can. */
export function canEditView(user: HudUser, view: ViewMode): boolean {
  if (user.role === "admin") return true;
  if (view === "admin") return false;
  return user.editableViews.includes(view);
}

// ---------------------------------------------------------------------------
// Admin CRUD
// ---------------------------------------------------------------------------

export async function listHudUsers(): Promise<HudUser[]> {
  await ensureTable();
  const db = getDb();
  const { rows } = await db.execute({
    sql: "SELECT * FROM hud_users ORDER BY role = 'admin' DESC, lower(name), lower(email)",
    args: [],
  });
  return rows.map((r) => rowToUser(r as Record<string, unknown>));
}

export async function addHudUser(input: {
  email: string;
  name?: string;
  role?: HudRole;
  allowedViews?: ViewMode[];
  editableViews?: ViewMode[];
}): Promise<HudUser> {
  const email = input.email.trim().toLowerCase();
  const domain = allowedDomain();
  if (domain && !email.endsWith(`@${domain}`)) {
    throw new Error(`Email must be @${domain}`);
  }
  await ensureTable();
  const db = getDb();
  const views = (input.allowedViews || []).filter((v) =>
    ALL_MANAGEABLE_VIEW_IDS.includes(v)
  );
  // editable defaults to all granted views (a grant is editable unless the admin
  // makes it view-only), and can never exceed what's allowed.
  const editable = (input.editableViews ?? views).filter((v) => views.includes(v));
  await db.execute({
    sql: `INSERT INTO hud_users (email, name, role, allowed_views, editable_views) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(email) DO NOTHING`,
    args: [
      email,
      input.name?.trim() || "",
      input.role === "admin" ? "admin" : "member",
      JSON.stringify(views),
      JSON.stringify(editable),
    ],
  });
  invalidate(email);
  const user = await getHudUser(email);
  if (!user) throw new Error("Failed to create user");
  return user;
}

export async function updateHudUser(
  email: string,
  patch: { name?: string; role?: HudRole; allowedViews?: ViewMode[]; editableViews?: ViewMode[] }
): Promise<HudUser | null> {
  await ensureTable();
  const db = getDb();
  const key = email.trim().toLowerCase();
  const current = await getHudUser(key);

  const sets: string[] = ["updated_at = datetime('now')"];
  const args: (string | null)[] = [];
  if (patch.name !== undefined) {
    sets.push("name = ?");
    args.push(patch.name.trim());
  }
  if (patch.role !== undefined) {
    sets.push("role = ?");
    args.push(patch.role === "admin" ? "admin" : "member");
  }

  // Keep the invariant editable ⊆ allowed. If either list is touched, recompute
  // both against the resulting allowed set — so narrowing access also drops the
  // matching edit rights, and no write can leave an orphaned edit grant.
  if (patch.allowedViews !== undefined || patch.editableViews !== undefined) {
    const allowed = (patch.allowedViews ?? current?.allowedViews ?? []).filter((v) =>
      ALL_MANAGEABLE_VIEW_IDS.includes(v)
    );
    const editable = (patch.editableViews ?? current?.editableViews ?? []).filter((v) =>
      allowed.includes(v)
    );
    sets.push("allowed_views = ?", "editable_views = ?");
    args.push(JSON.stringify(allowed), JSON.stringify(editable));
  }

  args.push(key);
  await db.execute({
    sql: `UPDATE hud_users SET ${sets.join(", ")} WHERE lower(email) = ?`,
    args,
  });
  invalidate(key);
  return getHudUser(key);
}

export async function removeHudUser(email: string): Promise<void> {
  await ensureTable();
  const db = getDb();
  await db.execute({
    sql: "DELETE FROM hud_users WHERE lower(email) = ?",
    args: [email.trim().toLowerCase()],
  });
  invalidate(email);
}
