/**
 * ties check for the financial statement builders.
 *
 *   npx tsx scripts/check-financials.mts [--html out.html]
 *
 * runs the statement math over a synthetic two-year cash-basis book whose
 * figures are chosen so every tie can be verified by hand, then asserts the
 * ties a reader of a cash-basis statement is entitled to assume:
 *
 *   · total assets (= cash) = total liabilities (0) + net assets (= cash)
 *   · beginning net assets + (revenue − expenses) = ending net assets
 *   · beginning cash + net change = ending cash
 *   · functional expense total = total expenses on the Statement of Activities
 *   · the program grid re-partitions the same expenses back to the total
 *   · the glance monthly series sums to the year's income and expense totals
 *
 * no network and no database: the resolver is built from the derived defaults,
 * so this exercises the arithmetic, not the spreadsheet or Turso.
 */

import {
  derive,
  allocateFunctional,
  summarize,
  buildFacts,
  FACT_DIMENSIONS,
  DOCUMENTS,
  type BuildContext,
} from "../src/lib/financials/statements";
import { renderPage } from "../src/lib/financials/render";
import type { Bucket, Transaction, YearData } from "../src/lib/financials/source";

// ---------------------------------------------------------------------------
// synthetic book
// ---------------------------------------------------------------------------

let seq = 0;
function tx(
  date: string,
  description: string,
  category: string,
  bucket: Bucket,
  amount: number,
  extra: Partial<Transaction> = {}
): Transaction {
  seq++;
  return {
    id: String(seq),
    date,
    description,
    category,
    amount,
    type: amount > 0 ? "income" : "expense",
    bucket,
    // the second book below leaves programs + reviewer sign-off off so the
    // "unconfigured / no sign-off" path is exercised too.
    program: null,
    code: "",
    receipt: amount < 0 ? seq % 3 !== 0 : undefined,
    sheet: new Date(`${date}T00:00:00Z`).toLocaleString("en-US", { month: "long", timeZone: "UTC" }),
    row: 10 + seq,
    ...extra,
  };
}

// 2026, cash basis, is built so that:
//   income  = 350,000 (grant deposits) + 60,000 (general) = 410,000  → all revenue
//   expense = 390,000
//   change in net assets = 410,000 − 390,000 = 20,000
//   beginning cash 100,000 + 20,000 = ending cash 120,000
// program split of the 390,000 of expense:
//   Community Program 300,000 (180k + 80k direct, 40k indirect)
//   Digital Services 20,000 · Operations 30,000
//   unassigned 40,000 (the curriculum row, deliberately left with no program)
const y2026Transactions: Transaction[] = [
  tx("2026-02-10", "Foundation grant - Transfer 14", "Foundation Grant", "direct", 200_000),
  tx("2026-08-12", "Foundation grant - Transfer 15", "Foundation Grant", "direct", 150_000),
  tx("2026-03-01", "Coach salaries", "Payroll", "direct", -180_000,
     { program: "Community Program", reviewedA: true, reviewedB: true }),
  tx("2026-06-01", "Program stipends", "Stipends", "direct", -80_000,
     { program: "Community Program", reviewedA: true, reviewedB: true }),
  tx("2026-09-15", "Curriculum materials", "Program Materials", "direct", -40_000,
     { reviewedA: true, reviewedB: false }),
  tx("2026-04-01", "Negotiated indirect", "Indirect Cost", "indirect", -40_000,
     { program: "Community Program", reviewedA: false, reviewedB: false }),
  tx("2026-05-20", "Individual donations", "Donations", "general", 35_000),
  tx("2026-11-02", "Workshop fees", "Revenue", "general", 25_000),
  tx("2026-01-31", "Operations payroll", "Payroll", "general", -30_000,
     { program: "Operations", reviewedA: true, reviewedB: true }),
  tx("2026-07-14", "Software subscriptions", "Software", "general", -20_000,
     { program: "Digital Services", reviewedA: true, reviewedB: true }),
];

const y2026: YearData = {
  year: 2026,
  buckets: [
    { bucket: "direct", label: "Direct Funds (Community Grant)", allocated: 746_480.69, spent: 300_000, remaining: 446_480.69 },
    { bucket: "indirect", label: "Indirect Funds (Community Grant)", allocated: 73_098.29, spent: 40_000, remaining: 33_098.29 },
    { bucket: "general", label: "General Funds", allocated: 120_000, spent: 50_000, remaining: 90_000 },
  ],
  transactions: y2026Transactions,
  confirmedProjections: [],
  balanceHistory: [
    { date: "2026-01-05", balance: 100_000 },
    { date: "2026-06-30", balance: 118_000 },
    { date: "2026-12-31", balance: 120_000 },
  ],
  generalFund: {
    accountBalance: 120_000,
    accountBalances: [
      { account: "Operating checking", balance: 95_000 },
      { account: "Reserve savings", balance: 25_000 },
    ],
  },
  programs: [
    { name: "Community Program", fn: "program" },
    { name: "Digital Services", fn: "program" },
    { name: "Research Initiative", fn: "program" },
    { name: "Operations", fn: "mg" },
  ],
};

// 2025, cash basis:
//   income  = 300,000 (grant) + 45,000 (general) = 345,000
//   expense = 250,000 + 30,000 = 280,000
//   change  = 65,000; beginning cash 75,000 + (100,000 − 75,000)…
//   ending cash = 100,000 (net assets = 100,000)
const y2025: YearData = {
  year: 2025,
  buckets: [
    { bucket: "direct", label: "Direct Funds (Community Grant)", allocated: 729_572.6, spent: 250_000, remaining: 479_572.6 },
    { bucket: "indirect", label: "Indirect Funds (Community Grant)", allocated: 107_543.55, spent: 30_000, remaining: 77_543.55 },
    { bucket: "general", label: "General Funds", allocated: 90_000, spent: 40_000, remaining: 80_000 },
  ],
  transactions: [
    tx("2025-09-01", "Foundation grant - Transfer 13", "Foundation Grant", "direct", 300_000),
    tx("2025-04-01", "Coach salaries", "Payroll", "direct", -250_000),
    tx("2025-04-02", "Negotiated indirect", "Indirect Cost", "indirect", -30_000),
    tx("2025-05-01", "Individual donations", "Donations", "general", 45_000),
    tx("2025-02-01", "Operations payroll", "Payroll", "general", -40_000),
  ],
  confirmedProjections: [],
  balanceHistory: [
    { date: "2025-01-04", balance: 75_000 },
    { date: "2025-12-31", balance: 100_000 },
  ],
  generalFund: {
    accountBalance: 100_000,
    accountBalances: [
      { account: "Operating checking", balance: 80_000 },
      { account: "Reserve savings", balance: 20_000 },
    ],
  },
  // second book records no programs (empty program config → all unclassified).
  programs: [],
};

// ---------------------------------------------------------------------------
// run
// ---------------------------------------------------------------------------

const current = derive(y2026);
const prior = derive(y2025);
const functional = allocateFunctional(current);
const priorFunctional = allocateFunctional(prior);

const ctx: BuildContext = {
  current,
  prior,
  currentRaw: y2026,
  functional,
  priorFunctional,
  reviewers: { a: "Reviewer A", b: "Reviewer B" },
};

const docs = DOCUMENTS.map((d) => d.build(ctx));

// ---------------------------------------------------------------------------
// assertions
// ---------------------------------------------------------------------------

let failures = 0;
const near = (a: number, b: number) => Math.abs(a - b) < 0.01;

function check(name: string, actual: number, expected: number) {
  const ok = near(actual, expected);
  if (!ok) failures++;
  const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${name.padEnd(52)} ${money(actual)}${ok ? "" : `  (expected ${money(expected)})`}`);
}

console.log("\nDerived figures - 2026 (cash basis)");
check("cash", current.cash, 120_000);
check("net assets = cash", current.netAssets, 120_000);
check("total revenue (all income)", current.otherRevenueTotal, 410_000);
check("total expenses", current.expenseTotal, 390_000);

console.log("\nStatement ties");
const revenue = current.otherRevenueTotal;
const change = revenue - current.expenseTotal;
check("total assets = liabilities + net assets", current.cash, 0 + current.netAssets);
check("change in net assets = revenue − expenses", change, 20_000);
check("beginning + change = ending net assets", prior.netAssets + change, current.netAssets);
check("beginning cash + net change = ending cash", prior.cash + change, current.cash);
check("operating cash flow = revenue − expenses", current.otherRevenueTotal - current.expenseTotal, current.cash - prior.cash);

// Under the ledger rule, Community Program, Digital Services, and Research
// Initiative are program services. Indirect and Operations are management,
// and a row with no Program Category cannot be
// placed at all.
//   program = 180k coach + 80k stipends + 20k digital services software
//   mg      = 40k negotiated indirect + 30k operations payroll
//   unclass = 40k curriculum materials, which carries no program
console.log("\nFunctional allocation - from the ledger's own columns");
check("program services", functional.totals.program, 280_000);
check("management & general", functional.totals.mg, 70_000);
check("fundraising", functional.totals.fundraising, 0);
check("unclassified", functional.totals.unclassified, 40_000);
check(
  "the four columns = total expenses",
  functional.totals.program + functional.totals.mg + functional.totals.fundraising + functional.totals.unclassified,
  current.expenseTotal
);
check("functional total = total expenses", functional.totals.total, current.expenseTotal);
// the second book configures no programs, so only its indirect can be placed - the
// indirect rule reads the fund, not the program. everything else falls out.
check("prior year management & general = its indirect", priorFunctional.totals.mg, 30_000);
check("prior year unclassified = the rest", priorFunctional.totals.unclassified, prior.expenseTotal - 30_000);
check("prior year program services", priorFunctional.totals.program, 0);
console.log(`  info  ${functional.gaps.length} gap group(s) reported`);

// the program grid and the review tally each re-partition the same expenses, so
// each must add back to the same total it was cut from.
console.log("\nProgram and review coverage - 2026");
const prog = (p: string | null) => current.expenseByProgram.find((r) => r.program === p);
check("Community Program total", prog("Community Program")?.total ?? 0, 300_000);
check("Digital Services total", prog("Digital Services")?.total ?? 0, 20_000);
check("Operations program total", prog("Operations")?.total ?? 0, 30_000);
check("unassigned program total", prog(null)?.total ?? 0, 40_000);
check("program grid = total expenses", current.expenseByProgram.reduce((s, r) => s + r.total, 0), current.expenseTotal);
check("program grid direct = federal direct", current.expenseByProgram.reduce((s, r) => s + r.direct, 0), 300_000);
check("both signatures (amount)", current.review.bothAmount, 310_000);
check("review applicable = all expenses", current.review.applicableAmount, current.expenseTotal);
if (!current.hasPrograms) { console.log("  FAIL  2026 book should record programs"); failures++; }
if (prior.hasPrograms) { console.log("  FAIL  2025 book should not record programs"); failures++; }
if (prior.review.applicable !== 0) { console.log("  FAIL  2025 book should have no reviewer columns"); failures++; }

console.log("\nAt a glance");
const glance = summarize(ctx);
check("glance months elapsed", glance.monthly.length, 11);
check("glance monthly expense = total", glance.monthly.reduce((s, m) => s + m.expense, 0), current.expenseTotal);
check("glance monthly income = total revenue", glance.monthly.reduce((s, m) => s + m.income, 0), current.otherRevenueTotal);
console.log(`  info  ${glance.flags.length} flags raised, ${glance.headline.length} headline metrics`);
for (const f of glance.flags) console.log(`        · ${f.slice(0, 96)}`);

// the breakdown pivots this fact table on any two dimensions, so every possible
// cross has to add back to total expenses. check each dimension independently:
// if one drops or double-counts a row, its column total stops tying.
console.log("\nBreakdown fact table");
const facts = buildFacts(ctx);
check("facts = total expenses", facts.reduce((s, f) => s + f.amount, 0), current.expenseTotal);
check("fact count = expense lines", facts.length, current.transactions.filter((t) => t.type === "expense").length);
for (const dim of FACT_DIMENSIONS) {
  const byKey = new Map<string, number>();
  for (const f of facts) byKey.set(f[dim.id], (byKey.get(f[dim.id]) ?? 0) + f.amount);
  check(`  grouped by ${dim.label} ties`, [...byKey.values()].reduce((a, b) => a + b, 0), current.expenseTotal);
}
const progFacts = new Map<string, number>();
for (const f of facts) progFacts.set(f.program, (progFacts.get(f.program) ?? 0) + f.amount);
check("facts Community Program = program grid", progFacts.get("Community Program") ?? 0, 300_000);
check("facts unassigned = program grid unassigned", progFacts.get("Not assigned") ?? 0, 40_000);

console.log("\nDocuments");
for (const doc of docs) {
  const rows = doc.tables.reduce((n, t) => n + t.rows.length, 0);
  console.log(`  ok    ${doc.id.padEnd(24)} ${String(rows).padStart(4)} rows, ${doc.notes.length} notes`);
  if (!doc.title || !doc.subtitle || rows === 0) {
    console.log(`  FAIL  ${doc.id} is missing a title, period, or rows`);
    failures++;
  }
}

// ---------------------------------------------------------------------------
// Ledger-layout mapping (2026+ sheets): bucket/category from a Ledger row, and
// natural lines read back off the 990-numbered expense codes.
// ---------------------------------------------------------------------------

console.log("\nLedger mapping");
const { ledgerBucketCategory } = await import("../src/lib/financials/source");
const { naturalLineFromCode } = await import("../src/lib/financials/classify");

const lrow = (over: Partial<import("../src/lib/ledger").LedgerRow>): import("../src/lib/ledger").LedgerRow => ({
  row: 10, date: "2026-03-01", amount: -100, description: "x", bucket: "Community Program",
  grantCategory: "", expenseCode: "", revenueCode: "", receipt: "", transfer: "",
  invoice: "", aDate: "", bDate: "", notes: "", ...over,
});

const cases: [string, { bucket: string; category: string }, { bucket: string; category: string }][] = [
  ["grant direct row", ledgerBucketCategory(lrow({ grantCategory: "Project Funds", expenseCode: "1: Community Grants" })), { bucket: "direct", category: "Project Funds" }],
  ["grant transfer credit", ledgerBucketCategory(lrow({ amount: 19_382.03, grantCategory: "Grant Transfer", revenueCode: "1e: Federal Grants" })), { bucket: "direct", category: "Grant Transfer" }],
  ["indirect row", ledgerBucketCategory(lrow({ grantCategory: "Indirect Funds", expenseCode: "14: Technology" })), { bucket: "indirect", category: "14: Technology" }],
  ["general debit", ledgerBucketCategory(lrow({ expenseCode: "24e: Misc" })), { bucket: "general", category: "24e: Misc" }],
  ["general credit", ledgerBucketCategory(lrow({ amount: 35, revenueCode: "1f: Individual & Corporate Contributions" })), { bucket: "general", category: "1f: Individual & Corporate Contributions" }],
  ["uncoded general debit", ledgerBucketCategory(lrow({})), { bucket: "general", category: "Uncategorized" }],
];
for (const [name, got, want] of cases) {
  if (got.bucket === want.bucket && got.category === want.category) {
    console.log(`  ok    ${name}: ${got.bucket} | ${got.category}`);
  } else {
    console.log(`  FAIL  ${name}: got ${got.bucket}|${got.category}, want ${want.bucket}|${want.category}`);
    failures++;
  }
}

const codeCases: [string, string | null][] = [
  ["14: Technology", "it"],
  ["11g: Contractors and consultants", "fees-other"],
  ["10: Payroll Taxes", "payroll-taxes"],
  ["24e: Misc", "other"],
  ["9: Healthcare", "benefits"],
  ["1: Community Grants", "grants-orgs"],
  ["Program stipends", null],
];
for (const [cat, want] of codeCases) {
  const got = naturalLineFromCode(cat);
  if (got === want) console.log(`  ok    "${cat}" → ${got ?? "(no code)"}`);
  else { console.log(`  FAIL  "${cat}": got ${got}, want ${want}`); failures++; }
}

// ---------------------------------------------------------------------------
// optional HTML dump for eyeballing the print layout
// ---------------------------------------------------------------------------

const htmlFlag = process.argv.indexOf("--html");
if (htmlFlag !== -1) {
  const out = process.argv[htmlFlag + 1];
  if (!out) throw new Error("--html needs a file path");
  const html = renderPage(docs, {
    org: {
      name: "Example Organization",
      ein: "00-0000000",
      address: "Sample address for layout check",
      fiscalYearEnd: "December 31",
      preparedBy: "",
      reviewerA: "Reviewer A",
      reviewerB: "Reviewer B",
    },
    generatedAt: "2026-07-28T12:00:00Z",
    generatedBy: "check-financials.mts (synthetic data)",
    withPrintButton: true,
  });
  const { writeFileSync } = await import("node:fs");
  writeFileSync(out, html, "utf8");
  console.log(`\nWrote ${out} (${(html.length / 1024).toFixed(0)} KB)`);
}

console.log(failures === 0 ? "\nAll ties hold.\n" : `\n${failures} check(s) failed.\n`);
process.exit(failures === 0 ? 0 : 1);
