/**
 * Bulk Gmail receipt scan for a month - streams progress as SSE.
 *
 * POST /api/receipts/gmail-scan  { year, month }
 *
 * For each expense row in that month whose column G is empty, search the user's
 * Gmail for the exact amount within a date window and ask Claude which email is
 * the receipt. Returns a *descriptor* per match - nothing is uploaded or stored
 * until the user approves (see /api/receipts/approve).
 *
 * Streams events (`data: {json}\n\n`):
 *   start    { total }
 *   progress { index, total, label }
 *   found    { candidate }
 *   missing  { row }
 *   done     { scanned, foundCount, missingCount }
 *   error    { error, needsReconsent? }
 */

import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { requireView } from "@/lib/require-view";
import {
  getMissingExpenseRows,
  verifyReceiptEmail,
  extractGustoLines,
  matchGustoLinesToRows,
  gustoBodyToText,
  type ExpenseRow,
  type EmailCandidate,
} from "@/lib/receipts";
import { searchMessages, getMessage, extractBody, GmailScopeError } from "@/lib/gmail";

export const maxDuration = 300;

function ymd(d: Date): string {
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}`;
}

export async function POST(req: NextRequest) {
  const gate = await requireView("receipts"); // read-only scan; the write is on approve
  if (gate instanceof NextResponse) return gate;
  const session = gate.session;
  const token = session.accessToken;
  if (!token) {
    return Response.json(
      { error: "No Google access token — sign out and back in.", needsReconsent: true },
      { status: 403 }
    );
  }

  const body = await req.json().catch(() => ({}));
  const year = String(body.year || "");
  const month = String(body.month || "");
  if (!/^\d{4}$/.test(year) || !month) {
    return Response.json({ error: "year and month are required" }, { status: 400 });
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (e: Record<string, unknown>) =>
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`));

      try {
        let rows: ExpenseRow[];
        try {
          rows = await getMissingExpenseRows(year, month);
        } catch (e) {
          send({ type: "error", error: e instanceof Error ? e.message : "Failed to read budget sheet" });
          controller.close();
          return;
        }

        send({ type: "start", total: rows.length });
        let foundCount = 0;
        let missingCount = 0;

        // --- Gusto payroll roll-up pass ------------------------------------
        // One Gusto email lists every contractor payment for the run (no
        // per-payment email, no single total), so the exact-amount search below
        // misses them. Read the month's Gusto email(s), extract each line, and
        // match it to its row by amount + contractor name. Matched rows are then
        // skipped by the amount loop. Non-fatal: any failure falls through.
        const gustoMatched = new Set<string>();
        try {
          const dates = rows.map((r) => r.date).filter(Boolean).sort();
          if (dates.length) {
            const gStart = new Date(dates[0] + "T00:00:00"); gStart.setDate(gStart.getDate() - 7);
            const gEnd = new Date(dates[dates.length - 1] + "T00:00:00"); gEnd.setDate(gEnd.getDate() + 7);
            send({ type: "progress", index: 0, total: rows.length, label: "Scanning Gusto payroll…" });
            const gustoEmails = await searchMessages(
              token,
              `from:gusto.com after:${ymd(gStart)} before:${ymd(gEnd)}`,
              10
            );
            // Gmail returns newest first; with two payroll runs in a month,
            // processing chronologically keeps each run claiming its own
            // rows (the matcher also prefers rows nearest the email's date).
            const dated = gustoEmails
              .map((em) => {
                const ms = Date.parse(em.date);
                return { em, iso: Number.isNaN(ms) ? "" : new Date(ms).toISOString().slice(0, 10) };
              })
              .sort((a, b) => a.iso.localeCompare(b.iso));
            for (const { em, iso } of dated) {
              const body = extractBody(await getMessage(token, em.id));
              if (!body) continue;
              const lines = await extractGustoLines(gustoBodyToText(body));
              if (!lines.length) continue;
              const openRows = rows.filter((r) => !gustoMatched.has(`${r.sheet}:${r.row}`));
              // One Gusto email is one payroll run: every matched line shares
              // the email as its receipt, so the whole run is ONE candidate
              // carrying a `group` - approving it links every row at once.
              const matches = matchGustoLinesToRows(lines, openRows, iso || undefined);
              if (!matches.length) continue;
              const group = matches.map(({ line, row }) => {
                gustoMatched.add(`${row.sheet}:${row.row}`);
                return {
                  sheet: row.sheet,
                  row: row.row,
                  date: row.date,
                  amount: Math.abs(row.amount),
                  name: line.name,
                };
              });
              const totalAmount = group.reduce((s, g) => s + g.amount, 0);
              foundCount += group.length;
              send({
                type: "found",
                candidate: {
                  id: randomUUID(),
                  source: "gmail",
                  messageId: em.id,
                  mode: "body",
                  attachmentId: null,
                  fileName: `gusto-payroll-${group[0].date}.pdf`,
                  vendor: `Gusto payroll — ${group.length} line${group.length === 1 ? "" : "s"}`,
                  amount: totalAmount,
                  receiptDate: group[0].date,
                  bestMatch: {
                    sheet: group[0].sheet,
                    row: group[0].row,
                    confidence: "high",
                    reason: `${group.length} payroll line${group.length === 1 ? "" : "s"} from one Gusto email`,
                  },
                  group,
                  alternates: [],
                  alreadyApproved: false,
                  vendorMatch: true,
                  notes: `Gusto payroll · ${em.subject}`,
                },
              });
            }
          }
        } catch (e) {
          if (e instanceof GmailScopeError) {
            send({ type: "error", error: e.message, needsReconsent: true });
            controller.close();
            return;
          }
          // Non-fatal - continue with the normal per-row amount search.
          send({
            type: "progress",
            index: 0,
            total: rows.length,
            label: `Gusto scan skipped: ${e instanceof Error ? e.message : "error"}`,
          });
        }

        for (let i = 0; i < rows.length; i++) {
          const r = rows[i];
          // Skip rows already resolved by the Gusto pass above.
          if (gustoMatched.has(`${r.sheet}:${r.row}`)) continue;
          const label = `${r.description} · $${Math.abs(r.amount).toFixed(2)}`;
          send({ type: "progress", index: i + 1, total: rows.length, label });

          const missingRow = { sheet: r.sheet, row: r.row, date: r.date, amount: r.amount, description: r.description };

          try {
            const amount = Math.abs(r.amount).toFixed(2);
            const post = new Date(r.date + "T00:00:00");
            const start = new Date(post); start.setDate(start.getDate() - 45);
            const end = new Date(post); end.setDate(end.getDate() + 7);
            const query = `"${amount}" after:${ymd(start)} before:${ymd(end)}`;

            const summaries = await searchMessages(token, query, 8);
            if (!summaries.length) {
              missingCount++; send({ type: "missing", row: missingRow }); continue;
            }

            const candidates: EmailCandidate[] = summaries.map((s) => ({
              id: s.id,
              subject: s.subject,
              from: s.from,
              date: s.date,
              snippet: s.snippet,
              attachmentNames: s.attachments.map((a) => a.filename),
            }));

            const verdict = await verifyReceiptEmail(
              { vendor: r.description, amount: r.amount, date: r.date },
              candidates
            );
            const chosen = verdict.messageId ? summaries.find((s) => s.id === verdict.messageId) : null;
            if (!chosen) {
              missingCount++; send({ type: "missing", row: missingRow }); continue;
            }

            // Decide the source (attachment vs body) but DO NOT fetch/store it yet.
            // Prefer a PDF attachment whenever the matched email carries one - an
            // attached PDF invoice/receipt is always a better artifact than a
            // rendered email body. Otherwise fall back to Claude's pick (e.g. an
            // image receipt it flagged), and finally to the email body.
            const pdfAtt = chosen.attachments.find(
              (a) => a.mimeType === "application/pdf" || /\.pdf$/i.test(a.filename)
            );
            const att =
              pdfAtt ||
              (verdict.useAttachment && chosen.attachments.length
                ? chosen.attachments.find((a) => a.filename === verdict.attachmentName) || chosen.attachments[0]
                : null);

            const safeVendor = (r.description || "receipt").replace(/[^a-z0-9]+/gi, "-").slice(0, 40);
            foundCount++;
            send({
              type: "found",
              candidate: {
                id: randomUUID(),
                source: "gmail",
                messageId: chosen.id,
                mode: att ? "attachment" : "body",
                attachmentId: att?.attachmentId || null,
                fileName: att ? att.filename : `${safeVendor}-${r.date}.pdf`,
                vendor: r.description,
                amount: Math.abs(r.amount),
                receiptDate: r.date,
                bestMatch: { sheet: r.sheet, row: r.row, confidence: verdict.confidence, reason: verdict.reason },
                alternates: [],
                alreadyApproved: false,
                vendorMatch: verdict.vendorMatch,
                notes:
                  (verdict.emailVendor ? `${verdict.emailVendor} · ` : "") +
                  (att ? `attachment · ${chosen.subject}` : `email body · ${chosen.subject}`),
              },
            });
          } catch (e) {
            if (e instanceof GmailScopeError) {
              send({ type: "error", error: e.message, needsReconsent: true });
              controller.close();
              return;
            }
            missingCount++;
            send({ type: "missing", row: { ...missingRow, error: e instanceof Error ? e.message : "failed" } });
          }
        }

        send({ type: "done", scanned: rows.length, foundCount, missingCount });
      } catch (e) {
        send({ type: "error", error: e instanceof Error ? e.message : "Gmail scan failed" });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
