/**
 * Whole-database backup and restore for Galaxia's Turso (libSQL) database.
 *
 * The Turso database is the only copy of everything the team types into the
 * Galaxia - tasks, notes, wiki, contacts, calendar dates, avatars,
 * settings. The budget sheet is the book of record for money and the sites are
 * in git, but nothing else here exists anywhere else.
 *
 * **Tables are discovered, never listed.** `dumpDatabase()` reads
 * `sqlite_master` at run time, so a table added to `db.ts` next month is in the
 * next night's backup without anyone remembering to add it here. A hand-kept
 * list is a list that silently goes stale, and the failure only shows up on the
 * day you need the backup.
 *
 * The dump carries the schema (tables, indexes, triggers, views) alongside the
 * rows, so a restore rebuilds an empty database rather than needing `migrate()`
 * to have been run first at a matching revision.
 *
 * Server-only.
 */

import { createClient, type Client, type InArgs, type InValue } from "@libsql/client";
import { getDb } from "@/lib/db";

/** Bumped only if the envelope shape changes incompatibly. */
export const BACKUP_FORMAT = 1;

/** Rows read per query. Keeps one big table from being a single huge response. */
const PAGE_SIZE = 5_000;

/** A `sqlite_master` entry - the DDL needed to rebuild one schema object. */
export interface SchemaObject {
  name: string;
  type: "table" | "index" | "trigger" | "view";
  tableName: string;
  sql: string;
}

export interface BackupTable {
  name: string;
  rowCount: number;
  /** Column order as returned by the driver, so rows stay compact and ordered. */
  columns: string[];
  rows: unknown[][];
}

export interface BackupFile {
  format: number;
  generatedAt: string;
  /** Host only - never the auth token. */
  database: string;
  tableCount: number;
  rowCount: number;
  schema: SchemaObject[];
  tables: BackupTable[];
}

/**
 * Internal bookkeeping tables that belong to SQLite or libSQL rather than to
 * us. Restoring these would fight the engine that owns them.
 */
function isInternal(name: string): boolean {
  return name.startsWith("sqlite_") || name.startsWith("libsql_") || name.startsWith("_litestream");
}

/**
 * A connection for reading a backup, separate from the app's.
 *
 * The shared client runs in the driver's default integer mode, which *throws*
 * on any integer too large for a JS number rather than returning it. That is a
 * reasonable default for app code and an unacceptable one for a backup: a
 * single oversized id would fail the whole dump. Reading in `bigint` mode means
 * the dump can carry anything the database can hold.
 *
 * Falls back to the shared in-memory client when Turso isn't configured, since
 * each `:memory:` connection would otherwise be its own empty database.
 */
export function backupDb(): Client {
  const url = process.env.TURSO_DATABASE_URL?.trim();
  const authToken = process.env.TURSO_AUTH_TOKEN?.trim();
  if (!url || !authToken) return getDb();
  return createClient({ url, authToken, intMode: "bigint" });
}

/**
 * Values the driver hands back that JSON can't represent on its own. Both are
 * tagged rather than coerced, so a restore puts back what was there instead of
 * a lossy stand-in.
 *
 * In bigint mode every integer arrives as a BigInt, so the ones that fit a JS
 * number are written as plain numbers - a backup someone may have to read by
 * eye at 2am shouldn't wrap every id in a tag to no purpose.
 */
function encodeValue(v: unknown): unknown {
  if (v === null || v === undefined) return null;
  if (typeof v === "bigint") {
    return v >= BigInt(Number.MIN_SAFE_INTEGER) && v <= BigInt(Number.MAX_SAFE_INTEGER)
      ? Number(v)
      : { $bigint: v.toString() };
  }
  if (v instanceof Uint8Array) return { $blob: Buffer.from(v).toString("base64") };
  if (v instanceof ArrayBuffer) return { $blob: Buffer.from(new Uint8Array(v)).toString("base64") };
  return v;
}

function decodeValue(v: unknown): InValue {
  if (v === null || v === undefined) return null;
  if (typeof v === "object") {
    const tagged = v as { $bigint?: string; $blob?: string };
    if (typeof tagged.$bigint === "string") return BigInt(tagged.$bigint);
    if (typeof tagged.$blob === "string") return Buffer.from(tagged.$blob, "base64");
  }
  return v as InValue;
}

/** Host of the configured database, with any credentials stripped. */
function databaseLabel(): string {
  const url = process.env.TURSO_DATABASE_URL?.trim();
  if (!url) return "in-memory";
  try {
    return new URL(url).host;
  } catch {
    return "unknown";
  }
}

/** Every non-internal schema object, tables first. */
export async function readSchema(db: Client = backupDb()): Promise<SchemaObject[]> {
  const res = await db.execute(
    `SELECT name, type, tbl_name, sql FROM sqlite_master
      WHERE sql IS NOT NULL AND type IN ('table','index','trigger','view')
      ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'view' THEN 1 WHEN 'index' THEN 2 ELSE 3 END, name`
  );
  return res.rows
    .map((r) => ({
      name: String(r.name),
      type: String(r.type) as SchemaObject["type"],
      tableName: String(r.tbl_name),
      sql: String(r.sql),
    }))
    .filter((o) => !isInternal(o.name) && !isInternal(o.tableName));
}

/** Names of the tables a backup should cover, discovered from the database. */
export async function listTables(db: Client = backupDb()): Promise<string[]> {
  const schema = await readSchema(db);
  return schema.filter((o) => o.type === "table").map((o) => o.name);
}

/** Read one table in pages, returning column order and raw row tuples. */
async function dumpTable(db: Client, name: string): Promise<BackupTable> {
  const columns: string[] = [];
  const rows: unknown[][] = [];

  for (let offset = 0; ; offset += PAGE_SIZE) {
    // Table names come from sqlite_master, not from user input, but they are
    // still quoted so an odd name can't change the statement's shape.
    const page = await db.execute(
      `SELECT * FROM "${name.replace(/"/g, '""')}" LIMIT ${PAGE_SIZE} OFFSET ${offset}`
    );
    if (columns.length === 0) columns.push(...page.columns);
    for (const row of page.rows) {
      rows.push(columns.map((c) => encodeValue((row as Record<string, unknown>)[c])));
    }
    if (page.rows.length < PAGE_SIZE) break;
  }

  return { name, rowCount: rows.length, columns, rows };
}

/** Dump every table in the database into one self-describing envelope. */
export async function dumpDatabase(db: Client = backupDb()): Promise<BackupFile> {
  const schema = await readSchema(db);
  const tableNames = schema.filter((o) => o.type === "table").map((o) => o.name);

  const tables: BackupTable[] = [];
  for (const name of tableNames) {
    tables.push(await dumpTable(db, name));
  }

  return {
    format: BACKUP_FORMAT,
    generatedAt: new Date().toISOString(),
    database: databaseLabel(),
    tableCount: tables.length,
    rowCount: tables.reduce((n, t) => n + t.rowCount, 0),
    schema,
    tables,
  };
}

/** Reject anything that isn't a backup envelope before it touches a database. */
export function assertBackupFile(data: unknown): asserts data is BackupFile {
  const b = data as Partial<BackupFile>;
  if (!b || typeof b !== "object") throw new Error("Backup is not an object");
  if (b.format !== BACKUP_FORMAT) {
    throw new Error(`Unsupported backup format ${String(b.format)} (expected ${BACKUP_FORMAT})`);
  }
  if (!Array.isArray(b.tables) || !Array.isArray(b.schema)) {
    throw new Error("Backup is missing its schema or tables");
  }
}

export interface RestoreResult {
  tables: { name: string; rows: number }[];
  rowCount: number;
}

/**
 * Rebuild a database from a dump: create the schema, then insert every row.
 *
 * `replace` drops each table the backup carries before recreating it. Without
 * it, restoring onto a database that already has those tables fails rather
 * than silently merging two different states - a half-merged restore is worse
 * than a failed one.
 *
 * Intended for a fresh database. The CLI wrapper requires an explicit flag.
 */
export async function restoreDatabase(
  backup: BackupFile,
  opts: { db?: Client; replace?: boolean } = {}
): Promise<RestoreResult> {
  assertBackupFile(backup);
  const db = opts.db ?? getDb();

  if (opts.replace) {
    // Indexes and triggers go with their table; drop them first so recreating
    // the table doesn't collide with a leftover index of the same name.
    for (const obj of [...backup.schema].reverse()) {
      if (obj.type === "table") continue;
      await db.execute(`DROP ${obj.type.toUpperCase()} IF EXISTS "${obj.name}"`);
    }
    for (const t of backup.tables) {
      await db.execute(`DROP TABLE IF EXISTS "${t.name}"`);
    }
  }

  for (const obj of backup.schema) {
    await db.execute(obj.sql);
  }

  const result: RestoreResult = { tables: [], rowCount: 0 };
  for (const t of backup.tables) {
    if (t.rows.length > 0) {
      const cols = t.columns.map((c) => `"${c.replace(/"/g, '""')}"`).join(", ");
      const placeholders = t.columns.map(() => "?").join(", ");
      const sql = `INSERT INTO "${t.name}" (${cols}) VALUES (${placeholders})`;
      // Batched so a large table isn't one statement per network round trip.
      for (let i = 0; i < t.rows.length; i += 500) {
        const chunk = t.rows.slice(i, i + 500);
        await db.batch(
          chunk.map((row) => ({ sql, args: row.map(decodeValue) as InArgs })),
          "write"
        );
      }
    }
    result.tables.push({ name: t.name, rows: t.rows.length });
    result.rowCount += t.rows.length;
  }

  return result;
}

// ---------------------------------------------------------------------------
// Naming and retention
// ---------------------------------------------------------------------------

const NAME_RE = /^hud-backup-(\d{4}-\d{2}-\d{2})T(\d{2})(\d{2})(\d{2})Z\.json\.gz$/;

/** `hud-backup-2026-08-09T031500Z.json.gz` - sorts chronologically by name. */
export function backupFileName(at: Date): string {
  const iso = at.toISOString();
  return `hud-backup-${iso.slice(0, 10)}T${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}Z.json.gz`;
}

/** The UTC date a backup file name encodes, or null if it isn't one of ours. */
export function backupDate(fileName: string): Date | null {
  const m = NAME_RE.exec(fileName);
  if (!m) return null;
  const d = new Date(`${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export interface RetentionRule {
  /** Keep every backup this many days back. */
  dailyDays: number;
  /** Keep Sunday backups this many days back. */
  weeklyDays: number;
  /** Keep first-of-month backups this many days back. */
  monthlyDays: number;
}

export const DEFAULT_RETENTION: RetentionRule = {
  dailyDays: 14,
  weeklyDays: 56, // 8 weeks
  monthlyDays: 730, // 2 years
};

const DAY_MS = 86_400_000;

/**
 * Decide which backup files to delete, given every file currently stored.
 *
 * Two passes: within a single UTC day only the newest run survives (a manual
 * run shouldn't cost a day of history), then the surviving days thin out with
 * age - everything for two weeks, Sundays for two months, first-of-month for
 * two years.
 *
 * Pure, so the policy is testable without touching Drive. Files whose names
 * aren't ours are never returned - this only ever deletes its own output.
 */
export function selectExpired(
  files: { id: string; name: string }[],
  now: Date,
  rule: RetentionRule = DEFAULT_RETENTION
): { id: string; name: string; reason: string }[] {
  const dated = files
    .map((f) => ({ ...f, at: backupDate(f.name) }))
    .filter((f): f is { id: string; name: string; at: Date } => f.at !== null);

  // Newest run per UTC day wins; the rest are same-day duplicates.
  const newestPerDay = new Map<string, { id: string; name: string; at: Date }>();
  for (const f of dated) {
    const day = f.name.slice(11, 21);
    const held = newestPerDay.get(day);
    if (!held || f.at > held.at) newestPerDay.set(day, f);
  }

  const out: { id: string; name: string; reason: string }[] = [];
  const keptIds = new Set([...newestPerDay.values()].map((f) => f.id));

  // The newest backup is never deleted, however old it is. If the cron has
  // been failing for a month, the last good copy is the one thing that must
  // survive - an expiry rule that tidies it away has it exactly backwards.
  const newest = dated.reduce<{ id: string; at: Date } | null>(
    (best, f) => (!best || f.at > best.at ? f : best),
    null
  );

  for (const f of dated) {
    if (newest && f.id === newest.id) continue;
    if (!keptIds.has(f.id)) {
      out.push({ id: f.id, name: f.name, reason: "superseded by a later run the same day" });
      continue;
    }
    const ageDays = (now.getTime() - f.at.getTime()) / DAY_MS;
    if (ageDays <= rule.dailyDays) continue;
    if (f.at.getUTCDay() === 0 && ageDays <= rule.weeklyDays) continue;
    if (f.at.getUTCDate() === 1 && ageDays <= rule.monthlyDays) continue;
    out.push({ id: f.id, name: f.name, reason: `aged out at ${Math.floor(ageDays)} days` });
  }

  return out;
}
