/**
 * Receipt reconciliation: read budget expense rows, match uploaded receipts to
 * them with Claude vision, and persist results.
 *
 * Server-only. The matching strategy: pass each receipt image plus the year's
 * expense rows to Sonnet, which extracts {vendor, amount, date} and picks the
 * best-matching row - disambiguating same-amount rows (e.g. subscriptions) by
 * date and vendor context, and flagging rows that already have a receipt.
 */

import { createHash, randomUUID } from "crypto";
import { put } from "@vercel/blob";
import { env } from "@/lib/env";
import {
  getSheetValues,
  getSheetNames,
  batchGetSheetValues,
  budgetSheetIdForYear,
  updateSheetCell,
  batchGetCellLinks,
  updateSheetCells,
} from "@/lib/google-sheets";
import type { InValue } from "@libsql/client";
import { getDb } from "@/lib/db";
import { ensureInit } from "@/lib/pm-store";
import { MODEL_USAGE } from "@/lib/model-config";
import {
  LEDGER_TAB,
  LEDGER_FIRST_DATA_ROW,
  LEDGER_NOTES_COL,
  hasLedgerTab,
  getLedgerRows,
} from "@/lib/ledger";
import { getOrgProfile } from "@/lib/financials/classify";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** An expense line a receipt can attach to. `row` is the 1-based sheet row.
 *  On 2026+ sheets `sheet` is "Ledger" (receipt column H); on 2025 sheets it's
 *  a monthly tab name (receipt column G). */
export interface ExpenseRow {
  sheet: string; // "Ledger" (2026+) or monthly tab name, e.g. "January" (2025)
  row: number; // 1-based row number in that tab
  date: string; // YYYY-MM-DD
  amount: number; // negative for debits (matches sheet sign)
  description: string;
  hasReceipt: boolean; // receipt column already populated
}

/** Which column holds the receipt link on a given tab. */
export function receiptCol(sheet: string): string {
  return sheet === LEDGER_TAB ? "H" : "G";
}

export interface MatchSuggestion {
  sheet: string;
  row: number;
  confidence: "high" | "medium" | "low";
  reason: string;
}

export interface MatchResult {
  vendor: string;
  amount: number;
  receiptDate: string;
  bestMatch: MatchSuggestion | null;
  alternates: { sheet: string; row: number; reason: string }[];
  alreadyLinked: boolean;
  vendorMatch: boolean;
  notes: string;
}

export interface ReceiptRecord {
  id: string;
  fileHash: string;
  fileName: string;
  blobUrl: string;
  year: string;
  vendor: string;
  amount: number;
  receiptDate: string | null;
  matchedSheet: string | null;
  matchedRow: number | null;
  status: string; // pending | approved | rejected
  createdBy: string;
  createdAt: string;
}

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

// ---------------------------------------------------------------------------
// Parsing helpers (mirror the budget route's tolerant parsing)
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
  if (typeof val === "number" && val > 30000 && val < 100000) {
    const epoch = new Date(1899, 11, 30);
    return new Date(epoch.getTime() + val * 86400000).toISOString().slice(0, 10);
  }
  const s = String(val).trim();
  if (/^\d{5}$/.test(s)) {
    const epoch = new Date(1899, 11, 30);
    return new Date(epoch.getTime() + parseInt(s, 10) * 86400000)
      .toISOString()
      .slice(0, 10);
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) {
    const [, mo, d, y] = m;
    const year = y.length === 2 ? `20${y}` : y;
    return `${year}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`;
  }
  return s;
}

export function sha256(buf: Buffer | Uint8Array): string {
  return createHash("sha256").update(buf).digest("hex");
}

/**
 * Read the same column range from many tabs in a single batchGet, returned keyed
 * by tab name. Google normalizes the returned range key (e.g. "January!A1:G120"),
 * so the tab portion is parsed back out to match results to the requested tab.
 */
async function readTabsByName(
  spreadsheetId: string,
  tabs: string[],
  range: string
): Promise<Map<string, string[][]>> {
  const byTab = new Map<string, string[][]>();
  if (!tabs.length) return byTab;
  const valuesByRange = await batchGetSheetValues(
    spreadsheetId,
    tabs.map((tab) => `'${tab}'!${range}`)
  );
  for (const [returnedRange, vals] of valuesByRange) {
    const tab = returnedRange.replace(/!.*$/, "").replace(/^'|'$/g, "");
    byTab.set(tab, vals);
  }
  return byTab;
}

// ---------------------------------------------------------------------------
// Read expense rows for a year
// ---------------------------------------------------------------------------

/**
 * Read all expense (debit) rows across the monthly tabs of a year's budget
 * sheet. Returns rows with their absolute 1-based sheet row number so a
 * HYPERLINK can later be written into the receipt column of the exact row.
 *
 * Column layout (matches budget route): A date, B amount, C description,
 * D/E/F category buckets, G receipt.
 */
export async function getExpenseRows(year: number | string): Promise<ExpenseRow[]> {
  const sheetId = budgetSheetIdForYear(year);
  if (!sheetId || !env.GOOGLE_SERVICE_ACCOUNT_EMAIL || !env.GOOGLE_SERVICE_ACCOUNT_KEY) {
    throw new Error("Google Sheets not configured for this year");
  }

  // 2026+: one Ledger tab is the book of record; receipts live in column H.
  if (await hasLedgerTab(sheetId)) {
    return (await getLedgerRows(sheetId))
      .filter((r) => r.amount < 0 && r.description)
      .map((r) => ({
        sheet: LEDGER_TAB,
        row: r.row,
        date: r.date,
        amount: r.amount,
        description: r.description,
        hasReceipt: r.receipt.length > 0,
      }));
  }

  const sheetNames = await getSheetNames(sheetId);
  const monthlySheets = sheetNames.filter((n) =>
    MONTH_NAMES.some((m) => n.toLowerCase() === m.toLowerCase())
  );

  // One batchGet for every month tab instead of a read per tab - a per-tab loop
  // trips the Sheets "read requests per minute per user" quota (HTTP 429).
  const valuesByTab = await readTabsByName(sheetId, monthlySheets, "A:G");

  const out: ExpenseRow[] = [];
  for (const sheet of monthlySheets) {
    const rows = valuesByTab.get(sheet) || [];
    if (rows.length < 3) continue;
    // First two rows are headers; data starts at sheet row 3 (index 2).
    for (let i = 2; i < rows.length; i++) {
      const r = rows[i];
      if (!r || !r[0]) continue;
      const date = parseDate(r[0]);
      if (!/^\d{4}-\d{2}-\d{2}/.test(date)) continue;
      const amount = parseAmount(r[1]);
      if (amount >= 0) continue; // expenses only (debits are negative)
      const description = String(r[2] || "").trim();
      if (!description) continue;
      out.push({
        sheet,
        row: i + 1, // 0-indexed array -> 1-based sheet row
        date,
        amount,
        description,
        hasReceipt: String(r[6] || "").trim().length > 0,
      });
    }
  }
  return out;
}

/** Expense rows in a given month that still lack a receipt. On month-tab
 *  sheets the month is a tab; on Ledger sheets it's a date filter. */
export async function getMissingExpenseRows(
  year: number | string,
  month: string
): Promise<ExpenseRow[]> {
  const all = await getExpenseRows(year);
  const m = month.toLowerCase();
  const monthNum = MONTH_NAMES.findIndex((n) => n.toLowerCase() === m) + 1;
  return all.filter((r) => {
    if (r.hasReceipt) return false;
    if (r.sheet === LEDGER_TAB) {
      return monthNum > 0 && parseInt(r.date.slice(5, 7), 10) === monthNum;
    }
    return r.sheet.toLowerCase() === m;
  });
}

// ---------------------------------------------------------------------------
// Internal controls - per-reviewer sign-off on receipts
// ---------------------------------------------------------------------------
//
// Each reviewer owns a 3-column block: "Authorized Use" (checkbox), "Receipt"
// (checkbox), "Date". A row is "reviewed" once that reviewer's Date is filled.
// The two reviewers are positional slots; their display names come from the org
// profile (reviewerA / reviewerB) and are resolved via `reviewerLabel`.
//   A → L (auth) / M (receipt) / N (date)   [indices 11/12/13]
//   B → O (auth) / P (receipt) / Q (date)   [indices 14/15/16]
// The Ledger tab deliberately kept the same reviewer column letters as the
// month tabs, so one config serves both layouts. Only the Notes column moved:
// J on month tabs (index 9), R on the Ledger (J holds the invoice # there).

export type Reviewer = "a" | "b";

interface ReviewerCols {
  authUse: string; // A1 column letter
  receipt: string;
  date: string;
  dateIdx: number; // 0-based index in an A:S read
}

export const REVIEWERS: Record<Reviewer, ReviewerCols> = {
  a: { authUse: "L", receipt: "M", date: "N", dateIdx: 13 },
  b: { authUse: "O", receipt: "P", date: "Q", dateIdx: 16 },
};

/** Resolve a slot's configured display name from the org profile. */
async function reviewerLabel(slot: Reviewer): Promise<string> {
  const org = await getOrgProfile();
  return slot === "a" ? org.reviewerA : org.reviewerB;
}

const NOTES_COL = "J"; // month tabs; the Ledger uses LEDGER_NOTES_COL ("R")

function notesCol(sheet: string): string {
  return sheet === LEDGER_TAB ? LEDGER_NOTES_COL : NOTES_COL;
}

export interface ICRow {
  sheet: string;
  row: number;
  date: string;
  amount: number;
  description: string;
  category: string;
  receiptUrl: string | null; // null when the receipt is a typed filename, not a link
  receiptName: string;
}

/**
 * Receipts (receipt column populated) in a year that the given reviewer hasn't signed
 * off yet (their Date column is empty). Receipt URLs are resolved from any link
 * type - including Drive/Docs smart-chips, not just =HYPERLINK formulas.
 */
export async function getInternalControlRows(
  year: number | string,
  reviewer: Reviewer
): Promise<ICRow[]> {
  const cfg = REVIEWERS[reviewer];
  const sheetId = budgetSheetIdForYear(year);
  if (!sheetId || !env.GOOGLE_SERVICE_ACCOUNT_EMAIL || !env.GOOGLE_SERVICE_ACCOUNT_KEY) {
    throw new Error("Google Sheets not configured for this year");
  }

  // 2026+: everything is on the Ledger tab (receipt links in column H).
  if (await hasLedgerTab(sheetId)) {
    const [valuesByTab, links] = await Promise.all([
      readTabsByName(sheetId, [LEDGER_TAB], "A:S"),
      batchGetCellLinks(sheetId, [`'${LEDGER_TAB}'!H:H`]),
    ]);
    const rows = valuesByTab.get(LEDGER_TAB) || [];
    const hLinks = links.get(LEDGER_TAB) || [];
    const out: ICRow[] = [];
    for (let i = LEDGER_FIRST_DATA_ROW - 1; i < rows.length; i++) {
      const r = rows[i];
      if (!r || !r[0]) continue;
      const date = parseDate(r[0]);
      if (!/^\d{4}-\d{2}-\d{2}/.test(date)) continue;
      const amount = parseAmount(r[1]);
      if (amount >= 0) continue; // expenses only
      const description = String(r[2] || "").trim();
      if (!description) continue;
      const link = hLinks[i];
      const hDisplay = String(r[7] || "").trim() || (link?.display || "").trim();
      if (!hDisplay) continue; // must have a receipt to review
      const revDate = r[cfg.dateIdx];
      if (revDate !== undefined && String(revDate).trim() !== "") continue;

      const category =
        [String(r[3] || "").trim(), String(r[4] || "").trim()].filter(Boolean).join(" · ") ||
        String(r[5] || "").trim();

      out.push({
        sheet: LEDGER_TAB,
        row: i + 1,
        date,
        amount,
        description,
        category,
        receiptUrl: link?.url || null,
        receiptName: hDisplay,
      });
    }
    return out;
  }

  const sheetNames = await getSheetNames(sheetId);
  const monthly = sheetNames.filter((n) =>
    MONTH_NAMES.some((m) => n.toLowerCase() === m.toLowerCase())
  );

  // Read all tabs in two batched requests (values + links) rather than two reads
  // per tab. The per-tab loop did ~2 reads × 12 months = ~24 reads per refresh,
  // which trips the Sheets "read requests per minute per user" quota (HTTP 429).
  const [valuesByTab, linksByTab] = await Promise.all([
    readTabsByName(sheetId, monthly, "A:S"),
    batchGetCellLinks(sheetId, monthly.map((sheet) => `'${sheet}'!G:G`)),
  ]);

  const out: ICRow[] = [];
  for (const sheet of monthly) {
    const rows = valuesByTab.get(sheet) || [];
    const gLinks = linksByTab.get(sheet) || [];
    if (rows.length < 3) continue;
    for (let i = 2; i < rows.length; i++) {
      const r = rows[i];
      if (!r || !r[0]) continue;
      const date = parseDate(r[0]);
      if (!/^\d{4}-\d{2}-\d{2}/.test(date)) continue;
      const amount = parseAmount(r[1]);
      if (amount >= 0) continue; // expenses only
      const description = String(r[2] || "").trim();
      if (!description) continue;
      const link = gLinks[i];
      const gDisplay = String(r[6] || "").trim() || (link?.display || "").trim();
      if (!gDisplay) continue; // must have a receipt to review
      // already reviewed by this person?
      const revDate = r[cfg.dateIdx];
      if (revDate !== undefined && String(revDate).trim() !== "") continue;

      const category =
        String(r[3] || "").trim() || String(r[4] || "").trim() || String(r[5] || "").trim() || "";

      out.push({
        sheet,
        row: i + 1,
        date,
        amount,
        description,
        category,
        receiptUrl: link?.url || null,
        receiptName: gDisplay,
      });
    }
  }
  return out;
}

function todayMDY(): string {
  const d = new Date();
  return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
}

/**
 * Record a reviewer's decision on a receipt row.
 * - approve: check Authorized Use + Receipt and stamp today's date.
 * - reject: stamp today's date (boxes left unchecked) and append the reason to
 *   the shared Notes column.
 */
export async function reviewInternalControl(opts: {
  year: number | string;
  sheet: string;
  row: number;
  reviewer: Reviewer;
  action: "approve" | "reject";
  reason?: string;
}): Promise<void> {
  const cfg = REVIEWERS[opts.reviewer];
  const sheetId = budgetSheetIdForYear(opts.year);
  const date = todayMDY();

  if (opts.action === "approve") {
    await updateSheetCells(sheetId, [
      { range: `'${opts.sheet}'!${cfg.authUse}${opts.row}`, value: "TRUE" },
      { range: `'${opts.sheet}'!${cfg.receipt}${opts.row}`, value: "TRUE" },
      { range: `'${opts.sheet}'!${cfg.date}${opts.row}`, value: date },
    ]);
    return;
  }

  // reject - append reason to Notes (preserving anything already there)
  const nCol = notesCol(opts.sheet);
  const reason = (opts.reason || "").trim() || "no reason given";
  const existing = String(
    (await getSheetValues(sheetId, `'${opts.sheet}'!${nCol}${opts.row}`))?.[0]?.[0] || ""
  ).trim();
  const note = `Rejected (${await reviewerLabel(opts.reviewer)}): ${reason}`;
  const combined = existing ? `${existing} | ${note}` : note;
  await updateSheetCells(sheetId, [
    { range: `'${opts.sheet}'!${nCol}${opts.row}`, value: combined },
    { range: `'${opts.sheet}'!${cfg.date}${opts.row}`, value: date },
  ]);
}

// ---------------------------------------------------------------------------
// Gmail email verifier (pick the receipt email for a known expense)
// ---------------------------------------------------------------------------

export interface EmailCandidate {
  id: string;
  subject: string;
  from: string;
  date: string;
  snippet: string;
  attachmentNames: string[];
}

export interface EmailVerifyResult {
  messageId: string | null;
  useAttachment: boolean;
  attachmentName: string | null;
  confidence: "high" | "medium" | "low";
  vendorMatch: boolean;
  emailVendor: string;
  reason: string;
}

const EMAIL_VERIFY_TOOL = {
  name: "report_email_match",
  description: "Report which candidate email (if any) is the receipt for the expense.",
  input_schema: {
    type: "object" as const,
    properties: {
      message_id: { type: ["string", "null"], description: "id of the matching email, or null if none fit" },
      use_attachment: { type: "boolean", description: "true if a PDF/image attachment is the receipt; false to use the email body" },
      attachment_name: { type: ["string", "null"], description: "filename of the attachment to use, if any" },
      confidence: { type: "string", enum: ["high", "medium", "low"] },
      vendor_match: { type: "boolean", description: "true ONLY if the email's vendor clearly matches the expense's vendor/description; false if it matched mainly on amount" },
      email_vendor: { type: "string", description: "the vendor/merchant name on the email, e.g. Meijer" },
      reason: { type: "string", description: "ONE short phrase, max ~10 words, e.g. 'exact vendor + amount + date match'" },
    },
    required: ["message_id", "use_attachment", "confidence", "vendor_match"],
  },
};

/**
 * Ask Haiku which candidate email is the receipt for a known expense
 * (vendor/amount/date are already known from the budget row).
 */
export async function verifyReceiptEmail(
  target: { vendor: string; amount: number; date: string },
  candidates: EmailCandidate[]
): Promise<EmailVerifyResult> {
  const apiKey = env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set");

  const candidateText = candidates
    .map(
      (c, i) =>
        `[${i}] id=${c.id}\n  subject: ${c.subject}\n  from: ${c.from}\n  date: ${c.date}\n  attachments: ${
          c.attachmentNames.length ? c.attachmentNames.join(", ") : "(none)"
        }\n  snippet: ${c.snippet.slice(0, 300)}`
    )
    .join("\n\n");

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: MODEL_USAGE.receipt_gmail_verify.model,
      max_tokens: MODEL_USAGE.receipt_gmail_verify.maxTokens,
      tools: [EMAIL_VERIFY_TOOL],
      tool_choice: { type: "tool", name: "report_email_match" },
      messages: [
        {
          role: "user",
          content:
            `Expense needing a receipt:\n` +
            `  vendor/description: ${target.vendor}\n` +
            `  amount: $${Math.abs(target.amount).toFixed(2)}\n` +
            `  bank-post date: ${target.date}\n\n` +
            `Candidate emails (found by searching that amount):\n${candidateText}\n\n` +
            `Pick the one email that is the purchase receipt/order confirmation for this exact expense. ` +
            `Match on vendor and amount; the email date is usually on or before the bank-post date. ` +
            `If an attached PDF/image is the receipt, set use_attachment=true and give its filename; ` +
            `otherwise the email body is the receipt. If none of the emails fit, set message_id to null.\n\n` +
            `Set vendor_match=true ONLY when the email's vendor clearly matches the expense's ` +
            `vendor/description; set it false if the email matched mainly on the amount (different or ` +
            `unclear vendor). Put the email's merchant name in email_vendor.\n\n` +
            `Keep "reason" to ONE short phrase (max ~10 words) - e.g. "exact vendor + amount + date match" ` +
            `or "amount matches but vendor differs". No full sentences, no restating the amount/date.`,
        },
      ],
    }),
  });

  if (!res.ok) {
    throw new Error(`Email verify error: ${res.status} ${(await res.text()).slice(0, 200)}`);
  }

  const data = (await res.json()) as { content: ClaudeContentBlock[] };
  const toolUse = data.content.find((b) => b.type === "tool_use");
  const inp = (toolUse?.input || {}) as Record<string, unknown>;
  const mid = inp.message_id;
  return {
    messageId: mid && mid !== "null" ? String(mid) : null,
    useAttachment: Boolean(inp.use_attachment),
    attachmentName: inp.attachment_name ? String(inp.attachment_name) : null,
    confidence: (["high", "medium", "low"].includes(String(inp.confidence))
      ? inp.confidence
      : "low") as EmailVerifyResult["confidence"],
    vendorMatch: inp.vendor_match !== false,
    emailVendor: String(inp.email_vendor || ""),
    reason: String(inp.reason || ""),
  };
}

// ---------------------------------------------------------------------------
// Gusto payroll roll-ups
// ---------------------------------------------------------------------------
//
// Gusto (payroll) debits each contractor individually and around the same time,
// but sends ONE email listing every line - there's no per-payment email and no
// single "total" email. The amount-based Gmail search therefore misses them, so
// we read the one email, extract each person's payment line, and match each to
// its budget row by amount + the contractor's name in the row description.

export interface GustoLine {
  name: string; // contractor/employee name as shown on the email
  amount: number; // that person's payment, positive dollars
}

const GUSTO_TOOL = {
  name: "report_gusto_lines",
  description: "Report each individual person's payment found in a Gusto payroll email.",
  input_schema: {
    type: "object" as const,
    properties: {
      is_payment_email: {
        type: "boolean",
        description: "true only if this email is a Gusto payroll/contractor payment summary listing individual payouts",
      },
      lines: {
        type: "array",
        description: "One entry per person paid",
        items: {
          type: "object",
          properties: {
            name: { type: "string", description: "the contractor/employee full name" },
            amount: { type: "number", description: "the amount actually paid to this person (their net line total), positive dollars" },
          },
          required: ["name", "amount"],
        },
      },
    },
    required: ["is_payment_email", "lines"],
  },
};

/** Flatten a Gusto HTML email to line-preserving text so the extractor can see
 *  each "Name … $Amount" row. Keeps table row/cell boundaries as separators. */
export function gustoBodyToText(body: { mimeType: string; content: string }): string {
  let s = body.content;
  if (body.mimeType === "text/html") {
    s = s
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<\/(tr|p|div|li|h[1-6])>/gi, "\n")
      .replace(/<\/td>/gi, " | ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
      .replace(/&[a-z]+;/gi, " ");
  }
  return s
    .split("\n")
    .map((ln) => ln.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .join("\n")
    .slice(0, 20000);
}

/** Extract each contractor payment line from a Gusto email body (already
 *  flattened to text). Returns [] when the email isn't a per-person payment. */
export async function extractGustoLines(emailText: string): Promise<GustoLine[]> {
  const apiKey = env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set");

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: MODEL_USAGE.receipt_gusto_extract.model,
      max_tokens: MODEL_USAGE.receipt_gusto_extract.maxTokens,
      tools: [GUSTO_TOOL],
      tool_choice: { type: "tool", name: "report_gusto_lines" },
      messages: [
        {
          role: "user",
          content:
            `This is an email from Gusto (a payroll provider). If it is a payroll or contractor ` +
            `payment summary, extract EACH individual person's payment as {name, amount}. Use the ` +
            `net amount actually paid to that person (their per-person line total) - never a tax ` +
            `subtotal or the grand total. If this is not a per-person payment summary (e.g. a ` +
            `reminder, an invoice for a single Gusto fee, or a general notice), set ` +
            `is_payment_email=false and lines=[].\n\nEmail:\n${emailText.slice(0, 12000)}`,
        },
      ],
    }),
  });

  if (!res.ok) {
    throw new Error(`Gusto extract error: ${res.status} ${(await res.text()).slice(0, 200)}`);
  }

  const data = (await res.json()) as { content: ClaudeContentBlock[] };
  const inp = (data.content.find((b) => b.type === "tool_use")?.input || {}) as Record<string, unknown>;
  if (!inp.is_payment_email) return [];
  const lines = Array.isArray(inp.lines) ? (inp.lines as Record<string, unknown>[]) : [];
  return lines
    .map((l) => ({ name: String(l.name || "").trim(), amount: Math.abs(Number(l.amount) || 0) }))
    .filter((l) => l.name && l.amount > 0);
}

function normName(s: string): string {
  return s.toLowerCase().replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Match Gusto line items to missing budget rows by cent-exact amount. Each row
 * is used at most once. A contractor-name overlap with the row description is
 * the strongest signal when the bank happens to carry the name - but the bank
 * descriptor is usually just "GUSTO …" with no name, and a payroll run repeats
 * amounts (identical stipends), so same-amount rows whose description says
 * Gusto are interchangeable: they assign in row order rather than being
 * skipped as ambiguous. Only non-Gusto rows keep the name-overlap requirement,
 * which guards against pinning "Jane Doe $500" onto an unrelated $500 charge.
 *
 * `emailDate` (ISO) is the payroll email's own date: with two runs in one
 * month, each email's lines prefer the rows debited nearest that email's date
 * (the bank posts a run within a few days of its email), so the second run's
 * $52.50 can't claim the first run's row.
 */
export function matchGustoLinesToRows(
  lines: GustoLine[],
  rows: ExpenseRow[],
  emailDate?: string
): Array<{ line: GustoLine; row: ExpenseRow }> {
  const used = new Set<string>();
  const out: Array<{ line: GustoLine; row: ExpenseRow }> = [];
  const emailMs = emailDate ? Date.parse(emailDate) : NaN;
  const dateDist = (r: ExpenseRow): number =>
    Number.isNaN(emailMs) ? 0 : Math.abs(Date.parse(r.date) - emailMs);
  for (const line of lines) {
    const nameTokens = normName(line.name).split(" ").filter((t) => t.length > 1);
    const sameAmount = rows.filter(
      (r) => !used.has(`${r.sheet}:${r.row}`) && Math.abs(Math.abs(r.amount) - line.amount) < 0.01
    );
    if (!sameAmount.length) continue;
    const scored = sameAmount
      .map((r) => {
        const desc = normName(r.description);
        return {
          r,
          overlap: nameTokens.filter((t) => desc.includes(t)).length,
          gusto: /gusto/i.test(r.description),
        };
      })
      .sort(
        (a, b) =>
          b.overlap - a.overlap ||
          Number(b.gusto) - Number(a.gusto) ||
          dateDist(a.r) - dateDist(b.r) ||
          a.r.row - b.r.row
      );
    const best = scored[0];
    if (sameAmount.length > 1 && best.overlap === 0 && !best.gusto) continue; // ambiguous - leave for manual
    used.add(`${best.r.sheet}:${best.r.row}`);
    out.push({ line, row: best.r });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Claude vision matcher
// ---------------------------------------------------------------------------

interface ClaudeContentBlock {
  type: string;
  text?: string;
  source?: { type: "base64"; media_type: string; data: string };
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
}

const MATCH_TOOL = {
  name: "report_match",
  description:
    "Report the extracted receipt fields and the best-matching budget row.",
  input_schema: {
    type: "object" as const,
    properties: {
      vendor: { type: "string", description: "Merchant/vendor name on the receipt, e.g. Meijer" },
      amount: { type: "number", description: "Receipt total as a positive number" },
      receipt_date: { type: "string", description: "Receipt date as YYYY-MM-DD, or empty if unreadable" },
      best_match: {
        type: ["object", "null"],
        properties: {
          sheet: { type: "string" },
          row: { type: "number" },
          confidence: { type: "string", enum: ["high", "medium", "low"] },
          reason: { type: "string", description: "ONE short phrase, max ~10 words, e.g. 'exact amount + date match'" },
        },
      },
      alternates: {
        type: "array",
        items: {
          type: "object",
          properties: {
            sheet: { type: "string" },
            row: { type: "number" },
            reason: { type: "string" },
          },
        },
      },
      already_linked: {
        type: "boolean",
        description: "True if the best-match row already has a receipt",
      },
      vendor_match: {
        type: "boolean",
        description: "true ONLY if the receipt's vendor clearly matches the best-match row's description; false if it matched mainly on amount",
      },
      notes: { type: "string" },
    },
    required: ["vendor", "amount", "receipt_date", "best_match", "already_linked", "vendor_match"],
  },
};

function buildCandidateText(candidates: ExpenseRow[]): string {
  const lines = candidates.map(
    (c) =>
      `sheet=${c.sheet} row=${c.row} date=${c.date} amount=${c.amount.toFixed(
        2
      )} desc="${c.description}" hasReceipt=${c.hasReceipt ? "yes" : "no"}`
  );
  return lines.join("\n");
}

/**
 * Send one receipt image + the year's expense rows to Claude and get a
 * structured match. The candidate list is identical across a batch, so it's
 * marked with cache_control to reuse the prompt cache across receipts.
 */
export async function matchReceiptWithClaude(
  imageBase64: string,
  mediaType: string,
  candidates: ExpenseRow[],
  hint?: string
): Promise<MatchResult> {
  const apiKey = env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set");

  const isPdf = mediaType === "application/pdf";
  const imageBlock: ClaudeContentBlock = isPdf
    ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: imageBase64 } }
    : { type: "image", source: { type: "base64", media_type: mediaType, data: imageBase64 } };

  const system = [
    {
      type: "text",
      text:
        "You reconcile expense receipts against a nonprofit's bank-fed budget. " +
        "Read the receipt to extract the vendor, total amount, and date. Then " +
        "find the single budget row that best matches. Matching rules:\n" +
        "1. Amount must match the receipt total (compare against the absolute " +
        "value of the row amount, which is negative for debits). A cent-level " +
        "match is strong evidence.\n" +
        "2. When multiple rows share the same amount (e.g. recurring " +
        "subscriptions), use the DATE to disambiguate - the bank-post date is " +
        "usually 0-5 days after the receipt date. Pick the closest plausible date.\n" +
        "3. Use the row description as a vendor cross-check (e.g. a Meijer " +
        "receipt matches a row mentioning MEIJER). Set vendor_match=true ONLY " +
        "when the receipt vendor clearly matches the row description; set it " +
        "false when you matched mainly on the amount.\n" +
        "4. If the best-match row already has a receipt (hasReceipt=yes), still " +
        "report it but set already_linked=true.\n" +
        "5. If nothing matches confidently, set best_match to null and explain " +
        "in notes. List up to 3 plausible alternates.\n" +
        "Keep every 'reason' and 'notes' field to ONE short phrase (max ~10 words) - " +
        "no full sentences, no restating the amount/date.\n" +
        "Always call report_match with your findings.",
    },
    {
      type: "text",
      text: "Candidate expense rows for the selected year:\n" + buildCandidateText(candidates),
      cache_control: { type: "ephemeral" },
    },
  ];

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: MODEL_USAGE.receipt_match.model,
      max_tokens: MODEL_USAGE.receipt_match.maxTokens,
      system,
      tools: [MATCH_TOOL],
      tool_choice: { type: "tool", name: "report_match" },
      messages: [
        {
          role: "user",
          content: [
            imageBlock,
            {
              type: "text",
              text:
                "Extract this receipt and match it to a budget row." +
                (hint ? `\n\nUser guidance for this match: ${hint}` : ""),
            },
          ],
        },
      ],
    }),
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Claude match error: ${res.status} ${err.slice(0, 300)}`);
  }

  const data = (await res.json()) as { content: ClaudeContentBlock[] };
  const toolUse = data.content.find((b) => b.type === "tool_use");
  if (!toolUse?.input) throw new Error("Claude did not return a structured match");

  const inp = toolUse.input as Record<string, unknown>;
  const bm = inp.best_match as Record<string, unknown> | null;

  // Cross-check already_linked against the candidate data we control, so a
  // model slip can't cause a silent overwrite.
  let alreadyLinked = Boolean(inp.already_linked);
  if (bm && typeof bm.row === "number") {
    const matchedCand = candidates.find(
      (c) => c.sheet === bm.sheet && c.row === bm.row
    );
    if (matchedCand?.hasReceipt) alreadyLinked = true;
  }

  return {
    vendor: String(inp.vendor || ""),
    amount: Number(inp.amount || 0),
    receiptDate: String(inp.receipt_date || ""),
    bestMatch: bm
      ? {
          sheet: String(bm.sheet || ""),
          row: Number(bm.row || 0),
          confidence: (["high", "medium", "low"].includes(String(bm.confidence))
            ? bm.confidence
            : "low") as MatchSuggestion["confidence"],
          reason: String(bm.reason || ""),
        }
      : null,
    alternates: Array.isArray(inp.alternates)
      ? (inp.alternates as Record<string, unknown>[]).slice(0, 3).map((a) => ({
          sheet: String(a.sheet || ""),
          row: Number(a.row || 0),
          reason: String(a.reason || ""),
        }))
      : [],
    alreadyLinked,
    vendorMatch: inp.vendor_match !== false,
    notes: String(inp.notes || ""),
  };
}

/** Cheap single-cell check: does the receipt cell of one row already hold one? */
export async function cellHasReceipt(
  year: number | string,
  sheet: string,
  row: number
): Promise<boolean> {
  const sheetId = budgetSheetIdForYear(year);
  const vals = await getSheetValues(sheetId, `'${sheet}'!${receiptCol(sheet)}${row}`);
  const v = vals?.[0]?.[0];
  return v != null && String(v).trim().length > 0;
}

// ---------------------------------------------------------------------------
// Write the receipt link into the receipt column (Ledger H / month-tab G)
// ---------------------------------------------------------------------------

export async function writeReceiptLink(
  year: number | string,
  sheet: string,
  row: number,
  blobUrl: string,
  label = "Receipt"
): Promise<void> {
  const sheetId = budgetSheetIdForYear(year);
  // Escape double quotes for the HYPERLINK formula string literals.
  const safeUrl = blobUrl.replace(/"/g, '""');
  const safeLabel = label.replace(/"/g, '""');
  const formula = `=HYPERLINK("${safeUrl}","${safeLabel}")`;
  await updateSheetCell(sheetId, `'${sheet}'!${receiptCol(sheet)}${row}`, formula);
}

/**
 * The single point where a receipt becomes permanent: upload to Blob (unless an
 * identical file is already on file), write the HYPERLINK into the receipt column, and
 * record an approved receipt. Called only on approval - nothing is persisted
 * before this. Returns { needsForce } if the row already has a receipt.
 */
export interface CommitOpts {
  year: string | number;
  sheet: string;
  row: number;
  label: string;
  buf: Buffer;
  mediaType: string;
  fileName: string;
  vendor: string;
  amount: number;
  receiptDate: string | null;
  createdBy: string;
  force?: boolean;
}

export async function commitReceipt(
  o: CommitOpts
): Promise<{ ok: true; id: string; blobUrl: string; sheet: string; row: number } | { needsForce: true }> {
  if (!o.force && (await cellHasReceipt(o.year, o.sheet, o.row))) {
    return { needsForce: true };
  }

  const hash = sha256(o.buf);
  const existing = await findReceiptByHash(hash);

  let id: string;
  let blobUrl: string;
  if (existing) {
    id = existing.id;
    blobUrl = existing.blobUrl;
  } else {
    id = randomUUID();
    const blob = await put(`receipts/${o.year}/${id}-${o.fileName}`, o.buf, {
      access: "public",
      contentType: o.mediaType,
      addRandomSuffix: true,
      // Force the public-store token explicitly. On Vercel multiple Blob stores
      // are connected; without this the SDK can fall back to OIDC + the private
      // BLOB_STORE_ID and reject a public upload.
      token: process.env.BLOB_READ_WRITE_TOKEN,
    });
    blobUrl = blob.url;
  }

  await writeReceiptLink(o.year, o.sheet, o.row, blobUrl, o.label);

  if (existing) {
    await updateReceipt(existing.id, { status: "approved", matchedSheet: o.sheet, matchedRow: o.row });
  } else {
    await insertReceipt({
      id,
      fileHash: hash,
      fileName: o.fileName,
      blobUrl,
      year: String(o.year),
      vendor: o.vendor,
      amount: o.amount,
      receiptDate: o.receiptDate,
      matchedSheet: o.sheet,
      matchedRow: o.row,
      status: "approved",
      createdBy: o.createdBy,
    });
  }

  return { ok: true, id, blobUrl, sheet: o.sheet, row: o.row };
}

// ---------------------------------------------------------------------------
// Receipt store (Turso)
// ---------------------------------------------------------------------------

function rowToRecord(r: Record<string, unknown>): ReceiptRecord {
  return {
    id: String(r.id),
    fileHash: String(r.file_hash),
    fileName: String(r.file_name || ""),
    blobUrl: String(r.blob_url),
    year: String(r.year),
    vendor: String(r.vendor || ""),
    amount: Number(r.amount || 0),
    receiptDate: r.receipt_date ? String(r.receipt_date) : null,
    matchedSheet: r.matched_sheet ? String(r.matched_sheet) : null,
    matchedRow: r.matched_row != null ? Number(r.matched_row) : null,
    status: String(r.status || "pending"),
    createdBy: String(r.created_by || ""),
    createdAt: String(r.created_at || ""),
  };
}

export async function findReceiptByHash(hash: string): Promise<ReceiptRecord | null> {
  await ensureInit();
  const db = getDb();
  const { rows } = await db.execute({
    sql: "SELECT * FROM receipts WHERE file_hash = ? LIMIT 1",
    args: [hash],
  });
  return rows.length ? rowToRecord(rows[0] as Record<string, unknown>) : null;
}

export async function insertReceipt(rec: {
  id: string;
  fileHash: string;
  fileName: string;
  blobUrl: string;
  year: string;
  vendor: string;
  amount: number;
  receiptDate: string | null;
  matchedSheet: string | null;
  matchedRow: number | null;
  status: string;
  createdBy: string;
}): Promise<void> {
  await ensureInit();
  const db = getDb();
  await db.execute({
    sql: `INSERT INTO receipts
      (id, file_hash, file_name, blob_url, year, vendor, amount, receipt_date,
       matched_sheet, matched_row, status, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      rec.id, rec.fileHash, rec.fileName, rec.blobUrl, rec.year, rec.vendor,
      rec.amount, rec.receiptDate, rec.matchedSheet, rec.matchedRow,
      rec.status, rec.createdBy,
    ],
  });
}

export async function updateReceipt(
  id: string,
  fields: Partial<{
    matchedSheet: string | null;
    matchedRow: number | null;
    status: string;
    vendor: string;
    amount: number;
    receiptDate: string | null;
  }>
): Promise<void> {
  await ensureInit();
  const db = getDb();
  const map: Record<string, string> = {
    matchedSheet: "matched_sheet",
    matchedRow: "matched_row",
    status: "status",
    vendor: "vendor",
    amount: "amount",
    receiptDate: "receipt_date",
  };
  const sets: string[] = [];
  const args: InValue[] = [];
  for (const [k, v] of Object.entries(fields)) {
    if (map[k]) {
      sets.push(`${map[k]} = ?`);
      args.push(v as InValue);
    }
  }
  if (!sets.length) return;
  sets.push("updated_at = datetime('now')");
  args.push(id);
  await db.execute({
    sql: `UPDATE receipts SET ${sets.join(", ")} WHERE id = ?`,
    args,
  });
}

export async function listReceipts(year: string): Promise<ReceiptRecord[]> {
  await ensureInit();
  const db = getDb();
  const { rows } = await db.execute({
    sql: "SELECT * FROM receipts WHERE year = ? ORDER BY created_at DESC",
    args: [year],
  });
  return rows.map((r) => rowToRecord(r as Record<string, unknown>));
}
