/**
 * Google Sheets API client using service account JWT auth.
 * Server-side only — no external dependencies.
 */

import { createSign } from "crypto";
import { env } from "@/lib/env";

// ---------------------------------------------------------------------------
// JWT auth for service account
// ---------------------------------------------------------------------------

let cachedToken: { token: string; expires: number } | null = null;

function base64url(data: string | Buffer): string {
  const b = typeof data === "string" ? Buffer.from(data) : data;
  return b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function getAccessToken(): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expires - 60_000) {
    return cachedToken.token;
  }

  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64url(
    JSON.stringify({
      iss: env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
      // Read/write — the receipt tool writes HYPERLINK formulas into column G.
      scope: "https://www.googleapis.com/auth/spreadsheets",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    })
  );

  const key = env.GOOGLE_SERVICE_ACCOUNT_KEY.replace(/\\n/g, "\n");
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${payload}`);
  const signature = base64url(signer.sign(key));

  const jwt = `${header}.${payload}.${signature}`;

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${jwt}`,
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Google auth failed: ${err.slice(0, 300)}`);
  }

  const data = await res.json();
  cachedToken = { token: data.access_token, expires: Date.now() + data.expires_in * 1000 };
  return cachedToken.token;
}

// ---------------------------------------------------------------------------
// Sheets API helpers
// ---------------------------------------------------------------------------

const SHEETS_BASE = "https://sheets.googleapis.com/v4/spreadsheets";

export async function getSheetValues(
  spreadsheetId: string,
  range: string
): Promise<string[][]> {
  const token = await getAccessToken();
  const url = `${SHEETS_BASE}/${spreadsheetId}/values/${encodeURIComponent(range)}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Sheets API error (${range}): ${err.slice(0, 300)}`);
  }

  const data = await res.json();
  return data.values || [];
}

export async function batchGetSheetValues(
  spreadsheetId: string,
  ranges: string[]
): Promise<Map<string, string[][]>> {
  const token = await getAccessToken();
  const params = ranges.map((r) => `ranges=${encodeURIComponent(r)}`).join("&");
  const url = `${SHEETS_BASE}/${spreadsheetId}/values:batchGet?${params}&valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Sheets batch API error: ${err.slice(0, 300)}`);
  }

  const data = await res.json();
  const result = new Map<string, string[][]>();
  for (const vr of data.valueRanges || []) {
    result.set(vr.range, vr.values || []);
  }
  return result;
}

export async function getSheetNames(spreadsheetId: string): Promise<string[]> {
  const token = await getAccessToken();
  const url = `${SHEETS_BASE}/${spreadsheetId}?fields=sheets.properties.title`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Sheets metadata error: ${err.slice(0, 300)}`);
  }

  const data = await res.json();
  return (data.sheets || []).map((s: { properties: { title: string } }) => s.properties.title);
}

/**
 * Map each tab title to its numeric sheetId (gid). The gid is required by the
 * formatting (batchUpdate) API, which addresses cells by sheetId + grid range
 * rather than A1 notation.
 */
export async function getSheetGidMap(spreadsheetId: string): Promise<Record<string, number>> {
  const token = await getAccessToken();
  const url = `${SHEETS_BASE}/${spreadsheetId}?fields=sheets.properties(title,sheetId)`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Sheets gid lookup error: ${err.slice(0, 300)}`);
  }
  const data = await res.json();
  const out: Record<string, number> = {};
  for (const s of data.sheets || []) {
    out[s.properties.title] = s.properties.sheetId;
  }
  return out;
}

/**
 * Bold a single cell via the formatting API. `row`/`col` are 0-based grid
 * indices (row 0 = sheet row 1, col 0 = column A). Used to mark the order-form
 * "Actual" subtotal so it reads as a total, not a line amount.
 */
export async function setCellBold(
  spreadsheetId: string,
  gid: number,
  row: number,
  col: number,
  bold = true
): Promise<void> {
  const token = await getAccessToken();
  const url = `${SHEETS_BASE}/${spreadsheetId}:batchUpdate`;
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      requests: [
        {
          repeatCell: {
            range: {
              sheetId: gid,
              startRowIndex: row,
              endRowIndex: row + 1,
              startColumnIndex: col,
              endColumnIndex: col + 1,
            },
            cell: { userEnteredFormat: { textFormat: { bold } } },
            fields: "userEnteredFormat.textFormat.bold",
          },
        },
      ],
    }),
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Sheets format error: ${err.slice(0, 300)}`);
  }
}

/**
 * Resolve the budget spreadsheet id for a given calendar year. Each year lives
 * in its own spreadsheet; falls back to GOOGLE_SHEETS_BUDGET_ID when a
 * year-specific id isn't configured.
 */
export function budgetSheetIdForYear(year: number | string): string {
  const y = String(year);
  const byYear: Record<string, string> = {
    "2025": env.GOOGLE_SHEETS_BUDGET_ID_2025,
    "2026": env.GOOGLE_SHEETS_BUDGET_ID_2026,
    "2027": env.GOOGLE_SHEETS_BUDGET_ID_2027,
  };
  return byYear[y] || env.GOOGLE_SHEETS_BUDGET_ID;
}

/**
 * Write a single value into a cell. Uses USER_ENTERED so formulas like
 * =HYPERLINK("url","label") are interpreted rather than stored as literal text.
 * `range` is A1 notation, e.g. `'January'!G15`.
 */
export async function updateSheetCell(
  spreadsheetId: string,
  range: string,
  value: string
): Promise<void> {
  const token = await getAccessToken();
  const url = `${SHEETS_BASE}/${spreadsheetId}/values/${encodeURIComponent(
    range
  )}?valueInputOption=USER_ENTERED`;

  const res = await fetch(url, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ range, majorDimension: "ROWS", values: [[value]] }),
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Sheets write error (${range}): ${err.slice(0, 300)}`);
  }
}

/**
 * Read a range with FORMULA rendering — cells return their formula text (e.g.
 * `=HYPERLINK("url","label")`) rather than the computed value. Used to recover
 * the real URL behind a receipt hyperlink in column G.
 */
export async function getSheetFormulas(
  spreadsheetId: string,
  range: string
): Promise<string[][]> {
  const token = await getAccessToken();
  const url = `${SHEETS_BASE}/${spreadsheetId}/values/${encodeURIComponent(range)}?valueRenderOption=FORMULA`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Sheets formula read error (${range}): ${err.slice(0, 300)}`);
  }
  const data = await res.json();
  return data.values || [];
}

/**
 * Resolve each cell's link in a single-column range, checking every way Sheets
 * can attach a URL: smart-chips (chipRuns), cell hyperlink, rich-text link runs,
 * and =HYPERLINK formulas. Returns one entry per row (index 0 = row 1).
 */
export async function getCellLinks(
  spreadsheetId: string,
  range: string
): Promise<{ display: string; url: string | null }[]> {
  const token = await getAccessToken();
  const fields = `sheets.data.rowData.values(${CELL_LINK_FIELDS})`;
  const url = `${SHEETS_BASE}/${spreadsheetId}?ranges=${encodeURIComponent(range)}&includeGridData=true&fields=${encodeURIComponent(fields)}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Sheets grid read error (${range}): ${err.slice(0, 300)}`);
  }
  const data = await res.json();
  const rowData = data.sheets?.[0]?.data?.[0]?.rowData || [];
  return parseLinkRowData(rowData);
}

// Fields needed to resolve a cell link by any of the ways Sheets attaches one.
const CELL_LINK_FIELDS =
  "formattedValue,hyperlink,userEnteredValue(formulaValue),chipRuns(chip(richLinkProperties(uri))),textFormatRuns(format(link(uri)))";

/** Resolve one column's worth of rowData into {display, url} entries. */
function parseLinkRowData(
  rowData: { values?: GridCell[] }[]
): { display: string; url: string | null }[] {
  return rowData.map((rd) => {
    const c = rd.values?.[0];
    const display = c?.formattedValue || "";
    let resolved: string | null = null;
    if (c) {
      const chip = c.chipRuns?.map((r) => r.chip?.richLinkProperties?.uri).find(Boolean);
      const runLink = c.textFormatRuns?.map((r) => r.format?.link?.uri).find(Boolean);
      const formula = c.userEnteredValue?.formulaValue || "";
      const fromFormula = formula.match(/HYPERLINK\("([^"]+)"/i)?.[1];
      resolved =
        chip ||
        c.hyperlink ||
        runLink ||
        fromFormula ||
        (/^https?:\/\//i.test(display) ? display : null) ||
        null;
    }
    return { display, url: resolved };
  });
}

/**
 * Like getCellLinks, but resolves several single-column ranges (one per tab) in
 * ONE spreadsheets.get request, keyed by tab name. Pass at most one range per
 * tab — results are grouped by sheet, so a second range on the same tab would be
 * dropped. Used to avoid firing a separate link read per month tab (Sheets
 * "read requests per minute" quota).
 */
export async function batchGetCellLinks(
  spreadsheetId: string,
  ranges: string[]
): Promise<Map<string, { display: string; url: string | null }[]>> {
  const out = new Map<string, { display: string; url: string | null }[]>();
  if (!ranges.length) return out;
  const token = await getAccessToken();
  const fields = `sheets.properties.title,sheets.data.rowData.values(${CELL_LINK_FIELDS})`;
  const rangeParams = ranges.map((r) => `ranges=${encodeURIComponent(r)}`).join("&");
  const url = `${SHEETS_BASE}/${spreadsheetId}?${rangeParams}&includeGridData=true&fields=${encodeURIComponent(fields)}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Sheets batch grid read error: ${err.slice(0, 300)}`);
  }
  const data = await res.json();
  for (const sheet of data.sheets || []) {
    const title = sheet.properties?.title;
    if (!title) continue;
    out.set(title, parseLinkRowData(sheet.data?.[0]?.rowData || []));
  }
  return out;
}

interface GridCell {
  formattedValue?: string;
  hyperlink?: string;
  userEnteredValue?: { formulaValue?: string };
  chipRuns?: { chip?: { richLinkProperties?: { uri?: string } } }[];
  textFormatRuns?: { format?: { link?: { uri?: string } } }[];
}

/**
 * Add one tab per title via the batchUpdate (addSheet) API, skipping titles that
 * already exist. Returns the titles actually created. Requires the service
 * account to have edit access on the spreadsheet.
 */
export async function createSheetTabs(
  spreadsheetId: string,
  titles: string[]
): Promise<string[]> {
  const existing = new Set((await getSheetNames(spreadsheetId)).map((t) => t.toLowerCase()));
  const toAdd = titles.filter((t) => !existing.has(t.trim().toLowerCase()));
  if (!toAdd.length) return [];

  const token = await getAccessToken();
  const url = `${SHEETS_BASE}/${spreadsheetId}:batchUpdate`;
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      requests: toAdd.map((title) => ({ addSheet: { properties: { title } } })),
    }),
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Sheets addSheet error: ${err.slice(0, 300)}`);
  }
  return toAdd;
}

/**
 * Write a rectangular block of rows starting at `range` (A1, e.g. `'Budget'!A1`).
 * Defaults to RAW so text like an email is stored verbatim, never parsed as a
 * formula. Pass `USER_ENTERED` for template data so "25000" becomes a number and
 * "2026-01-15" a date, the way a person typing it would get.
 */
export async function writeSheetRows(
  spreadsheetId: string,
  range: string,
  rows: string[][],
  valueInputOption: "RAW" | "USER_ENTERED" = "RAW"
): Promise<void> {
  if (!rows.length) return;
  const token = await getAccessToken();
  const url = `${SHEETS_BASE}/${spreadsheetId}/values/${encodeURIComponent(
    range
  )}?valueInputOption=${valueInputOption}`;
  const res = await fetch(url, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ range, majorDimension: "ROWS", values: rows }),
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Sheets write error (${range}): ${err.slice(0, 300)}`);
  }
}

/**
 * Write several cells in one request. `valueInputOption=USER_ENTERED` so TRUE
 * checks a checkbox and date strings parse as dates. Each update is one cell.
 */
export async function updateSheetCells(
  spreadsheetId: string,
  updates: { range: string; value: string }[]
): Promise<void> {
  if (!updates.length) return;
  const token = await getAccessToken();
  const url = `${SHEETS_BASE}/${spreadsheetId}/values:batchUpdate`;
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      valueInputOption: "USER_ENTERED",
      data: updates.map((u) => ({ range: u.range, majorDimension: "ROWS", values: [[u.value]] })),
    }),
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Sheets batch write error: ${err.slice(0, 300)}`);
  }
}
