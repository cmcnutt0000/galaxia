/**
 * year-parameterized reader for the budget spreadsheets.
 *
 * this is the parsing that used to live inline in app/api/budget/route.ts. it
 * moved here because the Financials tab needs the same numbers for *any* year
 * (to print comparative statements), while the Budget tab only ever wanted the
 * current one. the route is now a thin caller.
 *
 * the book of record is a single "Ledger" tab (see lib/ledger.ts), read in one
 * request with bucket totals computed from the register itself, plus an optional
 * "Balances" tab for bank snapshots and optional Projected / Confirm
 * Projected tabs. see the sheet template in docs/.
 *
 * nothing here is year-aware by itself: the caller passes both the year and the
 * spreadsheet id, because the two are not always the same question. `/api/budget`
 * has always read `GOOGLE_SHEETS_BUDGET_ID` regardless of the calendar, and
 * changing that silently would repoint the Budget tab at a different book.
 *
 * server-only (talks to Google Sheets and Turso).
 */

import { getSheetValues, getSheetNames } from "@/lib/google-sheets";
import { LEDGER_TAB, getLedgerRows, type LedgerRow } from "@/lib/ledger";
import { env } from "@/lib/env";
import { getPrograms, matchProgram, type ProgramConfig } from "./programs";

/**
 * which spreadsheet holds a given year, and whether that's a real answer.
 *
 * `budgetSheetForYear` falls back to the default spreadsheet for any year it
 * doesn't know, which is fine for the Receipts tab (the user picked the year)
 * but dangerous here: a comparative column sourced from the fallback would
 * print the *current* year's book under last year's heading, or print zeros
 * once the date filter drops everything. callers need to know which they got.
 */
export function budgetSheetForYear(year: number): { id: string; explicit: boolean } {
  // looked up by name rather than from a hand-maintained list. a year that was
  // set in the environment but missing from the list read the default sheet -
  // the current year's book - under that year's heading, and nothing said so.
  const explicit = (env as unknown as Record<string, string | undefined>)[
    `GOOGLE_SHEETS_BUDGET_ID_${year}`
  ];
  if (explicit) return { id: explicit, explicit: true };
  return { id: env.GOOGLE_SHEETS_BUDGET_ID, explicit: false };
}

export type Bucket = "direct" | "indirect" | "general";

/**
 * the org line a row is charged to - the Ledger's "Program Category" (column D).
 *
 * this is a different question from `Bucket`. Bucket answers *which pot of grant
 * money* (direct / indirect / general, derived from the Grant Category in E);
 * Program answers *which side of the house* spent it. a single bill can be
 * indirect and tied to a program at the same time.
 *
 * a program is just its configured name. the set of programs (and how each maps
 * to a 990 functional column) is admin-configured - see `programs.ts`. a row
 * whose Program Category is blank or matches nothing configured resolves to
 * `null` rather than being guessed.
 */
export type Program = string;

export interface Transaction {
  id: string;
  date: string;
  description: string;
  category: string;
  amount: number;
  type: "income" | "expense";
  bucket: Bucket;
  /** Ledger column D (the configured program). null when it matches nothing. */
  program: Program | null;
  /**
   * Ledger column F - the 990-numbered expense code, e.g. "14: Technology".
   * this is what decides the natural line now; "" when the row has no code.
   */
  code: string;
  transferReference?: string;
  receipt?: boolean;
  /** reviewer sign-off (Ledger N and Q). undefined when the layout has none. */
  reviewedA?: boolean;
  reviewedB?: boolean;
  /** sheet + row this came from, so a register line can be traced back. */
  sheet?: string;
  row?: number;
}

export interface BucketSummary {
  bucket: Bucket;
  label: string;
  allocated: number;
  spent: number;
  remaining: number;
}

export interface ConfirmedProjection {
  description: string;
  date: string;
  credit: number;
  debit: number;
}

export interface YearData {
  year: number;
  buckets: BucketSummary[];
  transactions: Transaction[];
  confirmedProjections: ConfirmedProjection[];
  balanceHistory: { date: string; balance: number }[];
  generalFund: {
    accountBalance: number;
    accountBalances: { account: string; balance: number }[];
  };
  /** the configured program taxonomy, carried so the pure builders can order
   *  and classify programs without reading the database. */
  programs: ProgramConfig[];
}

// ---------------------------------------------------------------------------
// parsing helpers
// ---------------------------------------------------------------------------

export function parseAmount(val: unknown): number {
  if (typeof val === "number") return val;
  if (!val) return 0;
  const s = String(val).replace(/[$,\s]/g, "").replace(/\(([^)]+)\)/, "-$1");
  const n = parseFloat(s);
  return isNaN(n) ? 0 : n;
}

export function parseDate(val: unknown): string {
  if (!val) return "";

  // Excel serial number (e.g. 46235 = a date after 1900)
  if (typeof val === "number" && val > 30000 && val < 100000) {
    const epoch = new Date(1899, 11, 30); // Excel epoch
    const d = new Date(epoch.getTime() + val * 86400000);
    return d.toISOString().slice(0, 10);
  }

  const s = String(val).trim();

  if (/^\d{5}$/.test(s)) {
    const n = parseInt(s, 10);
    const epoch = new Date(1899, 11, 30);
    const d = new Date(epoch.getTime() + n * 86400000);
    return d.toISOString().slice(0, 10);
  }

  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);

  const match = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (match) {
    const [, m, d, y] = match;
    const year = y.length === 2 ? `20${y}` : y;
    return `${year}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  }

  return s;
}

/**
 * bucket + category for a Ledger-layout row.
 *
 * the Ledger's Grant Category column (E) is the whole story: "Indirect Funds"
 * marks grant-indirect, any other value is a direct grant line, and blank
 * means general-fund activity. Direct
 * categories keep the sheet's own category names ("Payroll", "Project Funds",
 * …) so classifications match.
 * indirect and general rows categorize by the numbered expense/revenue codes -
 * the Ledger dropped the old ad-hoc subcategories (Techstack, Misc Expenses)
 * in favor of those codes, so the codes are the categories now.
 */
export function ledgerBucketCategory(r: LedgerRow): { bucket: Bucket; category: string } {
  if (r.grantCategory && r.grantCategory !== "Indirect Funds") {
    return { bucket: "direct", category: r.grantCategory };
  }
  if (r.grantCategory === "Indirect Funds") {
    return { bucket: "indirect", category: r.expenseCode || r.bucket || "Indirect" };
  }
  const category =
    r.amount > 0
      ? r.revenueCode || r.expenseCode || "Revenue"
      : r.expenseCode || r.revenueCode || "Uncategorized";
  return { bucket: "general", category };
}

// ---------------------------------------------------------------------------
// main fetch
// ---------------------------------------------------------------------------

export interface FetchOptions {
  /** calendar year the sheet covers. tags the returned data. */
  year: number;
  /** spreadsheet to read. caller resolves this - see the note at the top. */
  sheetId: string;
}

export async function fetchBudgetYear(opts: FetchOptions): Promise<YearData | null> {
  const { year, sheetId } = opts;
  if (!sheetId) return null;

  // the one async seam: load the configured program taxonomy here so it can
  // ride on YearData and the pure builders never touch the database.
  const programs = await getPrograms();

  const sheetNames = await getSheetNames(sheetId);
  const transactions: Transaction[] = [];
  let txId = 0;

  // the Ledger tab is the whole register - one read.
  for (const r of await getLedgerRows(sheetId)) {
    if (r.amount === 0 || !r.description) continue;
    const { bucket, category } = ledgerBucketCategory(r);
    const isIncome = r.amount > 0;
    let transferReference: string | undefined;
    if (r.transfer && r.transfer !== "N/A") {
      transferReference = `Transfer #${r.transfer}`;
    }
    txId++;
    transactions.push({
      id: String(txId),
      date: r.date,
      description: r.description,
      category,
      amount: isIncome ? r.amount : -Math.abs(r.amount),
      type: isIncome ? "income" : "expense",
      bucket,
      program: matchProgram(r.bucket, programs),
      code: r.expenseCode,
      transferReference,
      receipt: isIncome ? undefined : r.receipt.length > 0,
      reviewedA: r.aDate.length > 0,
      reviewedB: r.bDate.length > 0,
      sheet: LEDGER_TAB,
      row: r.row,
    });
  }

  // ---------------------------------------------------------------------------
  // Bank balance snapshots. Prefer the generic template name and continue to
  // accept the name used by older installations.
  // columns: Date | Balance | BalanceAvailable | ... | AccountName
  // ---------------------------------------------------------------------------
  let bankTotal = 0;
  const balanceHistory: { date: string; balance: number }[] = [];
  const accountBalances: { account: string; balance: number }[] = [];
  const balanceSheet =
    sheetNames.find((n) => /^(bank[ _-]?)?balances?$/i.test(n.trim())) ??
    sheetNames.find((n) => /bsa.?balance/i.test(n));
  if (balanceSheet) {
    const rows = await getSheetValues(sheetId, `'${balanceSheet}'!A:G`);
    const entries: { date: string; account: string; balance: number }[] = [];
    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];
      if (!row || (row[0] === undefined && row[1] === undefined)) continue;
      const date = parseDate(row[0]);
      const balance = parseAmount(row[1]);
      const account = String(row[6] || "Unknown").trim();
      entries.push({ date, account, balance });
    }

    const latestByAccount = new Map<string, { date: string; balance: number }>();
    for (const e of entries) {
      const existing = latestByAccount.get(e.account);
      if (!existing || e.date >= existing.date) {
        latestByAccount.set(e.account, { date: e.date, balance: e.balance });
      }
    }
    for (const [account, { balance }] of latestByAccount.entries()) {
      bankTotal += balance;
      accountBalances.push({ account, balance });
    }

    const sortedDates = [...new Set(entries.map((e) => e.date))]
      .filter((d) => /^\d{4}-\d{2}-\d{2}/.test(d))
      .sort();
    const runningByAccount = new Map<string, number>();
    for (const date of sortedDates) {
      for (const e of entries) {
        if (e.date === date) runningByAccount.set(e.account, e.balance);
      }
      let total = 0;
      for (const v of runningByAccount.values()) total += v;
      balanceHistory.push({ date, balance: total });
    }
  }

  // ---------------------------------------------------------------------------
  // bucket summaries from Actuals + Projected + Confirm Projected tabs
  // ---------------------------------------------------------------------------

  const buckets: BucketSummary[] = [];
  const confirmedProjections: ConfirmedProjection[] = [];

  // confirmed forward revenue (awarded grants, won deals, open invoices) used to
  // feed this projection from the Grants/Deals/Invoices tabs, which this build
  // doesn't ship. left at zero until a manual "expected revenue" source replaces
  // it; the General Fund still reflects actual bank balances and ledger activity.
  const projectedFromConfirmed = 0;

  function parseTotalsTab(rows: unknown[][]) {
    const result = {
      direct: { credit: 0, debit: 0 },
      indirect: { credit: 0, debit: 0 },
      general: { credit: 0, debit: 0 },
    };
    for (const row of rows) {
      const label = String(row?.[0] || "").trim().toLowerCase();
      if (label.includes("direct totals") && !label.includes("indirect")) {
        result.direct.credit = parseAmount(row?.[1]);
        result.direct.debit = Math.abs(parseAmount(row?.[2]));
      } else if (label.includes("indirect totals")) {
        result.indirect.credit = parseAmount(row?.[1]);
        result.indirect.debit = Math.abs(parseAmount(row?.[2]));
      } else if (label.includes("general totals")) {
        result.general.credit = parseAmount(row?.[1]);
        result.general.debit = Math.abs(parseAmount(row?.[2]));
      }
    }
    return result;
  }

  try {
    // actuals come straight from the register.
    const actuals = { direct: { credit: 0, debit: 0 }, indirect: { credit: 0, debit: 0 }, general: { credit: 0, debit: 0 } };
    for (const t of transactions) {
      if (t.type === "income") actuals[t.bucket].credit += t.amount;
      else actuals[t.bucket].debit += Math.abs(t.amount);
    }

    const projectedSheet = sheetNames.find((n) => /projected/i.test(n) && !/confirm|difference/i.test(n));
    let projected = { direct: { credit: 0, debit: 0 }, indirect: { credit: 0, debit: 0 }, general: { credit: 0, debit: 0 } };
    if (projectedSheet) {
      projected = parseTotalsTab(await getSheetValues(sheetId, `'${projectedSheet}'!A:C`));
    }

    const confirmSheet = sheetNames.find((n) => /confirm.*projected/i.test(n));
    let generalConfirmedCredit = 0;
    let generalConfirmedDebit = 0;
    if (confirmSheet) {
      const rows = await getSheetValues(sheetId, `'${confirmSheet}'!A:D`);
      for (let i = 1; i < rows.length; i++) {
        const row = rows[i];
        if (!row || !row[0]) continue;
        const desc = String(row[0] || "").trim();
        if (!desc) continue;
        const estDate = parseDate(row[1]);
        const credit = parseAmount(row[2]);
        const debit = Math.abs(parseAmount(row[3]));
        generalConfirmedCredit += credit;
        generalConfirmedDebit += debit;
        confirmedProjections.push({ description: desc, date: estDate, credit, debit });
      }
    }

    const directAllocated = projected.direct.debit || projected.direct.credit || actuals.direct.debit * 1.3;
    const directSpent = actuals.direct.debit;
    const indirectAllocated = projected.indirect.debit || projected.indirect.credit || actuals.indirect.debit * 1.3;
    const indirectSpent = actuals.indirect.debit;

    const generalCurrentBalance = bankTotal;
    const generalSpent = actuals.general.debit;
    const generalAllocated =
      generalCurrentBalance + generalConfirmedCredit + projectedFromConfirmed - generalConfirmedDebit;

    buckets.push(
      { bucket: "direct", label: "Direct Funds", allocated: directAllocated, spent: directSpent, remaining: directAllocated - directSpent },
      { bucket: "indirect", label: "Indirect Funds", allocated: indirectAllocated, spent: indirectSpent, remaining: indirectAllocated - indirectSpent },
      { bucket: "general", label: "General Funds", allocated: generalAllocated, spent: generalSpent, remaining: generalCurrentBalance },
    );
  } catch {
    // fallback: compute from transactions
    const byBucket = { direct: { income: 0, expense: 0 }, indirect: { income: 0, expense: 0 }, general: { income: 0, expense: 0 } };
    for (const t of transactions) {
      if (t.type === "income") byBucket[t.bucket].income += t.amount;
      else byBucket[t.bucket].expense += Math.abs(t.amount);
    }
    for (const b of ["direct", "indirect", "general"] as Bucket[]) {
      const label = b === "direct" ? "Direct Funds" : b === "indirect" ? "Indirect Funds" : "General Funds";
      buckets.push({ bucket: b, label, allocated: byBucket[b].income, spent: byBucket[b].expense, remaining: byBucket[b].income - byBucket[b].expense });
    }
  }

  return {
    year,
    buckets,
    transactions,
    confirmedProjections,
    balanceHistory,
    generalFund: { accountBalance: bankTotal, accountBalances },
    programs,
  };
}
