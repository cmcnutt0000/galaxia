/**
 * Checks for the Gusto payroll matcher.
 *
 *   npx tsx scripts/check-gusto.mts
 *
 * The Ledger's Gusto rows are bank descriptors ("GUSTO 6semjno51hb…") with no
 * contractor names, and one payroll run repeats amounts (identical stipends).
 * The matcher must assign those in row order instead of skipping them as
 * ambiguous - while still requiring name evidence before touching a non-Gusto
 * row. No network, no database.
 */

import { matchGustoLinesToRows, type ExpenseRow } from "../src/lib/receipts";

let failures = 0;
function check(name: string, cond: boolean, detail = "") {
  console.log(`  ${cond ? "ok  " : "FAIL"}  ${name}${detail ? ` (${detail})` : ""}`);
  if (!cond) failures++;
}

const row = (r: number, amount: number, description: string, date = "2026-01-27"): ExpenseRow => ({
  sheet: "Ledger", row: r, date, amount, description, hasReceipt: false,
});

// One payroll run: five identical $52.50 stipends + one $26.25, descriptors
// carry no names - every line must land, in row order.
console.log("Ledger-style run (no names in descriptors)");
{
  const rows = [
    row(101, -52.5, "Gusto"), row(102, -52.5, "Gusto"), row(103, -52.5, "Gusto"),
    row(104, -26.25, "Gusto"), row(105, -52.5, "Gusto"), row(106, -52.5, "Gusto"),
  ];
  const lines = [
    { name: "Alice Alpha", amount: 52.5 }, { name: "Bob Beta", amount: 52.5 },
    { name: "Cara Gamma", amount: 52.5 }, { name: "Dev Delta", amount: 26.25 },
    { name: "Eve Epsilon", amount: 52.5 }, { name: "Finn Zeta", amount: 52.5 },
  ];
  const out = matchGustoLinesToRows(lines, rows);
  check("all six lines match", out.length === 6, `got ${out.length}`);
  check("rows assigned in order", out.map((o) => o.row.row).join(",") === "101,102,103,104,105,106",
    out.map((o) => o.row.row).join(","));
  check("each row used once", new Set(out.map((o) => o.row.row)).size === out.length);
}

// Name in the descriptor still outranks row order.
console.log("Name overlap wins over order");
{
  const rows = [row(201, -500, "Gusto"), row(202, -500, "GUSTO - Jane Doe contractor")];
  const out = matchGustoLinesToRows([{ name: "Jane Doe", amount: 500 }], rows);
  check("named line takes the named row", out.length === 1 && out[0].row.row === 202,
    String(out[0]?.row.row));
}

// Repeated amounts on NON-Gusto rows stay ambiguous without name evidence.
console.log("Non-Gusto ambiguity still guarded");
{
  const rows = [row(301, -500, "STRIPE - TRANSFER"), row(302, -500, "PAYPAL - TRANSFER")];
  const out = matchGustoLinesToRows([{ name: "Jane Doe", amount: 500 }], rows);
  check("ambiguous non-Gusto pair is skipped", out.length === 0, `got ${out.length}`);
}

// A single non-Gusto row with the exact amount is still accepted (old behavior).
console.log("Single exact match still accepted");
{
  const rows = [row(401, -1234.56, "CND 753835 transfer")];
  const out = matchGustoLinesToRows([{ name: "Jane Doe", amount: 1234.56 }], rows);
  check("single-row amount match links", out.length === 1 && out[0].row.row === 401);
}

// Gusto rows are preferred over same-amount non-Gusto rows.
console.log("Gusto descriptor preferred");
{
  const rows = [row(501, -750, "AMAZON MKTPLACE"), row(502, -750, "Gusto")];
  const out = matchGustoLinesToRows([{ name: "Jane Doe", amount: 750 }], rows);
  check("gusto row wins the tie", out.length === 1 && out[0].row.row === 502,
    String(out[0]?.row.row));
}

// Two payroll runs in one month, same amounts: each email's lines must claim
// the rows debited nearest that email's own date - even when the later run is
// processed first (Gmail returns newest email first).
console.log("Two runs in one month keep their own dates");
{
  const rows = [
    row(601, -52.5, "Gusto", "2026-01-27"), row(602, -52.5, "Gusto", "2026-01-27"),
    row(603, -52.5, "Gusto", "2026-01-29"), row(604, -52.5, "Gusto", "2026-01-29"),
  ];
  const run2 = matchGustoLinesToRows(
    [{ name: "Alice Alpha", amount: 52.5 }, { name: "Bob Beta", amount: 52.5 }],
    rows, "2026-01-29"
  );
  check("second run takes the 1/29 rows", run2.map((o) => o.row.row).join(",") === "603,604",
    run2.map((o) => o.row.row).join(","));
  const claimed = new Set(run2.map((o) => `${o.row.sheet}:${o.row.row}`));
  const open = rows.filter((r) => !claimed.has(`${r.sheet}:${r.row}`));
  const run1 = matchGustoLinesToRows(
    [{ name: "Cara Gamma", amount: 52.5 }, { name: "Dev Delta", amount: 52.5 }],
    open, "2026-01-27"
  );
  check("first run takes the 1/27 rows", run1.map((o) => o.row.row).join(",") === "601,602",
    run1.map((o) => o.row.row).join(","));
}

console.log(failures === 0 ? "\nall checks passed" : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
