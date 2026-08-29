/**
 * Budget and receipts - the Finance tabs.
 *
 * Every write here lands in the Google Sheets the nonprofit's books actually run
 * on. There is no draft state and no undo: when a handler returns, an
 * auditor-visible cell has already changed. So each write tool is `destructive`
 * even though none of them delete anything, and each one refuses to guess a
 * value a human is supposed to supply.
 */

import {
  commitReceipt,
  getExpenseRows,
  reviewInternalControl,
  REVIEWERS,
  type Reviewer,
} from "@/lib/receipts";
import { getOrgProfile } from "@/lib/financials/classify";
import { defineTools, type ToolDef } from "../registry";

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v !== "" ? v : undefined;

/** Budget sheets are keyed by calendar year; every tool takes one. */
function requireYear(v: unknown): string {
  const year = String(v ?? "").trim();
  if (!/^\d{4}$/.test(year)) {
    throw new Error(
      "A four-digit budget year is required (e.g. \"2026\"). Ask which year rather than assuming.",
    );
  }
  return year;
}

/** 1-based sheet row. A wrong row silently edits someone else's expense line. */
function requireRow(v: unknown): number {
  const row = Number(v);
  if (!Number.isInteger(row) || row < 1) {
    throw new Error("row must be the 1-based sheet row number of the budget line.");
  }
  return row;
}

export const financeTools: ToolDef[] = defineTools([
  {
    name: "budget_list_expenses",
    description:
      "List every expense (debit) line from a year's budget spreadsheet - month tab, sheet row, date, amount, description, and whether a receipt is already attached. Read-only. Use it to answer questions about what was spent, to find the sheet/row of a transaction before acting on it, or to see which expenses are still missing receipts. This returns transaction lines only: bucket allocations (Direct/Indirect/General), transfer reconciliation, and bank balance history are computed inside the Budget tab's own route and are not reachable from here, so send the user to the Budget tab for those.",
    inputSchema: {
      type: "object",
      properties: {
        year: {
          type: "string",
          description: "Budget year, four digits (e.g. \"2026\"). Defaults to the current year.",
        },
        month: {
          type: "string",
          description:
            "Month tab name (e.g. \"January\") to narrow the results. Omit for the whole year.",
        },
        missing_receipts_only: {
          type: "boolean",
          description: "When true, return only lines whose receipt column is still empty.",
        },
      },
      required: [],
    },
    view: "budget",
    risk: "read",
    // Narrow on purpose. The bucket, transfer, and balance parsing lives in
    // app/api/budget/route.ts and is not exported; exporting it would mean
    // refactoring the route that the Budget tab depends on, so this tool wraps
    // the one budget reader that already is a library function.
    handler: async (input) => {
      const year = str(input.year) ?? String(new Date().getFullYear());
      const rows = await getExpenseRows(year);
      const month = str(input.month)?.toLowerCase();
      const filtered = rows.filter(
        (r) =>
          (!month || r.sheet.toLowerCase() === month) &&
          (input.missing_receipts_only !== true || !r.hasReceipt),
      );
      return { year, count: filtered.length, rows: filtered };
    },
  },

  {
    name: "receipts_approve",
    description:
      "Permanently attach a receipt the user uploaded to this conversation to one expense line in the budget spreadsheet. This uploads the file to permanent storage and writes a live hyperlink into the budget sheet's receipt column - it is the moment a receipt becomes part of the books, and there is no undo from here. Only use it when the user has explicitly confirmed which budget row the receipt belongs to; if you are inferring the row from an amount match, show your reasoning and ask first. Find the sheet and row with budget_list_expenses. If the row already has a receipt, this refuses rather than overwriting.",
    inputSchema: {
      type: "object",
      properties: {
        image_id: {
          type: "string",
          description:
            "Id of the uploaded receipt file, from the 'Uploaded Images' list in your context (e.g. 'img1'). May be omitted when exactly one file was attached.",
        },
        year: { type: "string", description: "Budget year, four digits (e.g. \"2026\")" },
        sheet: { type: "string", description: "Month tab name, e.g. \"January\"" },
        row: { type: "number", description: "1-based row number of the expense line in that tab" },
        label: {
          type: "string",
          description:
            "Link text shown in the sheet cell. Defaults to the vendor name, then to \"Receipt\".",
        },
        vendor: { type: "string", description: "Merchant name as printed on the receipt" },
        amount: { type: "number", description: "Receipt total, as a positive number" },
        receipt_date: { type: "string", description: "Date on the receipt, YYYY-MM-DD" },
      },
      required: ["year", "sheet", "row"],
    },
    view: "receipts",
    risk: "destructive",
    handler: async (input, ctx) => {
      const year = requireYear(input.year);
      const sheet = str(input.sheet);
      if (!sheet) throw new Error("sheet (the month tab name) is required");
      const row = requireRow(input.row);

      const images = ctx.images || [];
      if (images.length === 0) {
        throw new Error(
          "No uploaded file is available in this conversation. Ask the user to attach the receipt (paperclip), then try again.",
        );
      }
      const id = String(input.image_id || "");
      const img =
        images.find((im) => im.id === id) ||
        // Fall back to matching by filename, then to the only file present.
        images.find((im) => im.name === id) ||
        (images.length === 1 && !id ? images[0] : undefined);
      if (!img) {
        // List what's actually there - the model guesses ids otherwise.
        throw new Error(
          `No uploaded file matches "${id}". Available ids: ${images
            .map((im) => `${im.id} (${im.name})`)
            .join(", ")}`,
        );
      }

      const vendor = str(input.vendor) ?? "";
      const result = await commitReceipt({
        year,
        sheet,
        row,
        label: str(input.label) || vendor || "Receipt",
        buf: Buffer.from(img.data, "base64"),
        mediaType: img.mediaType,
        fileName: img.name,
        vendor,
        amount: Number(input.amount ?? 0),
        receiptDate: str(input.receipt_date) ?? null,
        createdBy: ctx.userEmail,
        // `force` is never passed. Overwriting a receipt that is already in the
        // books is a decision for a person; the tool's job is to stop and say so.
      });

      if ("needsForce" in result) {
        throw new Error(
          `${sheet} row ${row} already has a receipt attached. Nothing was changed. Do not retry - replacing a receipt already in the books needs a human to confirm the overwrite from the Receipts tab. Tell the user, and check whether you have the right row.`,
        );
      }

      return {
        ok: true,
        sheet: result.sheet,
        row: result.row,
        blobUrl: result.blobUrl,
        message: `Receipt linked to ${result.sheet} row ${result.row} in the ${year} budget sheet.`,
      };
    },
  },

  {
    name: "receipts_ic_review",
    description:
      "Record one reviewer's internal-controls sign-off (approve or reject) on a receipted expense line in the budget sheet. There are two positional reviewer slots - reviewer A and reviewer B, as configured - each owning its own columns; this stamps that slot's checkboxes and today's date into them. It is an audit signature standing in for a human, so the reviewer slot must be stated outright by the user in this conversation. Never infer the reviewer from who is logged in, who mentioned the expense, or who usually reviews; if you were not told whether this is reviewer A or reviewer B, ask. Rejections require a reason, which is appended to the row's Notes column.",
    inputSchema: {
      type: "object",
      properties: {
        year: { type: "string", description: "Budget year, four digits (e.g. \"2026\")" },
        sheet: { type: "string", description: "Month tab name, e.g. \"January\"" },
        row: { type: "number", description: "1-based row number of the expense line in that tab" },
        reviewer: {
          type: "string",
          enum: ["a", "b"],
          description:
            "Which reviewer slot is signing off - \"a\" (reviewer A) or \"b\" (reviewer B), as configured. Only ever the slot the user explicitly named - never a guess.",
        },
        action: { type: "string", enum: ["approve", "reject"] },
        reason: {
          type: "string",
          description: "Why the expense was rejected. Required when action is \"reject\".",
        },
      },
      required: ["year", "sheet", "row", "reviewer", "action"],
    },
    view: "receipts",
    risk: "destructive",
    handler: async (input) => {
      const year = requireYear(input.year);
      const sheet = str(input.sheet);
      if (!sheet) throw new Error("sheet (the month tab name) is required");
      const row = requireRow(input.row);

      const reviewer = str(input.reviewer)?.toLowerCase();
      if (!reviewer || !(reviewer in REVIEWERS)) {
        throw new Error(
          `reviewer must be one of: ${Object.keys(REVIEWERS).join(", ")}. Ask the user who is signing off - do not pick one.`,
        );
      }

      const action = str(input.action);
      if (action !== "approve" && action !== "reject") {
        throw new Error("action must be \"approve\" or \"reject\"");
      }

      // A rejection with no reason is a dead end for whoever picks the row up
      // later, so require it here even though the sheet writer tolerates blanks.
      const reason = str(input.reason);
      if (action === "reject" && !reason) {
        throw new Error("A reason is required when rejecting an expense.");
      }

      await reviewInternalControl({
        year,
        sheet,
        row,
        reviewer: reviewer as Reviewer,
        action,
        reason,
      });

      const org = await getOrgProfile();
      const reviewerName = reviewer === "a" ? org.reviewerA : org.reviewerB;
      return {
        ok: true,
        message: `${reviewerName} ${action === "approve" ? "approved" : "rejected"} ${sheet} row ${row} in the ${year} budget sheet.`,
      };
    },
  },
]);
