/**
 * Printable financial statements — the Financials tab.
 *
 * These read the same cash book the Budget tab does, but shaped into the
 * documents an accountant, auditor, or 990 preparer asks for. The agent can
 * report the figures and set functional allocations; it cannot render a document
 * for someone, because a statement is something a person chooses to hand over.
 * Point them at the tab instead.
 *
 * Every tool here is read-only. The functional split used to be settable from
 * the agent, back when it lived in Turso; it now comes out of the ledger's own
 * fund and Program Category columns, so there is nothing to write — changing a
 * classification means changing the spreadsheet.
 */

import { buildDocuments } from "@/lib/financials/build";
import { DOCUMENTS, derive, allocateFunctional, bucketLabel } from "@/lib/financials/statements";
import { budgetSheetForYear, fetchBudgetYear } from "@/lib/financials/source";
import { defineTools, type ToolDef } from "../registry";


function requireYear(v: unknown): number {
  const year = Number(v);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    throw new Error('A four-digit year is required (e.g. 2026). Ask which year rather than assuming.');
  }
  return year;
}

export const financialsTools: ToolDef[] = defineTools([
  {
    name: "financials_list_documents",
    description:
      "List the financial statements and schedules the Financials tab can produce, with what each one is for and which audience it serves (audit, Form 990, board, grant reporting). Read-only. Use it when someone asks what financial documents are available, what to send an accountant or auditor, or what Galaxia can print for year-end. It returns the catalogue only — to actually generate a document, send the user to the Financials tab, where they pick the year and print or download it themselves.",
    input_schema: { type: "object", properties: {}, required: [] },
    view: "financials",
    risk: "read",
    handler: async () => ({
      documents: DOCUMENTS.map((d) => ({
        id: d.id,
        title: d.title,
        description: d.blurb,
        audience: d.audience,
      })),
      note: "All documents are prepared on the cash basis and are unaudited. Generate them from the Financials tab.",
    }),
  },

  {
    name: "financials_summary",
    description:
      "Report the headline figures for a year's financial statements: cash on hand, net assets, total revenue and expenses, and the program/management/fundraising split. Read-only. Use it to answer questions about totals, position, or functional ratios for a completed or in-progress year. Figures are cash basis and unaudited. If some expense categories still carry a derived functional split, that is reported too — say so rather than presenting the program percentage as final.",
    input_schema: {
      type: "object",
      properties: {
        year: { type: "number", description: "Four-digit calendar year, e.g. 2026" },
        compare: {
          type: "boolean",
          description: "Also report the prior year, when a spreadsheet exists for it.",
        },
      },
      required: ["year"],
    },
    view: "financials",
    risk: "read",
    handler: async (input) => {
      const year = requireYear(input.year);
      const { id, explicit } = budgetSheetForYear(year);
      if (!explicit && year !== new Date().getFullYear()) {
        throw new Error(
          `No budget spreadsheet is configured for ${year}, so there is nothing to report. Configured years are the current year plus any with GOOGLE_SHEETS_BUDGET_ID_<year> set.`,
        );
      }

      const raw = await fetchBudgetYear({ year, sheetId: id });
      if (!raw) throw new Error(`Could not read the ${year} budget spreadsheet.`);

      const d = derive(raw);
      const f = allocateFunctional(d);

      const result: Record<string, unknown> = {
        year,
        basis: "cash",
        audited: false,
        cash: d.cash,
        cashByAccount: d.cashByAccount,
        netAssets: d.netAssets,
        totalRevenue: d.otherRevenueTotal,
        revenueByCategory: d.otherRevenue,
        totalExpenses: d.expenseTotal,
        changeInNetAssets: d.otherRevenueTotal - d.expenseTotal,
        functional: {
          program: f.totals.program,
          managementAndGeneral: f.totals.mg,
          fundraising: f.totals.fundraising,
          unclassified: f.totals.unclassified,
          programPercent: f.totals.total ? (f.totals.program / f.totals.total) * 100 : 0,
        },
        transactionCount: d.transactions.length,
        unclassified: f.gaps.map((g) => ({
          reason: g.reason,
          fund: bucketLabel(g.bucket),
          category: g.category,
          amount: g.amount,
          rows: g.rows,
        })),
      };

      if (input.compare === true) {
        const priorYear = year - 1;
        const priorSheet = budgetSheetForYear(priorYear);
        if (priorSheet.explicit) {
          const priorRaw = await fetchBudgetYear({ year: priorYear, sheetId: priorSheet.id }).catch(() => null);
          if (priorRaw) {
            const pd = derive(priorRaw);
            result.prior = {
              year: priorYear,
              cash: pd.cash,
              netAssets: pd.netAssets,
              totalRevenue: pd.otherRevenueTotal,
              totalExpenses: pd.expenseTotal,
            };
          }
        } else {
          result.priorUnavailable = `No spreadsheet is configured for ${priorYear}.`;
        }
      }

      return result;
    },
  },

  {
    name: "financials_check_readiness",
    description:
      "Check whether a year's books are ready to hand to an accountant: which expense categories still have an unreviewed functional split, whether the transaction detail agrees with the bank balance records, and how many expenses are missing receipts. Read-only. Use it when someone asks whether the books are ready for the audit or the 990, or what still needs cleaning up before year-end close.",
    input_schema: {
      type: "object",
      properties: {
        year: { type: "number", description: "Four-digit calendar year, e.g. 2026" },
      },
      required: ["year"],
    },
    view: "financials",
    risk: "read",
    handler: async (input) => {
      const year = requireYear(input.year);
      const built = await buildDocuments({ year, compare: false, docIds: ["financial-position"] });

      const { id } = budgetSheetForYear(year);
      const raw = await fetchBudgetYear({ year, sheetId: id });
      if (!raw) throw new Error(`Could not read the ${year} budget spreadsheet.`);

      const d = derive(raw);
      const f = allocateFunctional(d);

      const missingReceipts = d.transactions.filter((t) => t.type === "expense" && !t.receipt);
      const netPerTransactions = d.otherRevenueTotal - d.expenseTotal;
      const netPerBank = d.openingBalance === null ? null : d.cash - d.openingBalance;

      const issues: string[] = [];
      if (f.totals.unclassified > 0) {
        issues.push(
          `${f.totals.unclassified.toFixed(2)} of expense has no Program Category in the ledger, so it has no Form 990 Part IX column. Fill column D on those rows.`,
        );
      }
      if (netPerBank !== null && Math.abs(netPerTransactions - netPerBank) >= 1) {
        issues.push(
          `Transaction detail and bank balance records disagree on the year's net cash change by ${Math.abs(netPerTransactions - netPerBank).toFixed(2)}.`,
        );
      }
      if (missingReceipts.length) {
        issues.push(`${missingReceipts.length} expense lines have no receipt attached.`);
      }
      if (!built.org.ein) {
        issues.push("No EIN is set, so statement headers print without one. Set it in the Financials tab.");
      }

      return {
        year,
        ready: issues.length === 0,
        issues,
        unclassified: f.gaps.map((g) => ({
          reason: g.reason,
          fund: bucketLabel(g.bucket),
          category: g.category,
          amount: g.amount,
          rows: g.rows,
        })),
        missingReceiptCount: missingReceipts.length,
        missingReceiptSample: missingReceipts.slice(0, 15).map((t) => ({
          date: t.date,
          description: t.description,
          amount: t.amount,
          source: t.sheet && t.row ? `${t.sheet}!${t.row}` : "",
        })),
      };
    },
  },
]);
