/**
 * Dump the live database to a local file.
 *
 *   npx tsx --env-file=.env.local scripts/backup-db.mts [out.json.gz]
 *
 * The manual counterpart to the nightly Vercel cron, and the thing to reach for
 * before a risky migration. Needs only TURSO_* - no Google credentials, no
 * Drive, no Vercel. Writes gzipped JSON by default; pass a path ending in
 * `.json` for plain text.
 *
 * Restore with `scripts/restore-db.mts`.
 */

import { writeFileSync } from "fs";
import { gzipSync } from "zlib";
import { dumpDatabase, backupFileName } from "../src/lib/backup";

const out = process.argv[2] || backupFileName(new Date());

if (!process.env.TURSO_DATABASE_URL) {
  console.error(
    "TURSO_DATABASE_URL is not set - this would back up an empty in-memory database.\n" +
      "Run with: npx tsx --env-file=.env.local scripts/backup-db.mts"
  );
  process.exit(1);
}

const dump = await dumpDatabase();
const json = JSON.stringify(dump);
const body = out.endsWith(".gz") ? gzipSync(Buffer.from(json), { level: 9 }) : Buffer.from(json);
writeFileSync(out, body);

console.log(`${dump.database} → ${out}`);
console.log(`  ${dump.tableCount} tables, ${dump.rowCount.toLocaleString()} rows, ${(body.length / 1024).toFixed(0)} KB`);
for (const t of [...dump.tables].sort((a, b) => b.rowCount - a.rowCount)) {
  if (t.rowCount > 0) console.log(`    ${String(t.rowCount).padStart(7)}  ${t.name}`);
}
const empty = dump.tables.filter((t) => t.rowCount === 0).map((t) => t.name);
if (empty.length) console.log(`  empty: ${empty.join(", ")}`);
