/**
 * Smoke check for database backups.
 *
 *   npx tsx scripts/check-backup.mts
 *
 * Runs with TURSO_* unset, so everything happens in the in-memory fallback
 * database — no network, nothing uploaded, nothing deleted. Asserts the things
 * a backup has to be true about:
 *
 *   · every table `db.ts` creates is discovered and dumped — the check that
 *     catches a new table being added without anyone thinking about backups
 *   · indexes come along, so a restore rebuilds a working database
 *   · a dump restores into an empty database with the same rows, including
 *     values JSON can't hold on its own (blobs, bigints)
 *   · restore refuses a file that isn't a backup
 *   · retention keeps the newest run per day, then thins by age, and never
 *     touches a file it didn't write
 */

import { readFileSync } from "fs";
import { createClient } from "@libsql/client";
import { migrate, getDb } from "../src/lib/db";
import {
  dumpDatabase,
  restoreDatabase,
  readSchema,
  listTables,
  backupFileName,
  backupDate,
  selectExpired,
  assertBackupFile,
  type BackupFile,
} from "../src/lib/backup";

if (process.env.TURSO_DATABASE_URL) {
  console.error("Refusing to run against a real database — unset TURSO_DATABASE_URL first.");
  process.exit(1);
}

let failures = 0;
function assert(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "  ok " : "FAIL "} ${name}${!ok && detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
}

// ---------------------------------------------------------------------------
// Coverage: what db.ts creates is what gets dumped
// ---------------------------------------------------------------------------

await migrate();
const db = getDb();

const source = readFileSync(new URL("../src/lib/db.ts", import.meta.url), "utf8");
const declared = new Set(
  [...source.matchAll(/CREATE TABLE IF NOT EXISTS\s+([a-z_][a-z0-9_]*)/gi)].map((m) => m[1])
);
const discovered = new Set(await listTables(db));

const missing = [...declared].filter((t) => !discovered.has(t));
assert(
  `every table in db.ts is discovered (${declared.size} declared)`,
  missing.length === 0,
  `not backed up: ${missing.join(", ")}`
);
assert("discovery finds no internal sqlite/libsql tables", [...discovered].every((t) => !t.startsWith("sqlite_") && !t.startsWith("libsql_")));

const schema = await readSchema(db);
assert(
  `indexes are captured (${schema.filter((o) => o.type === "index").length} found)`,
  schema.some((o) => o.type === "index")
);
assert("every schema object carries its DDL", schema.every((o) => o.sql.trim().length > 0));

// ---------------------------------------------------------------------------
// Roundtrip: dump → restore into an empty database → same data
// ---------------------------------------------------------------------------

await db.execute({
  sql: `INSERT INTO projects (id, name, identifier, color, leads) VALUES (?, ?, ?, ?, ?)`,
  args: ["p-check", "Backup Check", "BC", "#123456", JSON.stringify(["test@example.com"])],
});
await db.execute({
  sql: `INSERT INTO tasks (id, project_id, name, description) VALUES (?, ?, ?, ?)`,
  args: ["t-check", "p-check", "Quoted \"name\" and 'apostrophes'", "unicode: café — ✓"],
});

const dump = await dumpDatabase(db);
assert(`dump covers all ${discovered.size} tables`, dump.tableCount === discovered.size);
assert("dump counts its own rows", dump.rowCount === dump.tables.reduce((n, t) => n + t.rowCount, 0));
assert("dump records the database it came from", dump.database === "in-memory");

// A real restore target: a separate, completely empty database.
const target = createClient({ url: ":memory:" });
const result = await restoreDatabase(JSON.parse(JSON.stringify(dump)) as BackupFile, { db: target });
assert("restore reports the same row count", result.rowCount === dump.rowCount, `${result.rowCount} vs ${dump.rowCount}`);

const restoredTask = await target.execute(`SELECT name, description FROM tasks WHERE id = 't-check'`);
assert(
  "text survives quoting and unicode",
  restoredTask.rows[0]?.name === `Quoted "name" and 'apostrophes'` &&
    restoredTask.rows[0]?.description === "unicode: café — ✓"
);

const targetIndexes = await target.execute(
  `SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL`
);
assert("indexes exist on the restored database", Number(targetIndexes.rows[0]?.n) > 0);

// Restoring again without --replace must fail rather than silently double rows.
let doubled = false;
try {
  await restoreDatabase(dump, { db: target });
  doubled = true;
} catch {
  // expected — the tables already exist
}
assert("restoring onto an existing database refuses rather than merging", !doubled);

const replaced = await restoreDatabase(dump, { db: target, replace: true });
assert("--replace restores cleanly over itself", replaced.rowCount === dump.rowCount);

// ---------------------------------------------------------------------------
// Values JSON can't hold on its own
//
// Both ends run in bigint mode, the way `backupDb()` reads production. The
// default mode throws outright on an oversized integer, which is the reason
// backups get their own connection.
// ---------------------------------------------------------------------------

const wideSource = createClient({ url: ":memory:", intMode: "bigint" });
await wideSource.execute(`CREATE TABLE probe (id INTEGER PRIMARY KEY, bytes BLOB, big INTEGER, plain INTEGER)`);
await wideSource.execute({
  sql: `INSERT INTO probe (id, bytes, big, plain) VALUES (?, ?, ?, ?)`,
  args: [1, Buffer.from([0, 1, 2, 253, 254, 255]), BigInt("9007199254740993"), 42],
});

const wideDump = await dumpDatabase(wideSource);
const encodedRow = wideDump.tables.find((t) => t.name === "probe")!.rows[0];
assert("an in-range integer stays a plain JSON number", encodedRow[3] === 42);
assert(
  "an oversized integer is tagged rather than lost",
  (encodedRow[2] as { $bigint?: string })?.$bigint === "9007199254740993"
);

const wideTarget = createClient({ url: ":memory:", intMode: "bigint" });
await restoreDatabase(JSON.parse(JSON.stringify(wideDump)) as BackupFile, { db: wideTarget });
const probe = await wideTarget.execute(`SELECT bytes, big, plain FROM probe WHERE id = 1`);
// The driver hands BLOBs back as ArrayBuffer, not Uint8Array.
const bytes = probe.rows[0]?.bytes as unknown as ArrayBuffer;
assert(
  "blob bytes survive the roundtrip",
  bytes instanceof ArrayBuffer &&
    Buffer.from(new Uint8Array(bytes)).equals(Buffer.from([0, 1, 2, 253, 254, 255]))
);
assert("an oversized integer survives the roundtrip", String(probe.rows[0]?.big) === "9007199254740993");
assert("an in-range integer survives as itself", String(probe.rows[0]?.plain) === "42");

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

for (const [label, bad] of [
  ["null", null],
  ["a bare object", {}],
  ["a future format", { format: 99, schema: [], tables: [] }],
  ["a dump with no tables array", { format: 1, schema: [] }],
] as const) {
  let threw = false;
  try {
    assertBackupFile(bad);
  } catch {
    threw = true;
  }
  assert(`rejects ${label}`, threw);
}

// ---------------------------------------------------------------------------
// Naming and retention
// ---------------------------------------------------------------------------

const stamp = new Date("2026-08-09T03:15:00Z");
assert("file name is dated and sortable", backupFileName(stamp) === "hud-backup-2026-08-09T031500Z.json.gz");
assert("file name parses back to its instant", backupDate(backupFileName(stamp))?.toISOString() === stamp.toISOString());
assert("a foreign file name has no date", backupDate("notes-backup-2026-06-20.json") === null);

const now = new Date("2026-08-09T04:00:00Z"); // a Sunday
const file = (name: string) => ({ id: name, name });
const at = (iso: string) => file(backupFileName(new Date(iso)));

const files = [
  at("2026-08-09T03:15:00Z"), // today
  at("2026-08-09T01:00:00Z"), // earlier the same day — superseded
  at("2026-08-01T03:15:00Z"), // 8 days — inside the daily window
  at("2026-07-19T03:15:00Z"), // 21 days, a Sunday — kept weekly
  at("2026-07-22T03:15:00Z"), // 18 days, a Wednesday — aged out
  at("2026-06-01T03:15:00Z"), // 69 days, the 1st — kept monthly
  at("2026-06-03T03:15:00Z"), // 67 days, not a Sunday or the 1st — aged out
  at("2023-01-01T03:15:00Z"), // over two years, the 1st — aged out
  file("some-other-teams-export.json"), // not ours
  file("notes-backup-2026-06-20T16-00-19-423Z.json"), // the old manual dump
];

const expired = selectExpired(files, now);
const gone = new Set(expired.map((f) => f.name));
const kept = files.filter((f) => !gone.has(f.name)).map((f) => f.name);

assert("the newest run today is kept", kept.includes(at("2026-08-09T03:15:00Z").name));
assert(
  "an earlier run the same day is dropped",
  gone.has(at("2026-08-09T01:00:00Z").name) &&
    expired.find((f) => f.name === at("2026-08-09T01:00:00Z").name)?.reason.includes("same day") === true
);
assert("8 days back is kept (daily window)", kept.includes(at("2026-08-01T03:15:00Z").name));
assert("a 21-day-old Sunday is kept (weekly)", kept.includes(at("2026-07-19T03:15:00Z").name));
assert("an 18-day-old Wednesday is dropped", gone.has(at("2026-07-22T03:15:00Z").name));
assert("a 69-day-old 1st-of-month is kept (monthly)", kept.includes(at("2026-06-01T03:15:00Z").name));
assert("a 67-day-old mid-month day is dropped", gone.has(at("2026-06-03T03:15:00Z").name));
assert("a three-year-old monthly is dropped", gone.has(at("2023-01-01T03:15:00Z").name));
assert("files it didn't write are never touched", !gone.has("some-other-teams-export.json") && !gone.has("notes-backup-2026-06-20T16-00-19-423Z.json"));
assert("nothing is deleted from an empty folder", selectExpired([], now).length === 0);
assert(
  "the last remaining backup is never pruned, however old",
  selectExpired([at("2020-01-15T03:15:00Z")], now).length === 0
);
const staleFolder = selectExpired([at("2020-01-15T03:15:00Z"), at("2020-01-08T03:15:00Z")], now);
assert(
  "a stale folder keeps its newest and drops the rest",
  staleFolder.length === 1 && staleFolder[0].name === at("2020-01-08T03:15:00Z").name
);

console.log(failures === 0 ? "\nAll backup checks passed." : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
