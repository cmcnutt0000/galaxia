/**
 * Gmail API client - uses the user's OAuth access token (gmail.readonly scope).
 * Direct REST calls to the Gmail v1 API, mirroring the calendar client.
 */

const BASE = "https://gmail.googleapis.com/gmail/v1/users/me";

export class GmailScopeError extends Error {
  constructor(message = "Gmail access not granted") {
    super(message);
    this.name = "GmailScopeError";
  }
}

async function gFetch<T>(token: string, path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401 || res.status === 403) {
    const body = await res.text();
    // Genuine missing/insufficient scope → user must re-consent.
    if (/insufficient authentication scopes|ACCESS_TOKEN_SCOPE_INSUFFICIENT|invalid_token/i.test(body)) {
      throw new GmailScopeError(
        "Gmail access not granted — sign out and back in to re-consent."
      );
    }
    // API disabled in the Cloud project → surface the actionable message.
    if (/has not been used in project|accessNotConfigured|SERVICE_DISABLED/i.test(body)) {
      const m = body.match(/"message":\s*"([^"]+)"/);
      throw new Error(`Gmail API not enabled: ${m ? m[1] : body.slice(0, 200)}`);
    }
    throw new Error(`Gmail API ${res.status}: ${body.slice(0, 200)}`);
  }
  if (!res.ok) {
    throw new Error(`Gmail API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  return res.json() as Promise<T>;
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface GmailHeader { name: string; value: string }
interface GmailPart {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: GmailHeader[];
  body?: { size?: number; data?: string; attachmentId?: string };
  parts?: GmailPart[];
}
interface GmailMessage {
  id: string;
  threadId: string;
  snippet?: string;
  payload?: GmailPart;
}

export interface EmailAttachment {
  filename: string;
  mimeType: string;
  attachmentId: string;
  size: number;
}

export interface EmailSummary {
  id: string;
  subject: string;
  from: string;
  date: string;
  snippet: string;
  attachments: EmailAttachment[];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function decodeB64Url(data: string): Buffer {
  return Buffer.from(data.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

function header(payload: GmailPart | undefined, name: string): string {
  const h = payload?.headers?.find((x) => x.name.toLowerCase() === name.toLowerCase());
  return h?.value || "";
}

function walk(part: GmailPart | undefined, out: GmailPart[] = []): GmailPart[] {
  if (!part) return out;
  out.push(part);
  for (const p of part.parts || []) walk(p, out);
  return out;
}

export function extractAttachments(payload: GmailPart | undefined): EmailAttachment[] {
  return collectAttachments(payload);
}

function collectAttachments(payload: GmailPart | undefined): EmailAttachment[] {
  return walk(payload)
    .filter((p) => p.filename && p.body?.attachmentId)
    .map((p) => ({
      filename: p.filename!,
      mimeType: p.mimeType || "application/octet-stream",
      attachmentId: p.body!.attachmentId!,
      size: p.body?.size || 0,
    }));
}

/** Pick the best readable body: prefer text/html, fall back to text/plain. */
export function extractBody(payload: GmailPart | undefined): { mimeType: string; content: string } | null {
  const parts = walk(payload);
  const html = parts.find((p) => p.mimeType === "text/html" && p.body?.data);
  if (html) return { mimeType: "text/html", content: decodeB64Url(html.body!.data!).toString("utf8") };
  const text = parts.find((p) => p.mimeType === "text/plain" && p.body?.data);
  if (text) return { mimeType: "text/plain", content: decodeB64Url(text.body!.data!).toString("utf8") };
  // Single-part message
  if (payload?.body?.data) {
    return { mimeType: payload.mimeType || "text/plain", content: decodeB64Url(payload.body.data).toString("utf8") };
  }
  return null;
}

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

/** Search messages, returning lightweight summaries (headers + attachments). */
export async function searchMessages(
  token: string,
  query: string,
  maxResults = 10
): Promise<EmailSummary[]> {
  const list = await gFetch<{ messages?: { id: string }[] }>(
    token,
    `/messages?q=${encodeURIComponent(query)}&maxResults=${maxResults}`
  );
  const ids = (list.messages || []).map((m) => m.id);
  // metadata format = headers + MIME structure (incl. attachment ids), no body
  // payloads - far lighter than `full`. Fetched in parallel.
  const headers = "metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date";
  const summaries = await Promise.all(
    ids.map(async (id): Promise<EmailSummary> => {
      const msg = await gFetch<GmailMessage>(token, `/messages/${id}?format=metadata&${headers}`);
      return {
        id,
        subject: header(msg.payload, "Subject"),
        from: header(msg.payload, "From"),
        date: header(msg.payload, "Date"),
        snippet: msg.snippet || "",
        attachments: collectAttachments(msg.payload),
      };
    })
  );
  return summaries;
}

export interface SentContact {
  email: string;
  /** Best display name seen across messages (may be empty) */
  name: string;
  /** How many sent messages went to this address (relationship signal) */
  count: number;
  /** Most recent message date as YYYY-MM-DD (may be empty if unparseable) */
  lastDate: string;
}

/** Split a To/Cc header into individual "Name <email>" entries (quote-aware). */
function parseAddressList(value: string): { name: string; email: string }[] {
  if (!value) return [];
  const parts: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (const ch of value) {
    if (ch === '"') inQuotes = !inQuotes;
    if (ch === "," && !inQuotes) {
      parts.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur);

  const out: { name: string; email: string }[] = [];
  for (const part of parts) {
    const s = part.trim();
    if (!s) continue;
    const m = s.match(/^(.*?)<([^>]+)>$/);
    if (m) {
      out.push({
        name: m[1].trim().replace(/^["']|["']$/g, ""),
        email: m[2].trim().toLowerCase(),
      });
    } else if (/@/.test(s)) {
      out.push({ name: "", email: s.replace(/[<>]/g, "").trim().toLowerCase() });
    }
  }
  return out;
}

/**
 * Aggregate every recipient (To + Cc) across messages matching `query`
 * (default: sent mail in the last 12 months), returning one entry per address
 * with a message count and the most recent date. Header-only fetches keep it
 * light; bounded by `maxMessages`.
 */
export async function listSentContacts(
  token: string,
  opts: {
    query?: string;
    maxMessages?: number;
    onProgress?: (scanned: number, total: number) => void;
  } = {}
): Promise<{ contacts: SentContact[]; scanned: number }> {
  const query = opts.query || "in:sent newer_than:12m";
  const maxMessages = opts.maxMessages ?? 600;

  // 1. Collect message ids (paginated up to the cap)
  const ids: string[] = [];
  let pageToken: string | undefined;
  while (ids.length < maxMessages) {
    const pageSize = Math.min(500, maxMessages - ids.length);
    const list = await gFetch<{ messages?: { id: string }[]; nextPageToken?: string }>(
      token,
      `/messages?q=${encodeURIComponent(query)}&maxResults=${pageSize}${pageToken ? `&pageToken=${pageToken}` : ""}`
    );
    for (const m of list.messages || []) ids.push(m.id);
    pageToken = list.nextPageToken;
    if (!pageToken) break;
  }

  // 2. Fetch To/Cc/Date headers in parallel batches, aggregating by address
  const agg = new Map<string, SentContact>();
  const headerParams = "metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Date";
  const BATCH = 25;
  let scanned = 0;
  for (let i = 0; i < ids.length; i += BATCH) {
    const batch = ids.slice(i, i + BATCH);
    const msgs = await Promise.all(
      batch.map((id) =>
        gFetch<GmailMessage>(token, `/messages/${id}?format=metadata&${headerParams}`).catch(() => null)
      )
    );
    for (const msg of msgs) {
      if (!msg) continue;
      const dateStr = header(msg.payload, "Date");
      const d = dateStr ? new Date(dateStr) : null;
      const iso = d && !isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : "";
      const recipients = [
        ...parseAddressList(header(msg.payload, "To")),
        ...parseAddressList(header(msg.payload, "Cc")),
      ];
      for (const { name, email } of recipients) {
        if (!email) continue;
        const existing = agg.get(email);
        if (existing) {
          existing.count++;
          if (name && !existing.name) existing.name = name;
          if (iso > existing.lastDate) existing.lastDate = iso;
        } else {
          agg.set(email, { email, name, count: 1, lastDate: iso });
        }
      }
    }
    scanned += batch.length;
    opts.onProgress?.(scanned, ids.length);
  }

  return { contacts: Array.from(agg.values()), scanned };
}

/** Fetch a full message payload (for body extraction). */
export async function getMessage(token: string, id: string): Promise<GmailPart | undefined> {
  const msg = await gFetch<GmailMessage>(token, `/messages/${id}?format=full`);
  return msg.payload;
}

/** Download an attachment's bytes. */
export async function getAttachment(
  token: string,
  messageId: string,
  attachmentId: string
): Promise<Buffer> {
  const att = await gFetch<{ data: string }>(
    token,
    `/messages/${messageId}/attachments/${attachmentId}`
  );
  return decodeB64Url(att.data);
}
