/**
 * financial statements built from the budget spreadsheet.
 *
 * ─── basis of accounting ───────────────────────────────────────────────────
 * the spreadsheet is a cash book. it records money moving in and out of bank
 * accounts and nothing else — no receivables, payables, prepaid expenses,
 * fixed assets, or depreciation. everything below is therefore the **cash
 * basis**, and every document says so in its header. these are management
 * reports and audit-prep schedules; they are not GAAP financial statements and
 * must not be presented as audited.
 *
 * ─── revenue and net assets ────────────────────────────────────────────────
 * revenue is every income transaction, grouped by category; there is no
 * grant-revenue-recognized-as-costs-incurred. net assets are simply cash: with
 * no receivables, payables, or advances on a cash book, there is nothing else
 * on the balance sheet, so change in net assets is revenue less expenses.
 *
 * ─── ties and differences ──────────────────────────────────────────────────
 * two independent records of the same year exist: the transaction register
 * (the Ledger tab on 2026+ books, month tabs on 2025), and the bank balance
 * snapshots on BSA_Balances. they will not
 * always agree. where a statement depends on both, the difference is printed as
 * its own line rather than absorbed into a total. a visible reconciling
 * difference is a question for the bookkeeper; a hidden one is a restatement.
 */

import { type Bucket, type Program, type YearData, type Transaction } from "./source";
import { programFnMap, type ProgramConfig } from "./programs";
import { naturalLineLabel, naturalLineFromCode, sheetFunction, NATURAL_LINES } from "./classify";

// ---------------------------------------------------------------------------
// document model — the renderer knows only this shape
// ---------------------------------------------------------------------------

export type RowKind = "normal" | "subtotal" | "total" | "section" | "spacer";

export interface StatementRow {
  label: string;
  values: (number | string | null)[];
  kind?: RowKind;
  indent?: number;
  /** footnote marker appended to the label, e.g. "a". */
  marker?: string;
}

export interface StatementTable {
  caption?: string;
  columns: string[];
  rows: StatementRow[];
  /** per-column alignment for the value columns. defaults to all right. */
  align?: ("left" | "right")[];
  /** widen to landscape when printed. */
  wide?: boolean;
}

export interface StatementDoc {
  id: string;
  title: string;
  subtitle: string;
  tables: StatementTable[];
  notes: string[];
}

// ---------------------------------------------------------------------------
// derivation
// ---------------------------------------------------------------------------

export interface Derived {
  year: number;
  /** transactions restricted to the year, so a stray date can't leak in. */
  transactions: Transaction[];
  cash: number;
  cashByAccount: { account: string; balance: number }[];
  /** on a cash book with no accrual items, net assets equal cash. */
  netAssets: number;
  /**
   * all income for the year, grouped by category. on the cash basis every
   * income transaction is revenue; the field name is kept to avoid a rename
   * ripple through the builders.
   */
  otherRevenue: { category: string; amount: number }[];
  otherRevenueTotal: number;
  expenseByPair: { bucket: Bucket; category: string; amount: number }[];
  expenseTotal: number;
  /** first and last bank snapshot inside the year, when present. */
  openingBalance: number | null;
  closingBalance: number | null;
  /**
   * spend by org line (Ledger column D), each split across the grant buckets.
   * `program: null` is the unassigned remainder — 2025 rows, which have no such
   * column, and any 2026 row whose D is blank. it is reported, never spread.
   */
  expenseByProgram: ProgramRow[];
  /** whether the year's book records programs at all (2025 books do not). */
  hasPrograms: boolean;
  /** the configured program taxonomy, carried through for ordering + classifying. */
  programs: ProgramConfig[];
  /** two-signature review coverage over the year's expense rows. */
  review: ReviewCoverage;
}

export interface ProgramRow {
  program: Program | null;
  direct: number;
  indirect: number;
  general: number;
  total: number;
}

export interface ReviewCoverage {
  /** rows the layout can answer for — expense rows on a Ledger-based book. */
  applicable: number;
  applicableAmount: number;
  a: number;
  aAmount: number;
  b: number;
  bAmount: number;
  /** signed off by both — the only state that counts as reviewed. */
  both: number;
  bothAmount: number;
}

const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);

/** "12.4%" of a whole, or an em dash when the whole is zero. */
function pctOf(part: number, whole: number): string {
  return whole ? `${((part / whole) * 100).toFixed(1)}%` : "—";
}

/** "A", "A and B", or "A, B and C". empty list → "". */
function andList(items: string[]): string {
  if (items.length === 0) return "";
  if (items.length === 1) return items[0];
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

export function derive(data: YearData): Derived {
  const yearPrefix = String(data.year);
  const transactions = data.transactions.filter((t) => t.date.startsWith(yearPrefix));

  const cash = data.generalFund.accountBalance;

  const expenses = transactions.filter((t) => t.type === "expense");
  const income = transactions.filter((t) => t.type === "income");

  const pairTotals = new Map<string, { bucket: Bucket; category: string; amount: number }>();
  for (const t of expenses) {
    const k = `${t.bucket}|${t.category}`;
    const existing = pairTotals.get(k);
    if (existing) existing.amount += Math.abs(t.amount);
    else pairTotals.set(k, { bucket: t.bucket, category: t.category, amount: Math.abs(t.amount) });
  }
  const expenseByPair = [...pairTotals.values()].sort(
    (a, b) => a.bucket.localeCompare(b.bucket) || b.amount - a.amount
  );

  // cash basis: every income transaction is revenue, in every bucket.
  const otherRevenueMap = new Map<string, number>();
  for (const t of income) {
    otherRevenueMap.set(t.category, (otherRevenueMap.get(t.category) ?? 0) + t.amount);
  }
  const otherRevenue = [...otherRevenueMap.entries()]
    .map(([category, amount]) => ({ category, amount }))
    .sort((a, b) => b.amount - a.amount);

  const inYear = data.balanceHistory.filter((b) => b.date.startsWith(yearPrefix));

  // spend by org line. every expense lands in exactly one program row and one
  // bucket column, so the grid's total is the expense total by construction.
  const programMap = new Map<string, ProgramRow>();
  for (const t of expenses) {
    const key = t.program ?? "";
    const row =
      programMap.get(key) ??
      { program: t.program ?? null, direct: 0, indirect: 0, general: 0, total: 0 };
    const amt = Math.abs(t.amount);
    row[t.bucket] += amt;
    row.total += amt;
    programMap.set(key, row);
  }
  // order by the configured program list; the unassigned remainder sorts last.
  const order: (Program | null)[] = [...data.programs.map((p) => p.name), null];
  const expenseByProgram = [...programMap.values()].sort(
    (a, b) => order.indexOf(a.program) - order.indexOf(b.program)
  );

  const reviewable = expenses.filter((t) => t.reviewedA !== undefined);
  const amt = (ts: Transaction[]) => sum(ts.map((t) => Math.abs(t.amount)));
  const a = reviewable.filter((t) => t.reviewedA);
  const b = reviewable.filter((t) => t.reviewedB);
  const both = reviewable.filter((t) => t.reviewedA && t.reviewedB);
  const review: ReviewCoverage = {
    applicable: reviewable.length,
    applicableAmount: amt(reviewable),
    a: a.length,
    aAmount: amt(a),
    b: b.length,
    bAmount: amt(b),
    both: both.length,
    bothAmount: amt(both),
  };

  return {
    year: data.year,
    transactions,
    cash,
    cashByAccount: [...data.generalFund.accountBalances].sort((a, b) => b.balance - a.balance),
    netAssets: cash,
    otherRevenue,
    otherRevenueTotal: sum(otherRevenue.map((r) => r.amount)),
    expenseByPair,
    expenseTotal: sum(expenses.map((t) => Math.abs(t.amount))),
    openingBalance: inYear.length ? inYear[0].balance : null,
    closingBalance: inYear.length ? inYear[inYear.length - 1].balance : null,
    expenseByProgram,
    hasPrograms: expenseByProgram.some((r) => r.program !== null),
    programs: data.programs,
    review,
  };
}

// ---------------------------------------------------------------------------
// functional expense allocation
// ---------------------------------------------------------------------------

export interface FunctionalTotals {
  program: number;
  mg: number;
  fundraising: number;
  /** spend the sheet can't place in a column. reported, never spread. */
  unclassified: number;
  total: number;
}

export interface FunctionalRow extends FunctionalTotals {
  naturalLine: string;
  label: string;
}

/** one reason a row couldn't be classified, with what it costs. */
export interface FunctionalGap {
  reason: "no-program" | "no-code";
  bucket: Bucket;
  category: string;
  amount: number;
  rows: number;
}

export interface FunctionalResult {
  rows: FunctionalRow[];
  totals: FunctionalTotals;
  /** what the sheet couldn't answer, worst first. */
  gaps: FunctionalGap[];
}

/**
 * allocate per transaction, because one 990 code can span several programs: a
 * code like technology may be charged to several programs in the same year, and
 * those don't all land in the same Part IX column. rolling up to the code first
 * and then applying one split would average that away.
 */
export function allocateFunctional(d: Derived): FunctionalResult {
  const byLine = new Map<string, FunctionalRow>();
  const gapMap = new Map<string, FunctionalGap>();
  const fnMap = programFnMap(d.programs);

  for (const t of d.transactions) {
    if (t.type !== "expense") continue;
    const amount = Math.abs(t.amount);

    // the 990 code in column F decides the natural line. rows with no code fall
    // back to reading one out of the category, which is all the 2025 month tabs
    // can offer, and land on "other" when even that says nothing.
    const fromCode = t.code ? naturalLineFromCode(t.code) : null;
    const naturalLine = fromCode ?? naturalLineFromCode(t.category) ?? "other";
    const { split, classified } = sheetFunction(t.bucket, t.program, naturalLine, fnMap);

    const row =
      byLine.get(naturalLine) ??
      { naturalLine, label: naturalLineLabel(naturalLine),
        program: 0, mg: 0, fundraising: 0, unclassified: 0, total: 0 };
    row.program += (amount * split.program) / 100;
    row.mg += (amount * split.mg) / 100;
    row.fundraising += (amount * split.fundraising) / 100;
    if (!classified) row.unclassified += amount;
    row.total += amount;
    byLine.set(naturalLine, row);

    if (!classified || !fromCode) {
      const reason: FunctionalGap["reason"] = !classified ? "no-program" : "no-code";
      const k = `${reason}|${t.bucket}|${t.category}`;
      const g = gapMap.get(k) ?? { reason, bucket: t.bucket, category: t.category, amount: 0, rows: 0 };
      g.amount += amount;
      g.rows += 1;
      gapMap.set(k, g);
    }
  }

  // present in Form 990 Part IX order, not discovery order.
  const order = NATURAL_LINES.map((l) => l.code);
  const rows = [...byLine.values()].sort(
    (a, b) => order.indexOf(a.naturalLine) - order.indexOf(b.naturalLine)
  );

  const totals: FunctionalTotals = {
    program: sum(rows.map((r) => r.program)),
    mg: sum(rows.map((r) => r.mg)),
    fundraising: sum(rows.map((r) => r.fundraising)),
    unclassified: sum(rows.map((r) => r.unclassified)),
    total: sum(rows.map((r) => r.total)),
  };

  return { rows, totals, gaps: [...gapMap.values()].sort((a, b) => b.amount - a.amount) };
}

// ---------------------------------------------------------------------------
// shared context passed to every builder
// ---------------------------------------------------------------------------

export interface BuildContext {
  current: Derived;
  prior: Derived | null;
  currentRaw: YearData;
  functional: FunctionalResult;
  priorFunctional: FunctionalResult | null;
  /** configured display names for the two positional reviewer slots. */
  reviewers: { a: string; b: string };
}

/** `[current, prior]` or `[current]` — every statement uses the same shape. */
function cols(ctx: BuildContext, suffix = ""): string[] {
  const c = `${ctx.current.year}${suffix}`;
  return ctx.prior ? [c, `${ctx.prior.year}${suffix}`] : [c];
}

function pair(ctx: BuildContext, cur: number, prior: (p: Derived) => number): (number | null)[] {
  return ctx.prior ? [cur, prior(ctx.prior)] : [cur];
}

const BASIS_NOTE =
  "Prepared on the cash basis of accounting. Receivables, payables, prepaid expenses, and capital assets are not recorded. These statements have not been audited, reviewed, or compiled by an independent accountant.";

// ---------------------------------------------------------------------------
// 1. statement of financial position
// ---------------------------------------------------------------------------

export function buildFinancialPosition(ctx: BuildContext): StatementDoc {
  const { current: c, prior: p } = ctx;
  const rows: StatementRow[] = [];

  rows.push({ label: "ASSETS", values: [], kind: "section" });
  rows.push({ label: "Cash and cash equivalents", values: [], kind: "normal", indent: 1 });
  for (const acct of c.cashByAccount) {
    const priorAcct = p?.cashByAccount.find((a) => a.account === acct.account);
    rows.push({
      label: acct.account,
      values: p ? [acct.balance, priorAcct?.balance ?? 0] : [acct.balance],
      indent: 2,
    });
  }
  rows.push({
    label: "Total cash and cash equivalents",
    values: pair(ctx, c.cash, (x) => x.cash),
    kind: "subtotal",
    indent: 1,
  });

  rows.push({
    label: "TOTAL ASSETS",
    values: pair(ctx, c.cash, (x) => x.cash),
    kind: "total",
  });

  rows.push({ label: "", values: [], kind: "spacer" });
  rows.push({ label: "LIABILITIES AND NET ASSETS", values: [], kind: "section" });
  rows.push({ label: "Liabilities", values: [], indent: 1 });
  rows.push({
    label: "Total liabilities",
    values: pair(ctx, 0, () => 0),
    kind: "subtotal",
    indent: 1,
  });

  rows.push({ label: "Net assets", values: [], indent: 1 });
  rows.push({
    label: "Without donor restrictions",
    values: pair(ctx, c.netAssets, (x) => x.netAssets),
    indent: 2,
  });
  rows.push({ label: "With donor restrictions", values: pair(ctx, 0, () => 0), indent: 2 });
  rows.push({
    label: "Total net assets",
    values: pair(ctx, c.netAssets, (x) => x.netAssets),
    kind: "subtotal",
    indent: 1,
  });
  rows.push({
    label: "TOTAL LIABILITIES AND NET ASSETS",
    values: pair(ctx, c.netAssets, (x) => x.netAssets),
    kind: "total",
  });

  return {
    id: "financial-position",
    title: "Statement of Financial Position",
    subtitle: p
      ? `As of December 31, ${c.year} and ${p.year}`
      : `As of December 31, ${c.year}`,
    tables: [{ columns: cols(ctx), rows }],
    notes: [
      BASIS_NOTE,
      "Cash balances are the most recent snapshot recorded for each account and are not adjusted for outstanding checks or deposits in transit.",
    ],
  };
}

// ---------------------------------------------------------------------------
// 2. statement of activities
// ---------------------------------------------------------------------------

export function buildActivities(ctx: BuildContext): StatementDoc {
  const { current: c, prior: p, functional: f, priorFunctional: pf } = ctx;
  const rows: StatementRow[] = [];

  const totalRevenue = c.otherRevenueTotal;
  const priorTotalRevenue = p ? p.otherRevenueTotal : 0;

  rows.push({ label: "REVENUE AND SUPPORT", values: [], kind: "section" });
  for (const r of c.otherRevenue) {
    const priorAmt = p?.otherRevenue.find((x) => x.category === r.category)?.amount ?? 0;
    rows.push({ label: r.category, values: p ? [r.amount, priorAmt] : [r.amount], indent: 1 });
  }
  rows.push({
    label: "Total revenue and support",
    values: p ? [totalRevenue, priorTotalRevenue] : [totalRevenue],
    kind: "subtotal",
  });

  rows.push({ label: "", values: [], kind: "spacer" });
  rows.push({ label: "EXPENSES", values: [], kind: "section" });
  rows.push({
    label: "Program services",
    values: p && pf ? [f.totals.program, pf.totals.program] : [f.totals.program],
    indent: 1,
  });
  rows.push({
    label: "Management and general",
    values: p && pf ? [f.totals.mg, pf.totals.mg] : [f.totals.mg],
    indent: 1,
  });
  rows.push({
    label: "Fundraising",
    values: p && pf ? [f.totals.fundraising, pf.totals.fundraising] : [f.totals.fundraising],
    indent: 1,
  });
  rows.push({
    label: "Total expenses",
    values: pair(ctx, c.expenseTotal, (x) => x.expenseTotal),
    kind: "subtotal",
    marker: "a",
  });

  const change = totalRevenue - c.expenseTotal;
  const priorChange = priorTotalRevenue - (p?.expenseTotal ?? 0);
  rows.push({ label: "", values: [], kind: "spacer" });
  rows.push({
    label: "CHANGE IN NET ASSETS",
    values: p ? [change, priorChange] : [change],
    kind: "subtotal",
  });

  // beginning net assets: the prior year's actual close when we have it,
  // otherwise derived. a derived figure is labelled as one.
  const beginning = p ? p.netAssets : c.netAssets - change;
  rows.push({
    label: p ? "Net assets, beginning of year" : "Net assets, beginning of year (derived)",
    values: p ? [beginning, ""] : [beginning],
    indent: 0,
    marker: p ? undefined : "b",
  });
  rows.push({
    label: "Net assets, end of year",
    values: p ? [c.netAssets, p.netAssets] : [c.netAssets],
    kind: "total",
  });

  const drift = beginning + change - c.netAssets;
  if (Math.abs(drift) >= 1) {
    rows.push({
      label: "Difference between rollforward and year-end net assets",
      values: p ? [drift, ""] : [drift],
      marker: "c",
    });
  }

  const notes = [
    BASIS_NOTE,
    "a — Expenses are presented by function here and by natural classification in the Statement of Functional Expenses. Both totals are drawn from the same transaction detail and agree.",
  ];
  if (!p) {
    notes.push(
      "b — No prior-year spreadsheet was available, so beginning net assets is derived as year-end net assets less the change for the year rather than carried forward from an actual prior-year close."
    );
  }
  if (Math.abs(drift) >= 1) {
    notes.push(
      "c — Beginning net assets plus the change for the year does not equal year-end net assets. The difference is shown rather than absorbed. It usually means the transaction register is incomplete relative to the bank balance snapshots, or that a prior-year item settled during the year. Investigate before filing."
    );
  }

  return {
    id: "activities",
    title: "Statement of Activities",
    subtitle: p
      ? `For the years ended December 31, ${c.year} and ${p.year}`
      : `For the year ended December 31, ${c.year}`,
    tables: [{ columns: cols(ctx), rows }],
    notes,
  };
}

// ---------------------------------------------------------------------------
// 3. statement of functional expenses
// ---------------------------------------------------------------------------

export function buildFunctionalExpenses(ctx: BuildContext): StatementDoc {
  const { current: c, functional: f } = ctx;
  // the programs configured into each function, for the allocation-basis prose.
  const progNames = c.programs.filter((p) => p.fn === "program").map((p) => p.name);
  const mgNames = c.programs.filter((p) => p.fn === "mg").map((p) => p.name);
  const progBasis = progNames.length ? `${andList(progNames)} spend, excluding indirect` : "Program-service spend, excluding indirect";
  const mgBasis = mgNames.length ? `Indirect funds, plus ${andList(mgNames)} spend` : "Indirect funds";
  const unc = f.totals.unclassified > 0;
  const vals = (r: FunctionalTotals) =>
    unc ? [r.program, r.mg, r.fundraising, r.unclassified, r.total]
        : [r.program, r.mg, r.fundraising, r.total];

  const rows: StatementRow[] = f.rows.map((r) => ({ label: r.label, values: vals(r) }));

  rows.push({ label: "TOTAL EXPENSES", values: vals(f.totals), kind: "total" });

  const pct = (n: number) => pctOf(n, f.totals.total);
  rows.push({
    label: "Percentage of total",
    values: unc
      ? [pct(f.totals.program), pct(f.totals.mg), pct(f.totals.fundraising), pct(f.totals.unclassified), "100.0%"]
      : [pct(f.totals.program), pct(f.totals.mg), pct(f.totals.fundraising), "100.0%"],
  });

  const tables: StatementTable[] = [
    {
      columns: unc
        ? ["Program Services", "Management & General", "Fundraising", "Unclassified", "Total"]
        : ["Program Services", "Management & General", "Fundraising", "Total"],
      rows,
    },
  ];

  // expenses by org line. the functional split above answers "what was it for";
  // this answers "which side of the house spent it", which is the question the
  // board and the 990's program-service descriptions actually ask.
  if (c.hasPrograms) {
    tables.push({
      caption: "Expenses by program — as charged in the ledger",
      columns: ["Direct", "Indirect", "General", "Total", "% of total"],
      rows: [
        ...c.expenseByProgram.map((r) => ({
          label: r.program ?? "Not assigned to a program",
          values: [
            r.direct,
            r.indirect,
            r.general,
            r.total,
            c.expenseTotal ? `${((r.total / c.expenseTotal) * 100).toFixed(1)}%` : "—",
          ],
          marker: r.program ? undefined : "p",
        })),
        {
          label: "TOTAL EXPENSES",
          kind: "total" as const,
          values: [
            sum(c.expenseByProgram.map((r) => r.direct)),
            sum(c.expenseByProgram.map((r) => r.indirect)),
            sum(c.expenseByProgram.map((r) => r.general)),
            sum(c.expenseByProgram.map((r) => r.total)),
            "100.0%",
          ],
        },
      ],
    });
  }

  // the audit trail: how the ledger's own columns decided each function. without
  // it the percentages above are unverifiable.
  tables.push({
    caption: "Allocation basis — how each cost was classified",
    columns: ["Amount", "% of total", "Basis"],
    align: ["right", "right", "left"],
    wide: true,
    rows: [
      { label: "Program services", kind: "section" as RowKind, values: ["", "", ""] },
      {
        label: progBasis,
        indent: 1,
        values: [f.totals.program, pctOf(f.totals.program, f.totals.total), "Program Category (column D)"],
      },
      { label: "Management & general", kind: "section" as RowKind, values: ["", "", ""] },
      {
        label: mgBasis,
        indent: 1,
        values: [f.totals.mg, pctOf(f.totals.mg, f.totals.total), "Grant Category (E) and Program Category (D)"],
      },
      { label: "Fundraising", kind: "section" as RowKind, values: ["", "", ""] },
      {
        label: "Costs coded to Form 990 line 11e",
        indent: 1,
        values: [f.totals.fundraising, pctOf(f.totals.fundraising, f.totals.total), "Expense code (column F)"],
      },
      ...(f.totals.unclassified > 0
        ? [
            { label: "Unclassified", kind: "section" as RowKind, values: ["", "", ""] },
            {
              label: "Rows the ledger does not classify",
              indent: 1,
              marker: "u",
              values: [
                f.totals.unclassified,
                pctOf(f.totals.unclassified, f.totals.total),
                "No Program Category recorded",
              ],
            },
          ]
        : []),
      { label: "TOTAL EXPENSES", kind: "total" as RowKind, values: [f.totals.total, "100.0%", ""] },
    ],
  });

  const notes = [
    BASIS_NOTE,
    `Function follows the ledger's fund and Program Category columns and the program taxonomy configured for the organization. A cost charged to a negotiated indirect rate is management and general, because an indirect pool is by definition the costs not directly attributable to a program.${
      progNames.length ? ` Spend on ${andList(progNames)} is program services.` : ""
    }${mgNames.length ? ` Spend on ${andList(mgNames)} is management and general.` : ""}`,
    "Each transaction is classified on its own row rather than through its category, because one Form 990 line can cover several programs that do not all land in the same functional column.",
  ];
  if (c.hasPrograms) {
    notes.push(
      "This understates program services. Professional development delivery is a program service, but the ledger's Program Category folds PD in with general administration under one value, and nothing in the book separates them. Splitting that value is what would let the PD share be claimed."
    );
  }
  if (f.totals.fundraising === 0) {
    notes.push(
      "No fundraising expense is reported because no cost carries Form 990 line 11e. Fundraising effort that sits inside contractor or payroll lines is therefore shown as program or management rather than fundraising. A return reporting contribution revenue and no fundraising cost invites a question."
    );
  }
  if (f.gaps.length) {
    const total = sum(f.gaps.filter((g) => g.reason === "no-program").map((g) => g.amount));
    if (total > 0) {
      notes.push(
        `u — ${fmtPlain(total)} of expense has no Program Category in the ledger, so the book does not say which function it belongs to. It is shown in its own column rather than distributed across the other three. Fill column D on those rows to clear it.`
      );
    }
  }

  return {
    id: "functional-expenses",
    title: "Statement of Functional Expenses",
    subtitle: `For the year ended December 31, ${c.year}`,
    tables,
    notes,
  };
}

// ---------------------------------------------------------------------------
// 4. statement of cash flows (direct method)
// ---------------------------------------------------------------------------

export function buildCashFlows(ctx: BuildContext): StatementDoc {
  const { current: c, prior: p } = ctx;
  const rows: StatementRow[] = [];

  // cash basis: cash in is every income transaction, cash out is every expense.
  const operatingNet = (x: Derived) => x.otherRevenueTotal - x.expenseTotal;

  rows.push({ label: "CASH FLOWS FROM OPERATING ACTIVITIES", values: [], kind: "section" });
  rows.push({
    label: "Cash received from revenue",
    values: pair(ctx, c.otherRevenueTotal, (x) => x.otherRevenueTotal),
    indent: 1,
  });
  rows.push({
    label: "Cash paid to employees, contractors, and suppliers",
    values: pair(ctx, -c.expenseTotal, (x) => -x.expenseTotal),
    indent: 1,
  });
  rows.push({
    label: "Net cash provided by (used in) operating activities",
    values: pair(ctx, operatingNet(c), operatingNet),
    kind: "subtotal",
  });

  rows.push({ label: "", values: [], kind: "spacer" });
  rows.push({
    label: "NET INCREASE (DECREASE) IN CASH",
    values: pair(ctx, operatingNet(c), operatingNet),
    kind: "subtotal",
  });

  // beginning cash: prior year's close if we have it, else the first bank
  // snapshot inside the year.
  const beginningCash = p ? p.cash : c.openingBalance;
  if (beginningCash !== null) {
    rows.push({
      label: p ? "Cash, beginning of year" : "Cash, beginning of year (first recorded balance)",
      values: p ? [beginningCash, ""] : [beginningCash],
      marker: p ? undefined : "a",
    });
  }
  rows.push({
    label: "Cash, end of year",
    values: pair(ctx, c.cash, (x) => x.cash),
    kind: "total",
  });

  const tables: StatementTable[] = [{ columns: cols(ctx), rows }];
  const notes = [BASIS_NOTE];
  if (!p && beginningCash !== null) {
    notes.push(
      "a — No prior-year spreadsheet was available, so beginning cash is the earliest bank balance snapshot recorded during the year rather than a prior-year closing balance."
    );
  }

  return {
    id: "cash-flows",
    title: "Statement of Cash Flows",
    subtitle: p
      ? `For the years ended December 31, ${c.year} and ${p.year}`
      : `For the year ended December 31, ${c.year}`,
    tables,
    notes,
  };
}

// ---------------------------------------------------------------------------
// 5. budget vs. actual
// ---------------------------------------------------------------------------

export function buildBudgetVsActual(ctx: BuildContext): StatementDoc {
  const { current: c, currentRaw } = ctx;

  const rows: StatementRow[] = currentRaw.buckets.map((b) => {
    const used = b.allocated ? (b.spent / b.allocated) * 100 : 0;
    return {
      label: b.label,
      values: [b.allocated, b.spent, b.allocated - b.spent, `${used.toFixed(1)}%`],
    };
  });

  const totalAllocated = sum(currentRaw.buckets.map((b) => b.allocated));
  const totalSpent = sum(currentRaw.buckets.map((b) => b.spent));
  rows.push({
    label: "TOTAL",
    values: [
      totalAllocated,
      totalSpent,
      totalAllocated - totalSpent,
      totalAllocated ? `${((totalSpent / totalAllocated) * 100).toFixed(1)}%` : "—",
    ],
    kind: "total",
  });

  return {
    id: "budget-vs-actual",
    title: "Budget and Actual — by Fund",
    subtitle: `For the year ended December 31, ${c.year}`,
    tables: [
      {
        columns: ["Budget", "Actual", "Remaining", "% Used"],
        rows,
      },
    ],
    notes: [
      BASIS_NOTE,
      `Direct and indirect budget figures are the ${c.year} amounts from the award's approved budget narrative, not the spreadsheet's projection tab. Actual amounts are the totals of the transactions recorded in the spreadsheet.`,
      "The General Fund budget is a forward-looking figure: current unrestricted cash plus confirmed incoming support less confirmed commitments. It is a planning number, not an approved appropriation.",
      "This schedule is for internal and board use. It is not a required financial statement and is not part of a Form 990 filing.",
    ],
  };
}

// ---------------------------------------------------------------------------
// 7. transaction register
// ---------------------------------------------------------------------------

export function buildTransactionRegister(ctx: BuildContext): StatementDoc {
  const { current: c } = ctx;
  const sorted = [...c.transactions].sort(
    (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)
  );

  // review state is two signatures, so it has three meanings, not two: both,
  // one of them (say who), or neither. collapsing that to a tick would hide a
  // half-reviewed row, which is exactly the row worth looking at.
  const reviewMark = (t: Transaction): string => {
    if (t.reviewedA === undefined) return "";
    if (t.reviewedA && t.reviewedB) return "Both";
    if (t.reviewedA) return ctx.reviewers.a;
    if (t.reviewedB) return ctx.reviewers.b;
    return "—";
  };

  let running = 0;
  const rows: StatementRow[] = sorted.map((t) => {
    running += t.amount;
    return {
      label: t.date,
      values: [
        t.description,
        t.category,
        bucketLabel(t.bucket),
        t.program ?? "",
        t.doeDrawId ?? "",
        t.type === "expense" ? (t.receipt ? "Yes" : "—") : "",
        reviewMark(t),
        t.sheet && t.row ? `${t.sheet}!${t.row}` : "",
        t.amount,
        running,
      ],
    };
  });

  rows.push({
    label: "TOTAL",
    values: [
      `${sorted.length} transactions`,
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      sum(sorted.map((t) => t.amount)),
      running,
    ],
    kind: "total",
  });

  const missing = sorted.filter((t) => t.type === "expense" && !t.receipt).length;
  const notes = [
    BASIS_NOTE,
    "Every line traces to a row of the budget spreadsheet's transaction register; the Source column gives the tab and row number.",
    "The running total is the cumulative net of the transactions listed. It is not a bank balance and does not include any opening balance.",
  ];
  if (missing > 0) {
    notes.push(
      `${missing} expense lines have no receipt attached. Attach them from the Receipts tab before the audit — missing documentation is the most common finding on a small-nonprofit engagement.`
    );
  }
  const rv = c.review;
  if (rv.applicable) {
    notes.push(
      `Reviewed shows the two sign-off columns on the ledger. ${rv.both} of ${rv.applicable} expense lines (${fmtPlain(rv.bothAmount)} of ${fmtPlain(rv.applicableAmount)}) carry both signatures; a line showing one name has been signed by that reviewer only.`
    );
  } else {
    notes.push(
      "This year's book has no reviewer sign-off columns, so the Reviewed column is blank throughout. Only the Ledger layout used from 2026 records them."
    );
  }

  return {
    id: "transaction-register",
    title: "Transaction Register",
    subtitle: `For the year ended December 31, ${c.year}`,
    tables: [
      {
        columns: [
          "Description", "Category", "Fund", "Program", "Draw",
          "Receipt", "Reviewed", "Source", "Amount", "Running total",
        ],
        align: [
          "left", "left", "left", "left", "left",
          "left", "left", "left", "right", "right",
        ],
        wide: true,
        rows,
      },
    ],
    notes,
  };
}

// ---------------------------------------------------------------------------
// 8. cash and bank reconciliation
// ---------------------------------------------------------------------------

export function buildBankReconciliation(ctx: BuildContext): StatementDoc {
  const { current: c, currentRaw } = ctx;

  const acctRows: StatementRow[] = c.cashByAccount.map((a) => ({
    label: a.account,
    values: [a.balance],
  }));
  acctRows.push({ label: "Total cash per bank records", values: [c.cash], kind: "total" });

  const bridge: StatementRow[] = [
    { label: "Total cash per bank records", values: [c.cash] },
    {
      label: "Unrestricted cash available",
      values: [c.netAssets],
      kind: "total",
    },
  ];

  const history = currentRaw.balanceHistory.filter((b) => b.date.startsWith(String(c.year)));
  const monthEnds = new Map<string, { date: string; balance: number }>();
  for (const h of history) monthEnds.set(h.date.slice(0, 7), h);

  return {
    id: "bank-reconciliation",
    title: "Cash Position and Reconciliation",
    subtitle: `As of December 31, ${c.year}`,
    tables: [
      { caption: "Cash by account", columns: [`${c.year}`], rows: acctRows },
      { caption: "Reconciliation to unrestricted cash", columns: [`${c.year}`], rows: bridge },
      {
        caption: "Recorded balance by month",
        columns: ["Last recorded balance"],
        align: ["right"],
        rows: [...monthEnds.entries()]
          .sort((a, b) => a[0].localeCompare(b[0]))
          .map(([month, h]) => ({ label: `${month} (as of ${h.date})`, values: [h.balance] })),
      },
    ],
    notes: [
      BASIS_NOTE,
      "Balances are the most recent snapshot recorded for each account in the spreadsheet's balance tab. They are not adjusted for outstanding checks or deposits in transit, so this is not a formal bank reconciliation — it is the schedule an accountant would start one from.",
      "Monthly figures are the last balance recorded in each month, which may not fall on the final calendar day.",
    ],
  };
}

// ---------------------------------------------------------------------------
// 9. Form 990 worksheet
// ---------------------------------------------------------------------------

export function buildForm990Worksheet(ctx: BuildContext): StatementDoc {
  const { current: c, functional: f } = ctx;

  const revenueRows: StatementRow[] = [
    ...c.otherRevenue.map((r) => ({
      label: `1 — Contributions and other support: ${r.category}`,
      values: [r.amount] as (number | string | null)[],
      indent: 0,
    })),
    {
      label: "12 — Total revenue",
      values: [c.otherRevenueTotal],
      kind: "total" as RowKind,
    },
  ];

  const unc990 = f.totals.unclassified > 0;
  const row990 = (r: FunctionalTotals) =>
    unc990 ? [r.program, r.mg, r.fundraising, r.unclassified, r.total]
           : [r.program, r.mg, r.fundraising, r.total];
  const expenseRows: StatementRow[] = f.rows.map((r) => ({ label: r.label, values: row990(r) }));
  expenseRows.push({
    label: "25 — Total functional expenses",
    values: row990(f.totals),
    kind: "total",
  });

  const netAssetRows: StatementRow[] = [
    { label: "Part X line 1 — Cash, non-interest-bearing", values: [c.cash] },
    { label: "Part X line 16 — Total assets", values: [c.cash], kind: "subtotal" },
    { label: "Part X line 25 — Total liabilities", values: [0] },
    { label: "Part X line 27 — Net assets without donor restrictions", values: [c.netAssets] },
    { label: "Part X line 28 — Net assets with donor restrictions", values: [0] },
    { label: "Part X line 33 — Total liabilities and net assets", values: [c.netAssets], kind: "total" },
  ];

  // Part III wants each program service described and costed separately. the
  // ledger's Program Category is the only place that split exists, so surface it
  // here rather than making the preparer re-derive it from the register.
  const programTables: StatementTable[] = [];
  if (c.hasPrograms) {
    programTables.push({
      caption: "Part III — Program service accomplishments (expenses by program)",
      columns: ["Total expenses", "% of total"],
      rows: [
        ...c.expenseByProgram.map((r) => ({
          label: r.program ?? "Not assigned to a program",
          values: [r.total, pctOf(r.total, c.expenseTotal)],
        })),
        {
          label: "Total",
          values: [c.expenseTotal, "100.0%"],
          kind: "total" as RowKind,
        },
      ],
    });
  }

  return {
    id: "form-990-worksheet",
    title: "Form 990 Preparation Worksheet",
    subtitle: `Tax year ended December 31, ${c.year}`,
    tables: [
      { caption: "Part VIII — Statement of Revenue", columns: ["Total revenue"], rows: revenueRows },
      ...programTables,
      {
        caption: "Part IX — Statement of Functional Expenses",
        columns: unc990
          ? ["(B) Program", "(C) Management & general", "(D) Fundraising", "Unclassified", "(A) Total"]
          : ["(B) Program", "(C) Management & general", "(D) Fundraising", "(A) Total"],
        rows: expenseRows,
        wide: true,
      },
      { caption: "Part X — Balance Sheet (end of year)", columns: ["Amount"], rows: netAssetRows },
    ],
    notes: [
      BASIS_NOTE,
      "This worksheet is a transcription aid for whoever prepares the return. It is not a substitute for the return and does not cover Parts I–VII, Schedule A public support, Schedule B contributors, or Schedule O narratives.",
      "Part VIII revenue is every income transaction recorded for the year, grouped by category. A preparer may need to split these across the return's own revenue lines (contributions, program service revenue, investment income).",
      "Part X figures are cash basis. A return prepared on the accrual basis will need accounts payable, accrued payroll, and any capital assets added.",
      f.totals.unclassified > 0
        ? `${fmtPlain(f.totals.unclassified)} of expense has no Program Category in the ledger and so is not in columns (B), (C) or (D). It is shown in its own column and must be assigned before the return is filed — Part IX has no such column.`
        : "Every expense is classified by the ledger's own columns; Part IX (B), (C) and (D) add to the total.",
      c.hasPrograms
        ? "The Part III table splits expenses by the Program Category recorded on each ledger row. It is a starting point for the program service descriptions, not the descriptions themselves — Part III still needs a narrative for each program and the revenue attributable to it."
        : "This year's book does not record a program on each row, so no Part III split is offered. Part III will need to be built by hand.",
    ],
  };
}

// ---------------------------------------------------------------------------
// at a glance
// ---------------------------------------------------------------------------
//
// derived from the same `Derived` the statements are built from, so the summary
// on screen can never disagree with the documents printed underneath it. nothing
// here reads the spreadsheet's own At-a-Glance tab: two independent numbers for
// the same thing is how a reporting layer starts lying.

export interface GlanceMetric {
  key: string;
  label: string;
  value: number;
  /** how to render it. counts and percentages are not money. */
  format: "money" | "count" | "percent";
  hint: string;
  tone: "neutral" | "good" | "warn" | "bad";
}

export interface MonthPoint {
  month: string; // YYYY-MM
  income: number;
  expense: number;
  net: number;
}

export interface Glance {
  year: number;
  headline: GlanceMetric[];
  programs: ProgramRow[];
  hasPrograms: boolean;
  monthly: MonthPoint[];
  /** things a person should act on, worst first. empty when the book is clean. */
  flags: string[];
}

const MONTH_KEYS = (year: number) =>
  Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);

export function summarize(ctx: BuildContext): Glance {
  const { current: c, functional: f } = ctx;

  const monthly: MonthPoint[] = MONTH_KEYS(c.year).map((month) => ({
    month, income: 0, expense: 0, net: 0,
  }));
  const byMonth = new Map(monthly.map((m) => [m.month, m]));
  for (const t of c.transactions) {
    const m = byMonth.get(t.date.slice(0, 7));
    if (!m) continue;
    if (t.type === "income") m.income += t.amount;
    else m.expense += Math.abs(t.amount);
    m.net = m.income - m.expense;
  }

  // only months that have happened. a flat line to December reads as a forecast.
  const lastMonth = c.transactions.reduce((mx, t) => (t.date > mx ? t.date : mx), "").slice(0, 7);
  const live = monthly.filter((m) => !lastMonth || m.month <= lastMonth);

  const rv = c.review;
  const expenses = c.transactions.filter((t) => t.type === "expense");
  const withReceipt = expenses.filter((t) => t.receipt).length;
  const monthsElapsed = live.length || 1;
  const generalBurn = sum(
    expenses.filter((t) => t.bucket === "general").map((t) => Math.abs(t.amount))
  );

  const headline: GlanceMetric[] = [
    {
      key: "cash", label: "Cash on hand", value: c.cash, format: "money",
      hint: "Across every account, at the latest bank snapshot.",
      tone: c.cash > 0 ? "neutral" : "bad",
    },
    {
      key: "net-assets", label: "Net assets", value: c.netAssets, format: "money",
      hint: "Cash on the cash basis. All of it unrestricted.",
      tone: c.netAssets > 0 ? "good" : "bad",
    },
    {
      key: "revenue", label: "Total revenue", value: c.otherRevenueTotal, format: "money",
      hint: "Every income transaction recorded for the year.",
      tone: "neutral",
    },
    {
      key: "expenses", label: "Total expenses", value: c.expenseTotal, format: "money",
      hint: "Every expense transaction recorded for the year.",
      tone: "neutral",
    },
    {
      key: "burn", label: "Monthly burn", value: generalBurn / monthsElapsed, format: "money",
      hint: `General-fund spend only, over ${monthsElapsed} month${monthsElapsed === 1 ? "" : "s"}. Grant pass-throughs excluded.`,
      tone: "neutral",
    },
    {
      key: "receipts", label: "Receipts attached", value: pct(withReceipt, expenses.length), format: "percent",
      hint: `${withReceipt} of ${expenses.length} expense lines.`,
      tone: pct(withReceipt, expenses.length) >= 90 ? "good" : "warn",
    },
    {
      key: "review", label: "Both signatures", value: pct(rv.both, rv.applicable), format: "percent",
      hint: rv.applicable
        ? `${rv.both} of ${rv.applicable} expense lines signed by ${ctx.reviewers.a} and ${ctx.reviewers.b}.`
        : "This year's book has no reviewer columns.",
      tone: rv.applicable === 0 ? "neutral" : pct(rv.both, rv.applicable) >= 90 ? "good" : "warn",
    },
  ];

  const flags: string[] = [];
  if (f.totals.unclassified > 0) {
    flags.push(
      `${fmtPlain(f.totals.unclassified)} of expense has no Program Category, so the ledger can't say whether it is program, management or fundraising. Form 990 Part IX has no column for it.`
    );
  }
  const noCode = sum(f.gaps.filter((g) => g.reason === "no-code").map((g) => g.amount));
  if (noCode > 0) {
    flags.push(
      `${fmtPlain(noCode)} of expense has no Form 990 code in column F, so its natural line is inferred from the category rather than recorded.`
    );
  }
  const missingReceipts = expenses.length - withReceipt;
  if (missingReceipts) {
    flags.push(`${missingReceipts} expense lines have no receipt attached.`);
  }
  if (rv.applicable && rv.both < rv.applicable) {
    flags.push(
      `${rv.applicable - rv.both} expense lines are missing at least one reviewer signature.`
    );
  }
  const unassigned = c.expenseByProgram.find((r) => r.program === null);
  if (c.hasPrograms && unassigned) {
    flags.push(
      `${fmtPlain(unassigned.total)} of expense has no Program Category, so it sits outside every program line.`
    );
  }

  return {
    year: c.year,
    headline,
    programs: c.expenseByProgram,
    hasPrograms: c.hasPrograms,
    monthly: live,
    flags,
  };
}

function pct(part: number, whole: number): number {
  return whole ? (part / whole) * 100 : 0;
}

// ---------------------------------------------------------------------------
// fact table
// ---------------------------------------------------------------------------
//
// every statement above answers one fixed question, because a printed document
// has to. "Technology across every program" is a different fixed question, and
// so is the next one — hardcoding each is how you end up with
// twenty tables and still not the cross somebody wants.
//
// so the year's expenses also ship as a flat fact table, one row per expense
// with all of its dimensions resolved, and the client pivots it. a year is
// under a thousand rows, which is nothing to send and instant to re-cut, so
// changing the question costs no round trip.

export const FACT_DIMENSIONS = [
  { id: "program", label: "Program" },
  { id: "fund", label: "Fund" },
  { id: "line", label: "990 line" },
  { id: "category", label: "Category" },
  { id: "month", label: "Month" },
  { id: "functional", label: "Function" },
] as const;

export type FactDimension = (typeof FACT_DIMENSIONS)[number]["id"];

/** one expense, with every dimension resolved to its display label. */
export type Fact = Record<FactDimension, string> & { amount: number };

export function buildFacts(ctx: BuildContext): Fact[] {
  const { current: c } = ctx;
  const fnMap = programFnMap(c.programs);
  const out: Fact[] = [];
  for (const t of c.transactions) {
    if (t.type !== "expense") continue;
    const naturalLine =
      (t.code ? naturalLineFromCode(t.code) : null) ?? naturalLineFromCode(t.category) ?? "other";
    const { split, classified } = sheetFunction(t.bucket, t.program, naturalLine, fnMap);
    // every row lands wholly in one function now, so a fact carries a label
    // rather than a rounded-off percentage.
    const fn = !classified
      ? "Unclassified"
      : split.fundraising
        ? "Fundraising"
        : split.program
          ? "Program services"
          : "Management & general";
    out.push({
      program: t.program ?? "Not assigned",
      fund: bucketLabel(t.bucket),
      line: naturalLineLabel(naturalLine),
      category: t.category || "Uncategorized",
      month: t.date.slice(0, 7),
      functional: fn,
      amount: Math.abs(t.amount),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// registry
// ---------------------------------------------------------------------------

export interface DocSpec {
  id: string;
  title: string;
  blurb: string;
  audience: string[];
  build: (ctx: BuildContext) => StatementDoc;
}

export const DOCUMENTS: DocSpec[] = [
  {
    id: "financial-position",
    title: "Statement of Financial Position",
    blurb: "Assets, liabilities, and net assets at year end. The nonprofit balance sheet.",
    audience: ["audit", "board"],
    build: buildFinancialPosition,
  },
  {
    id: "activities",
    title: "Statement of Activities",
    blurb: "Revenue and expenses for the year, and the resulting change in net assets.",
    audience: ["audit", "board"],
    build: buildActivities,
  },
  {
    id: "functional-expenses",
    title: "Statement of Functional Expenses",
    blurb: "Expenses cross-tabbed by natural category and by program, management, and fundraising.",
    audience: ["audit", "990"],
    build: buildFunctionalExpenses,
  },
  {
    id: "cash-flows",
    title: "Statement of Cash Flows",
    blurb: "Cash in and out for the year, direct method, reconciled to bank balances.",
    audience: ["audit", "board"],
    build: buildCashFlows,
  },
  {
    id: "budget-vs-actual",
    title: "Budget and Actual by Fund",
    blurb: "Approved budget against actual spend for each fund, with remaining balance.",
    audience: ["board", "grant"],
    build: buildBudgetVsActual,
  },
  {
    id: "bank-reconciliation",
    title: "Cash Position and Reconciliation",
    blurb: "Balance by account, the bridge to unrestricted cash, and month-by-month history.",
    audience: ["audit", "board"],
    build: buildBankReconciliation,
  },
  {
    id: "transaction-register",
    title: "Transaction Register",
    blurb: "Every transaction for the year with its source row and receipt status.",
    audience: ["audit"],
    build: buildTransactionRegister,
  },
  {
    id: "form-990-worksheet",
    title: "Form 990 Preparation Worksheet",
    blurb: "Parts VIII, IX, and X laid out for whoever prepares the return.",
    audience: ["990"],
    build: buildForm990Worksheet,
  },
];

export const AUDIENCES: { id: string; label: string }[] = [
  { id: "audit", label: "Audit & year-end" },
  { id: "990", label: "Form 990" },
  { id: "board", label: "Board reporting" },
  { id: "grant", label: "Grant reporting" },
];

// ---------------------------------------------------------------------------
// helpers shared with the renderer
// ---------------------------------------------------------------------------

export function bucketLabel(b: Bucket): string {
  return b === "direct" ? "Direct" : b === "indirect" ? "Indirect" : "General";
}

/** currency for prose inside notes, where the renderer's table formatter can't reach. */
export function fmtPlain(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}
