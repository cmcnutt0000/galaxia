/**
 * In-memory check for Content Calendar streams (per-project rows).
 *
 *   npx tsx scripts/check-streams.mts
 */

import assert from "node:assert";

delete process.env.TURSO_DATABASE_URL;
delete process.env.TURSO_AUTH_TOKEN;

const store = await import("../src/lib/pm-store");

let passed = 0;
const ok = (label: string) => {
  passed++;
  console.log(`  ✓ ${label}`);
};

// Two projects, streams are scoped to each.
const social = await store.createProject({ name: "Social Media", identifier: "SOC", color: "#0ea5e9" });
const blogP = await store.createProject({ name: "Blog", identifier: "BLOG", color: "#22c55e" });

const ig = await store.createStream({ projectId: social.id, name: "Instagram", color: "#ec4899", texture: "dots" });
const nl = await store.createStream({ projectId: social.id, name: "Newsletter", color: "#f59e0b" });
await store.createStream({ projectId: blogP.id, name: "Longform" });

// 1. list is project-scoped
const socialStreams = await store.listStreams(social.id);
assert.equal(socialStreams.length, 2);
assert.deepEqual(socialStreams.map((s) => s.name), ["Instagram", "Newsletter"]);
ok("streams are scoped to their project");

// 2. sort_order auto-increments within a project (append to end)
assert.equal(ig.sortOrder, 0);
assert.equal(nl.sortOrder, 1);
ok("new streams append to the end of their project");

// 3. defaults applied
assert.equal(nl.color, "#f59e0b");
assert.equal(nl.texture, "solid");
ok("color/texture defaults applied");

// 4. update roundtrip (rename + recolor + retexture + reorder)
const updated = await store.updateStream(ig.id, { name: "IG", color: "#111111", texture: "grid", sortOrder: 5 });
assert.equal(updated!.name, "IG");
assert.equal(updated!.color, "#111111");
assert.equal(updated!.texture, "grid");
assert.equal(updated!.sortOrder, 5);
ok("update roundtrip (name/color/texture/order)");

// 5. delete removes only that stream, leaves the project's others
await store.deleteStream(nl.id);
const after = await store.listStreams(social.id);
assert.equal(after.length, 1);
assert.equal(after[0].id, ig.id);
ok("delete removes only the target stream");

// 6. all-streams list spans projects (seed data may also be present, so check
// that this test's own streams from both projects appear rather than a count)
const all = await store.listStreams();
const testStreamIds = new Set(all.map((s) => s.id));
assert.ok(testStreamIds.has(ig.id), "social stream present in unscoped list");
assert.ok(all.some((s) => s.projectId === blogP.id), "blog stream present in unscoped list");
ok("unscoped list spans projects");

// 7. calendar events are project-scoped and reference a stream
const ev = await store.createCalendarEvent({
  projectId: social.id,
  streamId: ig.id,
  title: "Launch teaser",
  kind: "post",
  date: "2026-03-10",
  endDate: null,
  startTime: "",
  endTime: "",
  location: "",
  notes: "",
  createdBy: "tester",
});
await store.createCalendarEvent({
  projectId: blogP.id,
  streamId: "",
  title: "Q1 recap",
  kind: "post",
  date: "2026-03-31",
  endDate: null,
  startTime: "",
  endTime: "",
  location: "",
  notes: "",
  createdBy: "tester",
});
const socialEvents = await store.listCalendarEvents(social.id);
assert.equal(socialEvents.length, 1);
assert.equal(socialEvents[0].streamId, ig.id);
assert.equal(socialEvents[0].projectId, social.id);
ok("calendar events are project-scoped and carry a stream");

// 8. event update + delete
const up = await store.updateCalendarEvent(ev.id, { title: "Launch teaser (moved)", date: "2026-03-12" });
assert.equal(up!.title, "Launch teaser (moved)");
assert.equal(up!.date, "2026-03-12");
await store.deleteCalendarEvent(ev.id);
assert.equal((await store.listCalendarEvents(social.id)).length, 0);
ok("calendar event update + delete");

console.log(`\n${passed} checks passed.`);
