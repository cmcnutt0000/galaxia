# Budget / Ledger Google Sheet template

The finance tools (Budget, Paperwork/Financials, Receipts) use one Google Sheet, your **book of record**. There is no accounting system behind it; the sheet *is* the source of truth, and the app is the reporting layer on top. Every statement it prints is **cash basis and unaudited**.

This doc is the template: the tabs and columns the reader expects. Build a sheet that matches it (an importable starter is at the bottom), share it with the service account, and paste its id into Admin.

---

## Tabs

| Tab | Required? | Purpose |
|-----|-----------|---------|
| **`Ledger`** | **Yes** | The whole transaction register, every dollar in and out. |
| **`BSA_Balances`** | Recommended | Bank balance snapshots, for the cash statements and balance history. |
| `Projected` | Optional | Per-fund budget/projection totals (drives the Budget tab's allocation vs. spend). |
| `Confirm Projected` | Optional | A manual list of expected future revenue (feeds the General Fund projection). |

Tab names are matched loosely except `Ledger`, which must be exactly `Ledger` (that's how the app detects this layout). `BSA_Balances` is matched by the pattern `bsa…balance`; `Projected` by `projected` (but not `confirm`/`difference`); `Confirm Projected` by `confirm…projected`.

---

## The `Ledger` tab

**Rows 1–2 are free** (title / notes, the app ignores them). **Row 3 is the header row. Data starts on row 4.** One row per transaction.

| Col | Header | What it holds |
|-----|--------|---------------|
| **A** | Date | `YYYY-MM-DD` (or a real Google Sheets date). |
| **B** | Amount | The amount. **Negative for expenses (debits), positive for income (credits).** |
| **C** | Transaction | Free-text description. |
| **D** | Program Category | Which **program** spent it, must match a program name you configure in Paperwork → Classify (e.g. `Tutoring`, `Publishing`). Blank = not attributed to a program (reported as *unclassified*). |
| **E** | Grant Category | Which **fund** paid it, see the fund rule below. |
| **F** | Expense code | On expenses: the Form 990 line, numbered, e.g. `7: Salaries`, `14: Technology`, `11g: Contractors`. See the code list. |
| **G** | Revenue code | On income: the numbered revenue line, e.g. `1e: Federal Grants`, `1f: Individual & Corporate Contributions`. |
| **H** | Receipt | A hyperlink or any text = "receipt attached". Blank = missing. |
| **I** | Transfer # | Optional reference for a grant draw / transfer. |
| **J** | Invoice # | Optional. |
| **K** | *(unused)* | Leave blank. |
| **L** | Reviewer A, Authorized use | Checkbox / any mark. |
| **M** | Reviewer A, Receipt | Checkbox / any mark. |
| **N** | Reviewer A, Date | Sign-off date. **Non-empty = reviewer A signed off.** |
| **O** | Reviewer B, Authorized use | Checkbox / any mark. |
| **P** | Reviewer B, Receipt | Checkbox / any mark. |
| **Q** | Reviewer B, Date | Sign-off date. **Non-empty = reviewer B signed off.** |
| **R** | Notes | Free text. |

Set the two reviewers' display names in Paperwork → Classify ("Reviewer A name" / "Reviewer B name"). The columns are fixed; only the names are configurable.

### Fund rule (column E → bucket)

The app sorts every row into one of three **funds** from column E:

- E = `Indirect Funds` → **indirect** (always management & general on the 990).
- E = any other non-blank value (e.g. `Project Funds`, a grant/transfer name) → **direct**.
- E = blank → **general** (unrestricted).

The direct/indirect/general split is grant-accounting shape; if your org doesn't track restricted funds, just leave E blank on everything and it all lands in general.

### Program rule (column D → function)

Column D names the **program**. In Paperwork → Classify you list your programs and map each to a Form 990 functional column (program services / management & general / fundraising). A row whose D matches a configured program is classified by that program's function; indirect-fund rows are always management & general; anything else is reported as *unclassified* until you configure it.

### Expense / revenue codes (columns F and G)

Start the code with the **Form 990 line number** (and letter, if any), a colon, then any label. The app reads the number to place it on the 990 worksheet and the Statement of Functional Expenses. Recognised expense (Part IX) lines:

```
1  Grants to domestic orgs/governments      13  Office expenses
2  Grants to domestic individuals           14  Information technology
3  Grants to foreign orgs/individuals        15  Royalties
4  Benefits paid to/for members              16  Occupancy
5  Compensation of officers/directors        17  Travel
6  Compensation to disqualified persons      18  Travel for public officials
7  Other salaries and wages                  19  Conferences/conventions/meetings
8  Pension plan contributions                20  Interest
9  Other employee benefits                   21  Payments to affiliates
10 Payroll taxes                             22  Depreciation
11a Fees: management                         23  Insurance
11b Fees: legal                              24  Other expenses (24a–24f collapse to 24)
11c Fees: accounting
11d Fees: lobbying
11e Fees: professional fundraising   ← counts as FUNDRAISING whatever paid it
11f Fees: investment management
11g Fees: other (contractors, consultants)
12  Advertising and promotion
```

Rows with no code fall back to reading a line out of the category, and land on "24, Other expenses" when even that says nothing.

---

## The `BSA_Balances` tab

Bank balance snapshots. Header on row 1, data from row 2. The app reads:

| Col | Holds |
|-----|-------|
| **A** | Snapshot date (`YYYY-MM-DD`). |
| **B** | Account balance on that date. |
| **G** | Account name. |

Columns C–F are ignored (put whatever you like, "available balance", etc.). Add a row per account per snapshot date; the app takes the latest balance per account for the current cash position and builds a balance-history series from the rest.

---

## Optional tabs

**`Projected`:** per-fund budget totals. The app looks for rows whose column A label contains `direct totals`, `indirect totals`, or `general totals`, with column B = credit and column C = debit. Drives the Budget tab's allocation vs. spend. Omit it and allocations are estimated from actual spend.

**`Confirm Projected`:** expected future revenue, one row each: A = description, B = date, C = credit, D = debit. Feeds the General Fund projection. Omit it and the projection just reflects current bank balances and ledger activity.

---

## Setup

1. **Create a blank sheet** and **share it with the service account** (`GOOGLE_SERVICE_ACCOUNT_EMAIL`) as Editor (Receipts writes receipt links back to it, and the generator writes the template into it).
2. **Paste the sheet id into Admin → Appearance & integrations** as `GOOGLE_SHEETS_BUDGET_ID` (the long string in the sheet URL: `docs.google.com/spreadsheets/d/<THIS>/edit`). For prior-year comparative columns, add `GOOGLE_SHEETS_BUDGET_ID_<year>` per year (these stay environment variables).
3. **Generate the layout:** on the **Budget** tab, an admin clicks **Generate template** (shown until the sheet has data) to create the `Ledger` tab with the layout below and example rows. Use the generator rather than building the layout by hand; the rest of this doc is the reference for what it creates. Add a `BSA_Balances` tab (and the optional tabs) if you want bank balances and projections.
4. **Configure your programs** in Paperwork → Classify, add each program and pick its 990 function, and set the two **reviewer names** there.
5. Fill in the org profile (name, EIN, address) in the same panel; it prints on every statement header.

---

## Importable starter (Ledger tab)

Paste into A1 of a tab named `Ledger` (File → Import, or paste and split). Rows 1–2 are placeholders, row 3 is the header, rows 4+ are example data, replace them with your own.

```csv
Budget: book of record,,,,,,,,,,,,,,,,,
(cash basis; amounts negative for expenses),,,,,,,,,,,,,,,,,
Date,Amount,Transaction,Program Category,Grant Category,Expense Code,Revenue Code,Receipt,Transfer #,Invoice #,,Rev A Auth,Rev A Rcpt,Rev A Date,Rev B Auth,Rev B Rcpt,Rev B Date,Notes
2026-01-15,25000,Foundation grant,,,,1f: Individual & Corporate Contributions,,,,,,,,,,,
2026-02-01,-4200,Program staff payroll,Tutoring,Project Funds,7: Salaries,,yes,,,,x,x,2026-02-05,x,x,2026-02-06,
2026-02-10,-180,Cloud hosting,Publishing,,14: Technology,,yes,,,,x,x,2026-02-12,,,,
2026-03-01,-500,Negotiated indirect,,Indirect Funds,11a: Fees: management,,,,,,,,,,,
2026-03-04,-950,Fundraising consultant,,,11e: Fees: professional fundraising,,yes,,,,x,x,2026-03-06,x,x,2026-03-06,
```

And a `BSA_Balances` tab:

```csv
Date,Balance,Available,,,,Account
2026-01-31,52000,52000,,,,Operating checking
2026-01-31,25000,25000,,,,Reserve savings
```
