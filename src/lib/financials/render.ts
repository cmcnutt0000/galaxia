/**
 * Statement documents → printable HTML.
 *
 * The output is a standalone page: no external stylesheets, fonts, or scripts,
 * so it prints identically from the browser's own dialog and from headless
 * Chromium. Screen and print styles are the same on purpose — what you preview
 * in the tab is what lands in the PDF.
 *
 * Deliberately plain. These pages go to an accountant and a board, and Galaxia's
 * neo-brutalist borders and lowercase headings would read as decoration on a
 * document whose whole job is to look like a financial statement.
 */

import type { StatementDoc, StatementTable, StatementRow } from "./statements";
import type { OrgProfile } from "./classify";

export function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Accounting-style currency: parentheses for negatives, em dash for zero.
 * Zeros as "—" is the convention on a printed statement; a page of "$0.00"
 * reads as noise and hides the numbers that matter.
 */
function money(n: number): string {
  if (Math.abs(n) < 0.005) return "—";
  const abs = Math.abs(n).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return n < 0 ? `(${abs})` : abs;
}

function cell(v: number | string | null): string {
  if (v === null || v === "") return "";
  if (typeof v === "number") return money(v);
  return escapeHtml(v);
}

function renderRow(row: StatementRow, table: StatementTable): string {
  if (row.kind === "spacer") {
    return `<tr class="spacer"><td colspan="${table.columns.length + 1}"></td></tr>`;
  }

  const cls = ["row", row.kind ?? "normal", `indent-${row.indent ?? 0}`].join(" ");
  const label =
    escapeHtml(row.label) + (row.marker ? `<sup>${escapeHtml(row.marker)}</sup>` : "");

  // Section headers span the table — they label what follows, they don't hold data.
  if (row.kind === "section" && row.values.length === 0) {
    return `<tr class="${cls}"><td colspan="${table.columns.length + 1}">${label}</td></tr>`;
  }

  const cells = table.columns
    .map((_, i) => {
      const v = row.values[i] ?? null;
      const align = table.align?.[i] ?? "right";
      const isNumeric = typeof v === "number";
      return `<td class="val ${align} ${isNumeric ? "num" : ""}">${cell(v)}</td>`;
    })
    .join("");

  return `<tr class="${cls}"><th scope="row">${label}</th>${cells}</tr>`;
}

function renderTable(table: StatementTable): string {
  const caption = table.caption
    ? `<caption>${escapeHtml(table.caption)}</caption>`
    : "";
  const head = table.columns
    .map((c, i) => `<th class="${table.align?.[i] ?? "right"}">${escapeHtml(c)}</th>`)
    .join("");

  return `
    <table class="stmt ${table.wide ? "wide" : ""}">
      ${caption}
      <thead><tr><th class="left"></th>${head}</tr></thead>
      <tbody>${table.rows.map((r) => renderRow(r, table)).join("")}</tbody>
    </table>`;
}

function renderNotes(notes: string[]): string {
  if (!notes.length) return "";
  return `
    <section class="notes">
      <h3>Notes</h3>
      <ol>${notes.map((n) => `<li>${escapeHtml(n)}</li>`).join("")}</ol>
    </section>`;
}

function renderDoc(doc: StatementDoc, org: OrgProfile): string {
  const orgLines = [
    org.address ? escapeHtml(org.address) : "",
    org.ein ? `EIN ${escapeHtml(org.ein)}` : "",
  ]
    .filter(Boolean)
    .join(" &nbsp;·&nbsp; ");

  return `
  <article class="doc">
    <header class="doc-head">
      <div class="org">${escapeHtml(org.name)}</div>
      ${orgLines ? `<div class="org-meta">${orgLines}</div>` : ""}
      <h1>${escapeHtml(doc.title)}</h1>
      <div class="period">${escapeHtml(doc.subtitle)}</div>
    </header>
    ${doc.tables.map(renderTable).join("")}
    ${renderNotes(doc.notes)}
  </article>`;
}

const STYLES = `
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 2rem 1.5rem 4rem;
    background: #f4f4f5;
    color: #18181b;
    font: 11pt/1.45 "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif;
    -webkit-font-smoothing: antialiased;
  }
  .sheet {
    max-width: 7.5in;
    margin: 0 auto;
    background: #fff;
    padding: 0.6in 0.7in;
    box-shadow: 0 1px 3px rgba(0,0,0,.14), 0 8px 24px rgba(0,0,0,.06);
  }
  .doc + .doc { margin-top: 3rem; padding-top: 2rem; border-top: 1px solid #d4d4d8; }

  .doc-head { text-align: center; margin-bottom: 1.6rem; }
  .org { font-size: 13pt; font-weight: 700; letter-spacing: .01em; }
  .org-meta { font-size: 8.5pt; color: #52525b; margin-top: .15rem; }
  h1 { font-size: 12.5pt; font-weight: 700; margin: .9rem 0 .2rem; }
  .period { font-size: 10pt; color: #3f3f46; }

  table.stmt { width: 100%; border-collapse: collapse; margin: 0 0 1.5rem; }
  table.stmt caption {
    caption-side: top;
    text-align: left;
    font-size: 9.5pt;
    font-weight: 700;
    letter-spacing: .04em;
    text-transform: uppercase;
    color: #3f3f46;
    padding: .9rem 0 .45rem;
    border-bottom: 1px solid #a1a1aa;
    margin-bottom: .3rem;
  }
  table.stmt thead th {
    font-size: 8.5pt;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: .04em;
    color: #3f3f46;
    padding: .3rem .5rem;
    border-bottom: 1.5px solid #18181b;
    vertical-align: bottom;
  }
  table.stmt th, table.stmt td { padding: .22rem .5rem; }
  table.stmt th[scope="row"] { font-weight: 400; text-align: left; }
  .left { text-align: left; }
  .right { text-align: right; }
  /* Figures align on the decimal and read down the column cleanly. */
  td.num {
    font-variant-numeric: tabular-nums;
    font-feature-settings: "tnum" 1;
  }
  sup { font-size: 7pt; color: #3f3f46; padding-left: .15em; }

  .indent-1 th[scope="row"] { padding-left: 1.1rem; }
  .indent-2 th[scope="row"] { padding-left: 2.2rem; }

  tr.section th, tr.section td {
    font-weight: 700;
    font-size: 9pt;
    letter-spacing: .05em;
    text-transform: uppercase;
    padding-top: .7rem;
  }
  tr.subtotal th, tr.subtotal td { font-weight: 700; border-top: 1px solid #71717a; }
  tr.total th, tr.total td {
    font-weight: 700;
    border-top: 1px solid #18181b;
    border-bottom: 3px double #18181b;
  }
  tr.spacer td { height: .55rem; padding: 0; }

  .notes { margin-top: 1.5rem; padding-top: .8rem; border-top: 1px solid #d4d4d8; }
  .notes h3 {
    font-size: 8.5pt;
    text-transform: uppercase;
    letter-spacing: .06em;
    color: #3f3f46;
    margin: 0 0 .5rem;
  }
  .notes ol { margin: 0; padding-left: 1.2rem; }
  .notes li { font-size: 8.5pt; line-height: 1.5; color: #27272a; margin-bottom: .4rem; }

  .stamp {
    margin-top: 2.5rem;
    padding-top: .6rem;
    border-top: 1px solid #d4d4d8;
    font-size: 8pt;
    color: #52525b;
    display: flex;
    justify-content: space-between;
    gap: 1rem;
  }

  .toolbar {
    max-width: 7.5in;
    margin: 0 auto 1rem;
    display: flex;
    justify-content: flex-end;
    gap: .5rem;
  }
  .toolbar button {
    font: inherit;
    font-size: 9.5pt;
    padding: .4rem .9rem;
    border: 1px solid #18181b;
    border-radius: 999px;
    background: #18181b;
    color: #fff;
    cursor: pointer;
  }

  @media print {
    body { background: #fff; padding: 0; font-size: 10pt; }
    .sheet { max-width: none; padding: 0; box-shadow: none; }
    .toolbar { display: none; }
    .doc { break-after: page; }
    .doc:last-child { break-after: auto; }
    .doc + .doc { margin-top: 0; padding-top: 0; border-top: none; }
    table.stmt { break-inside: auto; }
    tr { break-inside: avoid; break-after: auto; }
    thead { display: table-header-group; }
    .notes { break-inside: avoid; }
    /* A wide table would otherwise spill off a portrait page. */
    table.stmt.wide { font-size: 8pt; }
    table.stmt.wide th, table.stmt.wide td { padding: .14rem .3rem; }
  }

  @page { size: letter; margin: 0.6in 0.55in 0.7in; }
`;

export interface PageOptions {
  org: OrgProfile;
  /** ISO timestamp the document was generated. */
  generatedAt: string;
  generatedBy: string;
  /** Adds a browser print button. Omitted for headless PDF rendering. */
  withPrintButton?: boolean;
}

export function renderPage(docs: StatementDoc[], opts: PageOptions): string {
  const title = docs.length === 1 ? docs[0].title : "Financial Statement Packet";
  const when = new Date(opts.generatedAt).toLocaleString("en-US", {
    dateStyle: "long",
    timeStyle: "short",
  });

  const stamp = `
    <div class="stamp">
      <span>${escapeHtml(opts.org.name)} · Cash basis · Unaudited</span>
      <span>Generated ${escapeHtml(when)}${opts.generatedBy ? ` by ${escapeHtml(opts.generatedBy)}` : ""}</span>
    </div>`;

  const toolbar = opts.withPrintButton
    ? `<div class="toolbar"><button type="button" onclick="window.print()">Print / Save as PDF</button></div>`
    : "";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} — ${escapeHtml(opts.org.name)}</title>
<style>${STYLES}</style>
</head>
<body>
${toolbar}
<main class="sheet">
${docs.map((d) => renderDoc(d, opts.org)).join("")}
${stamp}
</main>
</body>
</html>`;
}
