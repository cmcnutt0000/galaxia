/**
 * Ledger tab reader for 2026+ budget spreadsheets.
 *
 * From 2026 the budget sheet's book of record is a single "Ledger" tab that
 * mirrors BSA_Transactions row-for-row, replacing the twelve month tabs as the
 * place receipts, transfer #s, invoice #s, categories, and reviewer sign-offs
 * live. Prior-year sheets (2025) never grew a Ledger tab, so every consumer
 * first asks `hasLedgerTab()` and falls back to its month-tab path.
 *
 * Columns are read by POSITION, not header text — the header labels below are
 * how the reference sheet names them, but yours can differ. See docs/FINANCE.md
 * for the full layout contract and how to adapt it.
 *
 * Layout (headers on sheet row 3, data from row 4):
 *   A date · B amount (debits negative) · C transaction description
 *   D Program/org bucket — e.g. "General / PD", "TCLC", "Floop", "Polaris"
 *   E Fund/grant category — e.g. "Project Funds", "Indirect Funds"; blank on
 *     general-fund activity
 *   F Expense code — numbered 990 Part IX line, e.g. "14: Technology"
 *   G Revenue code — numbered line on credits, e.g. "1e: Federal Grants"
 *   H Receipt (hyperlink) · I Transfer # · J Invoice #
 *   K unused · L-N reviewer A · O-Q reviewer B · R Notes
 */

import { batchGetSheetValues, getSheetNames } from "@/lib/google-sheets";

export const LEDGER_TAB = "Ledger";
/** Data starts at sheet row 4 (row 3 is the header row). */
export const LEDGER_FIRST_DATA_ROW = 4;
/** Notes column on the Ledger tab (the month tabs used J). */
export const LEDGER_NOTES_COL = "R";

export interface LedgerRow {
  row: number; // 1-based sheet row on the Ledger tab
  date: string; // YYYY-MM-DD
  amount: number; // negative for debits (matches sheet sign)
  description: string;
  bucket: string; // D — Program Category
  grantCategory: string; // E
  expenseCode: string; // F
  revenueCode: string; // G
  receipt: string; // H display text ("" when no receipt)
  transfer: string; // I
  invoice: string; // J
  aDate: string; // N — reviewer A's sign-off date ("" = unreviewed)
  bDate: string; // Q — reviewer B's sign-off date
  notes: string; // R
}

// ---------------------------------------------------------------------------
// Mode detection
// ---------------------------------------------------------------------------

// Tab layout only changes on deploy-scale timescales; cache per spreadsheet so
// hot paths don't spend a metadata read per request.
const ledgerTabCache = new Map<string, boolean>();

/** Whether this spreadsheet uses the Ledger layout (2026+). */
export async function hasLedgerTab(spreadsheetId: string): Promise<boolean> {
  const cached = ledgerTabCache.get(spreadsheetId);
  if (cached !== undefined) return cached;
  const names = await getSheetNames(spreadsheetId);
  const has = names.includes(LEDGER_TAB);
  ledgerTabCache.set(spreadsheetId, has);
  return has;
}

// ---------------------------------------------------------------------------
// Parsing (tolerant, mirrors receipts.ts helpers without importing them —
// receipts.ts imports from here)
// ---------------------------------------------------------------------------

export function parseLedgerAmount(val: unknown): number {
  if (typeof val === "number") return val;
  if (!val) return 0;
  const s = String(val).replace(/[$,\s]/g, "").replace(/\(([^)]+)\)/, "-$1");
  const n = parseFloat(s);
  return isNaN(n) ? 0 : n;
}

export function parseLedgerDate(val: unknown): string {
  if (!val) return "";
  if (typeof val === "number" && val > 30000 && val < 100000) {
    const epoch = new Date(1899, 11, 30);
    return new Date(epoch.getTime() + val * 86400000).toISOString().slice(0, 10);
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) {
    const [, mo, d, y] = m;
    const year = y.length === 2 ? `20${y}` : y;
    return `${year}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`;
  }
  return s;
}

function cell(r: unknown[], i: number): string {
  return String(r[i] ?? "").trim();
}

/** Parse one raw sheet row (0-based array index) into a LedgerRow, or null. */
export function parseLedgerRow(raw: unknown[] | undefined, arrayIndex: number): LedgerRow | null {
  if (!raw || !raw[0]) return null;
  const date = parseLedgerDate(raw[0]);
  if (!/^\d{4}-\d{2}-\d{2}/.test(date)) return null;
  return {
    row: arrayIndex + 1,
    date,
    amount: parseLedgerAmount(raw[1]),
    description: cell(raw, 2),
    bucket: cell(raw, 3),
    grantCategory: cell(raw, 4),
    expenseCode: cell(raw, 5),
    revenueCode: cell(raw, 6),
    receipt: cell(raw, 7),
    transfer: cell(raw, 8),
    invoice: cell(raw, 9),
    aDate: cell(raw, 13),
    bDate: cell(raw, 16),
    notes: cell(raw, 17),
  };
}

/** Read every data row of the Ledger tab. */
export async function getLedgerRows(spreadsheetId: string): Promise<LedgerRow[]> {
  const values = await batchGetSheetValues(spreadsheetId, [`'${LEDGER_TAB}'!A:R`]);
  const rows = [...values.values()][0] || [];
  const out: LedgerRow[] = [];
  for (let i = LEDGER_FIRST_DATA_ROW - 1; i < rows.length; i++) {
    const parsed = parseLedgerRow(rows[i], i);
    if (parsed) out.push(parsed);
  }
  return out;
}
