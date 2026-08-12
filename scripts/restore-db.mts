/**
 * Restore a dump into a database.
 *
 *   # inspect the file, touch nothing (default)
 *   npx tsx scripts/restore-db.mts backup.json.gz
 *
 *   # actually write, into the database TURSO_DATABASE_URL points at
 *   npx tsx --env-file=.env.local scripts/restore-db.mts backup.json.gz --write --replace
 *
 * Dry run by default, and `--write` alone will not overwrite existing tables —
 * `--replace` is a second, separate decision, because restoring over a live
 * database is how you turn one bad day into two.
 *
 * The safe move in a real recovery is to point TURSO_DATABASE_URL at a *new*
 * empty database, restore into that, confirm it looks right, then repoint the
 * Galaxia. Nothing here needs Google credentials.
 */

import { readFileSync } from "fs";
import { gunzipSync } from "zlib";
import { createClient } from "@libsql/client";
import { restoreDatabase, assertBackupFile, type BackupFile } from "../src/lib/backup";

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--"));
const write = args.includes("--write");
const replace = args.includes("--replace");

if (!file) {
  console.error("Usage: restore-db.mts <backup.json[.gz]> [--write] [--replace]");
  process.exit(1);
}

const raw = readFileSync(file);
const text = file.endsWith(".gz") ? gunzipSync(raw).toString("utf8") : raw.toString("utf8");
const backup = JSON.parse(text) as BackupFile;
assertBackupFile(backup);

console.log(`Backup taken ${backup.generatedAt} from ${backup.database}`);
console.log(`  ${backup.tableCount} tables, ${backup.rowCount.toLocaleString()} rows`);
for (const t of [...backup.tables].sort((a, b) => b.rowCount - a.rowCount)) {
  if (t.rowCount > 0) console.log(`    ${String(t.rowCount).padStart(7)}  ${t.name}`);
}

if (!write) {
  console.log("\nDry run — nothing written. Add --write (and --replace to drop existing tables).");
  process.exit(0);
}

const url = process.env.TURSO_DATABASE_URL?.trim();
const authToken = process.env.TURSO_AUTH_TOKEN?.trim();
if (!url) {
  console.error("TURSO_DATABASE_URL is not set — refusing to restore into an in-memory database.");
  process.exit(1);
}

console.log(`\nRestoring into ${new URL(url).host}${replace ? " (dropping existing tables)" : ""}…`);
const db = createClient(authToken ? { url, authToken } : { url });
const result = await restoreDatabase(backup, { db, replace });
console.log(`Restored ${result.rowCount.toLocaleString()} rows across ${result.tables.length} tables.`);
