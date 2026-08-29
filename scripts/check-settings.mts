/**
 * In-memory check for the runtime settings store + env resolution.
 *
 *   npx tsx scripts/check-settings.mts
 *
 * No TURSO_* env → db.ts falls back to in-memory SQLite, so this touches
 * nothing real. Asserts: save/read roundtrip, env.ts resolves DB over env,
 * clearing falls back to the environment, and unknown keys are rejected.
 */

import assert from "node:assert";

// Ensure no real database is used.
delete process.env.TURSO_DATABASE_URL;
delete process.env.TURSO_AUTH_TOKEN;

const { setSetting, getSetting, refreshSettings, settingsCacheGet } = await import(
  "../src/lib/settings-store"
);
const { env } = await import("../src/lib/env");

let passed = 0;
const ok = (label: string) => {
  passed++;
  console.log(`  ✓ ${label}`);
};

// 1. Save + read roundtrip
await setSetting("ANTHROPIC_API_KEY", "sk-ant-test");
assert.equal(await getSetting("ANTHROPIC_API_KEY"), "sk-ant-test");
ok("setSetting → getSetting roundtrip");

// 2. env.ts resolves the saved DB value synchronously (cache is warm after save)
assert.equal(env.ANTHROPIC_API_KEY, "sk-ant-test");
assert.equal(settingsCacheGet("ANTHROPIC_API_KEY"), "sk-ant-test");
ok("env resolves saved DB value over environment");

// 3. DB value wins over an environment variable
process.env.GITHUB_OWNER = "env-owner";
await refreshSettings();
assert.equal(env.GITHUB_OWNER, "env-owner"); // no DB value yet → env
await setSetting("GITHUB_OWNER", "db-owner");
assert.equal(env.GITHUB_OWNER, "db-owner"); // DB overrides env
ok("database value overrides environment variable");

// 4. Clearing a setting falls back to the environment
await setSetting("GITHUB_OWNER", "");
assert.equal(await getSetting("GITHUB_OWNER"), "env-owner");
assert.equal(env.GITHUB_OWNER, "env-owner");
ok("clearing a setting falls back to the environment");

// 5. Built-in default when neither DB nor env is set
delete process.env.GITHUB_DEFAULT_BRANCH;
await refreshSettings();
assert.equal(env.GITHUB_DEFAULT_BRANCH, "main");
ok("built-in default when unset");

// 6. Unknown keys are rejected at the store
await assert.rejects(() => setSetting("NOT_A_REAL_KEY", "x"));
ok("unknown setting key rejected");

console.log(`\n${passed} checks passed.`);
