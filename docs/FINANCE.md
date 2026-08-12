# Finance module (Budget · Paperwork · Receipts)

The finance tabs turn a **Google Sheet that is your book of record** into an
at-a-glance budget, printable cash-basis statements, and a receipts-to-ledger
reconciliation. There is no separate accounting database, the sheet is the
source of truth, and the app is the reporting layer over it.

> **Read this before enabling the finance tabs.** The module produces
> **cash-basis, unaudited** nonprofit statements (Statement of Financial
> Position, Activities, Functional Expenses, Cash Flows, a Form 990 worksheet, a
> transaction register, and a Budget-vs-Actual) from one Google Sheet. It's
> built for a small US nonprofit that keeps a cash book on a specific sheet
> layout and codes expenses to the Form 990 Part IX lines. The program taxonomy,
> reviewer names, and org profile are configurable (below); the sheet layout and
> the 990 code scheme are fixed, see [`ledger-template.md`](ledger-template.md).
> If your accounting is different (non-US, accrual, or you don't keep a cash
> ledger in this shape), it won't fit without adaptation.

## What's configurable today

- **Programs:** the list of programs your ledger records (column D) and how each
  maps to a Form 990 functional column (program services / management & general /
  fundraising) is set in **Paperwork → Classify**. Unconfigured rows report as
  unclassified.
- **Reviewer names:** the two internal-controls reviewers' display names are set
  in **Paperwork → Classify** (the columns are fixed; only the names configure).
- **Organization profile** (name, EIN, address, fiscal-year-end, "prepared by")
  is set in the **Paperwork** tab. The org name defaults to your app org name
  (Admin → Appearance). These flow into every statement header.
- **The Google service account + budget sheet:** set in Admin → Integrations
  (`GOOGLE_SERVICE_ACCOUNT_*`, `GOOGLE_SHEETS_BUDGET_ID`). Share each sheet with
  the service-account email as Editor.
- **Per-year sheets:** each calendar year is its own spreadsheet. Set
  `GOOGLE_SHEETS_BUDGET_ID_<year>` (env) for prior-year comparatives; a year with
  no id is reported as unavailable rather than falling back to the wrong book.

## The sheet layout contract

From 2026 the book of record is a single **`Ledger`** tab (headers on row 3,
data from row 4). Columns are read by **position**, so the header text is up to
you, but the meaning of each column is fixed:

| Col | Meaning |
|-----|---------|
| A | Date |
| B | Amount (debits negative) |
| C | Transaction description |
| D | **Program / org bucket:** which side of the house spent it |
| E | **Fund / grant category:** which pot of money paid; blank = general fund |
| F | Expense code, a numbered Form 990 Part IX line, e.g. `14: Technology` |
| G | Revenue code, a numbered line on credits, e.g. `1e: Federal Grants` |
| H | Receipt (hyperlink) |
| I | Transfer # · J Invoice # |
| L–N / O–Q | Two reviewer sign-off blocks |
| R | Notes |

A companion `BSA_Balances` tab holds bank-balance snapshots. The reader is
Ledger-only; see [`ledger-template.md`](ledger-template.md) for the full layout.

## What still needs code changes to adapt

Programs, reviewer names, and the org profile are configuration now (see
above), no code edit needed. The statements are plain cash basis: revenue is
every income transaction, net assets equal cash, and there is no federal-award,
refundable-advance, or draw-attribution machinery. What remains fixed in code:

- **The sheet layout:** the `Ledger` column contract and the tab names (see
  [`ledger-template.md`](ledger-template.md)). Your book has to match it.
- **The 990 Part IX taxonomy:** `NATURAL_LINES` + `naturalLineFromCode` in
  `classify.ts` assume expense codes are prefixed with US Form 990 line numbers
  (`14: Technology`). A non-US or non-990 chart of accounts would need this
  changed.
- **The direct / indirect / general fund model:** the three-fund split (column
  E) and the "indirect ⇒ management & general" rule are baked in. An org with no
  fund accounting can just leave column E blank (everything lands in general).

## Statements produced

`lib/financials/statements.ts` builds a set of cash-basis, **unaudited**
documents (every one says so): a statement of financial position, activities,
functional expenses, cash flows, and a Form 990 Part IX worksheet.
`scripts/check-financials.mts` asserts the statement ties (assets = liabilities
[0] + net assets, beginning + revenue − expenses = ending net assets, beginning
cash + net change = ending cash, functional total = total expenses, etc.)
against a synthetic book, run it after touching the statement math.
