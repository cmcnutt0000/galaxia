/**
 * Generate the Budget spreadsheet template into a sheet the org already owns.
 *
 * Same idea as the access-sheet template (access-sheet-template.ts): rather than
 * ship a hosted copy every fork has to re-own, an admin creates a blank Google
 * Sheet, shares it with the service account as an editor, links its id as the
 * budget sheet, and Galaxia lays out the register the Budget/Paperwork/Receipts
 * tabs read.
 *
 * The template creates the `Ledger` register and a `Balances` tab for bank
 * snapshots. Only missing tabs are created, so re-running never overwrites a
 * live register or balance history.
 */

import { LEDGER_TAB } from "./ledger";
import { createSheetTabs, writeSheetRows } from "./google-sheets";

const quoteRange = (title: string, a1: string) => `'${title.replace(/'/g, "''")}'!${a1}`;

/**
 * The Ledger block, mirroring docs/ledger-template.md: rows 1–2 are a free title
 * the reader ignores, row 3 is the header, data starts on row 4. Column K is the
 * unused gap between the transaction fields and the two reviewer blocks.
 */
const LEDGER_ROWS: string[][] = [
  ["Budget: book of record"],
  ["(cash basis; amounts negative for expenses; replace the example rows below)"],
  [
    "Date", "Amount", "Transaction", "Program Category", "Grant Category",
    "Expense Code", "Revenue Code", "Receipt", "Transfer #", "Invoice #",
    "", "Rev A Auth", "Rev A Rcpt", "Rev A Date", "Rev B Auth", "Rev B Rcpt",
    "Rev B Date", "Notes",
  ],
  ["2026-01-15", "25000", "Foundation grant", "", "", "", "1f: Individual & Corporate Contributions", "", "", "", "", "", "", "", "", "", "", ""],
  ["2026-02-01", "-4200", "Program staff payroll", "Tutoring", "Project Funds", "7: Salaries", "", "yes", "", "", "", "x", "x", "2026-02-05", "x", "x", "2026-02-06", ""],
  ["2026-02-10", "-180", "Cloud hosting", "Publishing", "", "14: Technology", "", "yes", "", "", "", "x", "x", "2026-02-12", "", "", "", ""],
  ["2026-03-01", "-500", "Negotiated indirect", "", "Indirect Funds", "11a: Fees: management", "", "", "", "", "", "", "", "", "", "", "", ""],
  ["2026-03-04", "-950", "Fundraising consultant", "", "", "11e: Fees: professional fundraising", "", "yes", "", "", "", "x", "x", "2026-03-06", "x", "x", "2026-03-06", ""],
];

const BALANCES_TAB = "Balances";
const BALANCE_ROWS: string[][] = [
  ["Date", "Balance", "Available", "", "", "", "Account"],
  ["2026-01-31", "52000", "52000", "", "", "", "Operating checking"],
  ["2026-01-31", "25000", "25000", "", "", "", "Reserve savings"],
];

export interface BudgetTemplateResult {
  createdTabs: string[];
  /** True when the register tab already existed (nothing was written). */
  alreadyComplete: boolean;
}

export async function buildBudgetTemplate(spreadsheetId: string): Promise<BudgetTemplateResult> {
  const created = await createSheetTabs(spreadsheetId, [LEDGER_TAB, BALANCES_TAB]);
  if (!created.length) {
    // Both template tabs already exist. Never overwrite the team's records.
    return { createdTabs: [], alreadyComplete: true };
  }
  if (created.includes(LEDGER_TAB)) {
    await writeSheetRows(spreadsheetId, quoteRange(LEDGER_TAB, "A1"), LEDGER_ROWS, "USER_ENTERED");
  }
  if (created.includes(BALANCES_TAB)) {
    await writeSheetRows(spreadsheetId, quoteRange(BALANCES_TAB, "A1"), BALANCE_ROWS, "USER_ENTERED");
  }
  return { createdTabs: created, alreadyComplete: false };
}
