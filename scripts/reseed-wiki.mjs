/**
 * Reseed Galaxia wiki from src/data/wiki-seed.json into the shared Turso DB.
 *
 * The app's auto-seed (src/lib/db.ts → seed()) only fills an EMPTY wiki_pages
 * table, so it never updates the live team DB. This script applies the seed
 * file to a database that already has content.
 *
 * Usage (run from the hud/ directory):
 *   node --env-file=.env.local scripts/reseed-wiki.mjs --dry-run
 *   node --env-file=.env.local scripts/reseed-wiki.mjs --additive
 *   node --env-file=.env.local scripts/reseed-wiki.mjs --replace
 *
 * Modes:
 *   --dry-run    Print the plan; write nothing. (default if no mode given)
 *   --additive   Upsert every seed page by id. Existing non-seed pages are left
 *                untouched - new docs appear ALONGSIDE the old wiki for review.
 *   --replace    Upsert every seed page, AND move every other currently-active
 *                page to the trash (soft delete via deleted_at). Recoverable.
 *
 * The seed file is an array of:
 *   { id, projectId, title, content, parentId, sortOrder }
 */

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createClient } from "@libsql/client";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SEED_PATH = join(__dirname, "..", "src", "data", "wiki-seed.json");

const args = process.argv.slice(2);
const mode = args.includes("--replace")
  ? "replace"
  : args.includes("--additive")
    ? "additive"
    : "dry-run";

const url = process.env.TURSO_DATABASE_URL?.trim();
const authToken = process.env.TURSO_AUTH_TOKEN?.trim();
if (!url || !authToken) {
  console.error(
    "Missing TURSO_DATABASE_URL / TURSO_AUTH_TOKEN. Run with: node --env-file=.env.local scripts/reseed-wiki.mjs"
  );
  process.exit(1);
}

const db = createClient({ url, authToken });

function nowIso() {
  return new Date().toISOString();
}

async function main() {
  const seed = JSON.parse(await readFile(SEED_PATH, "utf-8"));
  if (!Array.isArray(seed)) throw new Error("wiki-seed.json is not an array");

  const seedIds = new Set(seed.map((p) => p.id));

  // Current active pages
  const { rows } = await db.execute({
    sql: "SELECT id, title, parent_id FROM wiki_pages WHERE deleted_at IS NULL",
    args: [],
  });
  const existing = rows.map((r) => ({
    id: String(r.id),
    title: String(r.title),
    parentId: r.parent_id == null ? null : String(r.parent_id),
  }));
  const existingIds = new Set(existing.map((r) => r.id));

  const toInsert = seed.filter((p) => !existingIds.has(p.id));
  const toUpdate = seed.filter((p) => existingIds.has(p.id));
  const toTrash = existing.filter((r) => !seedIds.has(r.id));

  console.log(`\nWiki reseed — mode: ${mode.toUpperCase()}`);
  console.log(`  Seed pages:        ${seed.length}`);
  console.log(`  Currently active:  ${existing.length}`);
  console.log(`  Will insert:       ${toInsert.length}`);
  console.log(`  Will update:       ${toUpdate.length}`);
  console.log(
    `  Will trash (old):  ${mode === "replace" ? toTrash.length : 0}${
      mode !== "replace" && toTrash.length
        ? ` (${toTrash.length} non-seed pages kept — use --replace to trash)`
        : ""
    }`
  );

  if (mode === "replace" && toTrash.length) {
    console.log("\n  Pages that would be trashed:");
    for (const p of toTrash) console.log(`    - ${p.title} (${p.id})`);
  }

  if (mode === "dry-run") {
    console.log("\nDry run — no changes written. Re-run with --additive or --replace.\n");
    return;
  }

  const ts = nowIso();
  const stmts = [];

  // Upsert seed pages (insert new, refresh content/title/tree on existing).
  for (const p of seed) {
    stmts.push({
      sql: `INSERT INTO wiki_pages
              (id, project_id, title, content, parent_id, sort_order, created_by, updated_by, deleted_at, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, 'system', 'system', NULL, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              project_id = excluded.project_id,
              title      = excluded.title,
              content    = excluded.content,
              parent_id  = excluded.parent_id,
              sort_order = excluded.sort_order,
              deleted_at = NULL,
              updated_by = 'system',
              updated_at = excluded.updated_at`,
      args: [
        p.id,
        p.projectId ?? null,
        p.title,
        p.content,
        p.parentId ?? null,
        p.sortOrder ?? 0,
        ts,
        ts,
      ],
    });
  }

  // In replace mode, trash everything not in the seed.
  if (mode === "replace") {
    for (const p of toTrash) {
      stmts.push({
        sql: "UPDATE wiki_pages SET deleted_at = ? WHERE id = ?",
        args: [ts, p.id],
      });
    }
  }

  // Turso caps batch size; chunk to be safe.
  for (let i = 0; i < stmts.length; i += 20) {
    await db.batch(stmts.slice(i, i + 20));
  }

  console.log(`\nDone. Applied ${stmts.length} statements.\n`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
