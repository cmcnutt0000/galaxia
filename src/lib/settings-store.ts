/**
 * Runtime settings store - server-only.
 *
 * Integration secrets and config (see `settings-schema.ts`) live in the
 * `app_settings` table so they can be set from Admin → Integrations instead of
 * only through environment variables. `env.ts` reads through the synchronous
 * cache here, so once a value is saved the whole app picks it up without a
 * redeploy.
 *
 * Resolution order (in `env.ts`): saved DB value → environment variable →
 * built-in default.
 *
 * Never import this from a "use client" component - it talks to the database
 * directly. The client uses `/api/admin/settings` (admin-only).
 */

import { getDb } from "./db";
import { isSettingKey } from "./settings-schema";

const CACHE_TTL_MS = 30_000;

let cache = new Map<string, string>();
let loadedAt = 0;
let inflight: Promise<void> | null = null;
let tableReady = false;

async function ensureTable(): Promise<void> {
  if (tableReady) return;
  await getDb().execute({
    sql: `CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    args: [],
  });
  tableReady = true;
}

async function loadFromDb(): Promise<void> {
  await ensureTable();
  const { rows } = await getDb().execute({ sql: "SELECT key, value FROM app_settings", args: [] });
  const next = new Map<string, string>();
  for (const r of rows as unknown as Array<{ key: string; value: string }>) {
    next.set(r.key, r.value);
  }
  cache = next;
  loadedAt = Date.now();
}

/** Load settings if never loaded or the cache is older than the TTL. Deduped. */
export async function ensureSettings(): Promise<void> {
  if (loadedAt && Date.now() - loadedAt < CACHE_TTL_MS) return;
  if (inflight) return inflight;
  inflight = loadFromDb().finally(() => {
    inflight = null;
  });
  return inflight;
}

/** Force a reload now (called after a write so the change is visible at once). */
export async function refreshSettings(): Promise<void> {
  await loadFromDb();
}

/**
 * Synchronous best-effort read of the cache. Returns undefined when the cache
 * is cold (first request after boot) - callers fall back to process.env. A
 * cold read kicks off a background load so the next read is warm.
 */
export function settingsCacheGet(key: string): string | undefined {
  if (!loadedAt) void ensureSettings().catch(() => {});
  return cache.get(key);
}

/** Full settings object (loads first). Server-only. */
export async function getAllSettings(): Promise<Record<string, string>> {
  await ensureSettings();
  return Object.fromEntries(cache.entries());
}

/**
 * One setting value, resolving a saved value before the matching environment
 * variable. This keeps direct settings-store callers consistent with env.ts.
 */
export async function getSetting(key: string): Promise<string | null> {
  await ensureSettings();
  return cache.get(key) ?? process.env[key] ?? null;
}

/**
 * Upsert a setting, or delete it when the value is empty. Only keys in the
 * schema are accepted. Refreshes the cache before returning.
 */
export async function setSetting(key: string, value: string): Promise<void> {
  if (!isSettingKey(key)) throw new Error(`Unknown setting: ${key}`);
  await ensureTable();
  const trimmed = value.trim();
  if (trimmed === "") {
    await getDb().execute({ sql: "DELETE FROM app_settings WHERE key = ?", args: [key] });
  } else {
    await getDb().execute({
      sql: `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      args: [key, trimmed, new Date().toISOString()],
    });
  }
  await refreshSettings();
}

// Warm the cache in the background at module load so `env.ts` getters resolve
// DB values on the first real request where possible. Best-effort; a failure
// (e.g. no database configured yet) just leaves the cache cold and env-only.
void ensureSettings().catch(() => {});
