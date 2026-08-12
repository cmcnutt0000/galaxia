/**
 * In-memory check for allowlist auth: first-run bootstrap, fail-closed
 * behaviour, break-glass admin, and the configurable sign-in domain.
 *
 *   npx tsx scripts/check-access.mts
 */

import assert from "node:assert";

delete process.env.TURSO_DATABASE_URL;
delete process.env.TURSO_AUTH_TOKEN;
delete process.env.ALLOWED_DOMAIN;

const {
  getOrBootstrapUser,
  ensureAdminUser,
  getHudUser,
  addHudUser,
  countHudUsers,
  allowedDomain,
} = await import("../src/lib/access");

let passed = 0;
const ok = (label: string) => {
  passed++;
  console.log(`  ✓ ${label}`);
};

const { refreshSettings } = await import("../src/lib/settings-store");

// 1. Fresh install with an OPEN domain (blank) must NOT auto-bootstrap an admin —
//    a public deploy would otherwise be claimable by whoever loads /login first.
assert.equal(await countHudUsers(), 0);
assert.equal(await getOrBootstrapUser("stranger@nowhere.test"), null);
ok("open-domain deploy refuses to auto-bootstrap an admin");

// 1b. With a sign-in domain set, the first domain sign-in bootstraps as admin.
process.env.ALLOWED_DOMAIN = "acme.test";
await refreshSettings();
const first = await getOrBootstrapUser("founder@acme.test", "Founder");
assert.ok(first, "first domain user should be created");
assert.equal(first!.role, "admin");
assert.ok(first!.allowedViews.length > 0);
ok("first domain sign-in bootstraps an admin");

// Reset to an open domain for the allowlist tests below.
process.env.ALLOWED_DOMAIN = "";
await refreshSettings();

// 2. Second unknown user is NOT bootstrapped (allowlist now authoritative).
const second = await getOrBootstrapUser("stranger@acme.test", "Stranger");
assert.equal(second, null);
ok("second unknown user is denied (returns null)");

// 3. Once an admin adds them, they resolve.
await addHudUser({ email: "member@acme.test", name: "Member", allowedViews: [] });
const member = await getHudUser("member@acme.test");
assert.ok(member);
assert.equal(member!.role, "member");
ok("admin-added user resolves");

// 4. Break-glass ensureAdminUser promotes/creates an admin.
await ensureAdminUser("member@acme.test", "Member");
const promoted = await getHudUser("member@acme.test");
assert.equal(promoted!.role, "admin");
ok("ensureAdminUser promotes to admin");

// 5. Domain gating: blank = any email accepted; set = wrong domain rejected.
assert.equal(allowedDomain(), "");
await addHudUser({ email: "anyone@whatever.test", allowedViews: [] });
ok("blank domain accepts any email");

process.env.ALLOWED_DOMAIN = "acme.test";
await refreshSettings();
assert.equal(allowedDomain(), "acme.test");
await assert.rejects(() => addHudUser({ email: "x@other.test", allowedViews: [] }));
ok("configured domain rejects a mismatched email");

// 6. Per-view edit rights: editable ⊆ allowed; canEditView vs canAccessView.
const { canAccessView, canEditView, updateHudUser } = await import("../src/lib/access");
process.env.ALLOWED_DOMAIN = "";
await refreshSettings();

// A grant defaults to editable (matches the pre-feature "granted = editable").
await addHudUser({ email: "ed@acme.test", allowedViews: ["budget", "review"] });
let ed = (await getHudUser("ed@acme.test"))!;
assert.deepEqual([...ed.editableViews].sort(), ["budget", "review"]);
ok("a new grant is editable by default");

// Make one view view-only: access stays, edit drops.
ed = (await updateHudUser("ed@acme.test", { editableViews: ["budget"] }))!;
assert.ok(canAccessView(ed, "review") && !canEditView(ed, "review"), "review is view-only");
assert.ok(canAccessView(ed, "budget") && canEditView(ed, "budget"), "budget stays editable");
ok("a view can be access-granted but edit-denied");

// editable can never exceed allowed — asking to edit an ungranted view is dropped.
ed = (await updateHudUser("ed@acme.test", { editableViews: ["budget", "receipts"] }))!;
assert.ok(!canEditView(ed, "receipts"), "editing an ungranted view is refused");
ok("edit rights are clamped to allowed views");

// Narrowing access drops the matching edit right.
ed = (await updateHudUser("ed@acme.test", { allowedViews: ["review"] }))!;
assert.ok(!canAccessView(ed, "budget") && !canEditView(ed, "budget"), "budget fully removed");
ok("dropping access drops the edit right too");

// Admins edit everything regardless of the list.
const admin = (await getHudUser("founder@acme.test"))!;
assert.ok(canEditView(admin, "budget") && canEditView(admin, "receipts"));
ok("admins can edit every view");

console.log(`\n${passed} checks passed.`);
