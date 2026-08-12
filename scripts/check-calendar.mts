/**
 * Checks for the generalized Content Calendar geometry (content-calendar.ts):
 * configurable year start, even quarter tiling, positioning, stream style.
 *
 *   npx tsx scripts/check-calendar.mts
 */

import assert from "node:assert";
import {
  yearBounds,
  yearLabel,
  yearForDate,
  quarterWindow,
  quarterBands,
  quarterLabel,
  pctFor,
  parseDay,
  streamStyle,
  dateWindow,
} from "../src/lib/content-calendar";

let passed = 0;
const ok = (label: string) => {
  passed++;
  console.log(`  ✓ ${label}`);
};
const d = (s: string) => parseDay(s)!;

// 1. Calendar year (Jan start): Jan 1 → Dec 31, 365 days.
const cal = yearBounds(2026, 0);
assert.equal(cal.start.getMonth(), 0);
assert.equal(cal.start.getDate(), 1);
assert.equal(cal.end.getMonth(), 11);
assert.equal(cal.end.getDate(), 31);
assert.equal(cal.totalDays, 365);
ok("calendar year spans Jan 1 → Dec 31");

// 2. Fiscal/school year (June start): Jun 1 → May 31 next year.
const jun = yearBounds(2026, 5);
assert.equal(jun.start.getMonth(), 5);
assert.equal(jun.end.getMonth(), 4);
assert.equal(jun.end.getFullYear(), 2027);
ok("June-start year spans Jun 1 → May 31 next year");

// 3. Labels.
assert.equal(yearLabel(2026, 0), "2026");
assert.equal(yearLabel(2026, 5), "2026–27");
ok("year labels (calendar vs straddling)");

// 4. yearForDate honours the start month.
assert.equal(yearForDate(d("2026-03-15"), 0), 2026);
assert.equal(yearForDate(d("2026-03-15"), 5), 2025); // March is before a June start
assert.equal(yearForDate(d("2026-07-15"), 5), 2026);
ok("yearForDate respects the start month");

// 5. Four even quarters tile edge-to-edge with no gap or overlap.
const bands = quarterBands(cal);
assert.equal(bands.length, 4);
assert.ok(Math.abs(bands[0].left) < 0.01, "first quarter starts at 0");
const last = bands[3];
assert.ok(Math.abs(last.left + last.width - 100) < 0.01, "last quarter ends at 100");
for (let i = 1; i < 4; i++) {
  assert.ok(Math.abs(bands[i].left - (bands[i - 1].left + bands[i - 1].width)) < 0.01, `q${i} abuts q${i - 1}`);
}
ok("four quarters tile edge-to-edge");

// 6. Quarter labels/spans for a Jan start.
assert.equal(quarterLabel(cal, 0), "Jan–Mar");
assert.equal(quarterLabel(cal, 3), "Oct–Dec");
const q3 = quarterWindow(cal, 3);
assert.equal(q3.start.getMonth(), 9); // October
assert.equal(q3.end.getMonth(), 11); // December
ok("quarter labels and spans (Jan start)");

// 7. A date lands in the expected quarter via pctFor.
const p = pctFor(d("2026-04-15"), cal); // mid Q2
assert.ok(p > 25 && p < 50, `April 15 sits in Q2 (${p.toFixed(1)}%)`);
ok("a date positions into the right quarter");

// 8. Zoom: a single-quarter window leaves one full band, others drop out.
const zoom = dateWindow(quarterWindow(cal, 1).start, quarterWindow(cal, 1).end);
const zoomed = quarterBands(cal, zoom);
assert.equal(zoomed.length, 1);
assert.ok(Math.abs(zoomed[0].width - 100) < 0.5, "zoomed quarter spans the board");
ok("zooming into a quarter drops the others");

// 9. Stream style + fallback.
assert.deepEqual(streamStyle({ color: "#ec4899", texture: "dots" }), { color: "#ec4899", texture: "dots" });
assert.equal(streamStyle(null).texture, "solid");
ok("stream style resolves with a neutral fallback");

console.log(`\n${passed} checks passed.`);
