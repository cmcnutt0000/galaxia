/**
 * Smoke check for member avatars.
 *
 *   npx tsx scripts/check-avatar.mts
 *
 * Runs with TURSO_* unset, so the store operates on the in-memory fallback
 * database - no network, nothing written anywhere. Asserts the rules the
 * avatar feature promises:
 *
 *   · a pick round-trips through the members table and comes back on the list
 *   · sign-in (upsertMember) refreshes the name without undoing the pick
 *   · values outside the palettes are rejected at the store, not just the
 *     picker - they end up in a URL other people's browsers load
 *   · a member with no pick still renders in the default scheme, and a bare
 *     seed with no member row keeps the plain look
 */

import {
  upsertMember,
  setMemberAvatar,
  listMembers,
} from "../src/lib/pm-store";
import {
  AVATAR_VARIANTS,
  AVATAR_SHAPE_COLORS,
  AVATAR_COLORS,
  DEFAULT_SHAPE_COLOR,
  DEFAULT_BACKGROUND,
  memberAvatar,
  seedAvatar,
  safeVariant,
  safeShapeColor,
  safeColor,
} from "../src/lib/avatar";

if (process.env.TURSO_DATABASE_URL) {
  console.error("Refusing to run against a real database - unset TURSO_DATABASE_URL first.");
  process.exit(1);
}

let failures = 0;
function assert(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "  ok " : "FAIL "} ${name}${!ok && detail ? ` - ${detail}` : ""}`);
  if (!ok) failures++;
}

const EMAIL = "test@example.com";

// --- Validation ------------------------------------------------------------

assert("a variant inside the range survives", safeVariant(37) === 37);
assert("one outside it falls back to 0", safeVariant(999) === 0 && safeVariant(-1) === 0);
assert("a non-integer variant falls back to 0", safeVariant(1.5) === 0 && safeVariant(null) === 0);
assert("a palette thumb colour survives", safeShapeColor(AVATAR_SHAPE_COLORS[3]) === AVATAR_SHAPE_COLORS[3]);
assert(
  "anything else is rejected, not interpolated",
  safeShapeColor("../../evil") === "" && safeColor("000000") === ""
);
assert(
  "the two palettes are the same length, so they pair index for index",
  AVATAR_SHAPE_COLORS.length === AVATAR_COLORS.length
);

// --- Round trip ------------------------------------------------------------

await upsertMember({ name: "Test User", email: EMAIL });
const fresh = (await listMembers()).find((m) => m.email === EMAIL)!;
assert("a new member starts with no pick", fresh.avatarVariant === 0 && fresh.avatarShapeColor === "");
assert(
  "and still renders in the default scheme",
  memberAvatar(fresh).includes(`shapeColor=${DEFAULT_SHAPE_COLOR}`) &&
    memberAvatar(fresh).includes(`backgroundColor=${DEFAULT_BACKGROUND}`),
  memberAvatar(fresh)
);

const saved = await setMemberAvatar(EMAIL, {
  variant: 42,
  shapeColor: AVATAR_SHAPE_COLORS[4],
  color: AVATAR_COLORS[4],
});
assert("saving returns the updated row", saved?.avatarVariant === 42);

const listed = (await listMembers()).find((m) => m.email === EMAIL)!;
assert(
  "the pick round-trips through the members table",
  listed.avatarVariant === 42 &&
    listed.avatarShapeColor === AVATAR_SHAPE_COLORS[4] &&
    listed.avatarColor === AVATAR_COLORS[4],
  JSON.stringify(listed)
);
assert(
  "and reaches the URL every view renders",
  memberAvatar(listed).includes(`shapeColor=${AVATAR_SHAPE_COLORS[4]}`) &&
    memberAvatar(listed).includes(`backgroundColor=${AVATAR_COLORS[4]}`) &&
    memberAvatar(listed).includes("%2342"),
  memberAvatar(listed)
);

// Signing in refreshes the Google name on every visit. It must not take the
// avatar with it.
await upsertMember({ name: "Chris M", email: EMAIL, avatarUrl: "https://google/photo.jpg" });
const afterSignIn = (await listMembers()).find((m) => m.email === EMAIL)!;
assert("sign-in updates the name", afterSignIn.name === "Chris M");
assert(
  "but leaves the avatar pick alone",
  afterSignIn.avatarVariant === 42 && afterSignIn.avatarShapeColor === AVATAR_SHAPE_COLORS[4]
);

// --- Rejected values never reach the database ------------------------------

await setMemberAvatar(EMAIL, { variant: 9999, shapeColor: "javascript:alert(1)", color: "zzzzzz" });
const sanitised = (await listMembers()).find((m) => m.email === EMAIL)!;
assert(
  "junk is rejected at the store, not stored and rendered",
  sanitised.avatarVariant === 0 &&
    sanitised.avatarShapeColor === "" &&
    sanitised.avatarColor === "",
  JSON.stringify(sanitised)
);

// --- Non-members -----------------------------------------------------------

assert(
  "a bare seed keeps the plain look - no colours forced on AI personas",
  !seedAvatar("plan-7").includes("shapeColor") && !seedAvatar("plan-7").includes("backgroundColor"),
  seedAvatar("plan-7")
);
assert("variant 0 seeds on the bare address", memberAvatar(fresh).includes(encodeURIComponent(EMAIL)));
assert("the offered range is what the picker pages through", AVATAR_VARIANTS > 0);

if (failures) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
