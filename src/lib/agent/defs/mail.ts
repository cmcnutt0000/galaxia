/**
 * Gmail search - read-only.
 *
 * `view: null` for the same reason as calendar: there's no Mail tab in Galaxia,
 * so these are gated by the Google OAuth token rather than by a tab permission.
 *
 * Reading only. There is no send tool and no draft tool here on purpose: mail
 * leaving the org is the one thing an agent should never do unattended, and the
 * CRM tab already has a human-reviewed draft flow for that.
 */

import { extractBody, getMessage, searchMessages } from "@/lib/gmail";
import { defineTools, type ToolContext, type ToolDef } from "../registry";

/** Calendar and mail share this - both are Google-token-gated, not tab-gated. */
function requireToken(ctx: ToolContext): string {
  if (!ctx.accessToken) {
    throw new Error("Gmail requires sign-in with Google. Please re-login.");
  }
  return ctx.accessToken;
}

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v !== "" ? v : undefined;

export const mailTools: ToolDef[] = defineTools([
  {
    name: "mail_search",
    description:
      "Search the signed-in user's Gmail and return matching messages as subject/from/date/snippet. Use this when a question turns on something that was agreed over email - what a funder replied, when a partner last wrote, whether a thread exists - rather than guessing or asking the user to look it up. Returns headers and a snippet only; call mail_read_message for the body.",
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            "Gmail search syntax, the same as the Gmail search box: from:, to:, subject:, has:attachment, newer_than:30d, or bare keywords. Example: 'from:hearst newer_than:90d'.",
        },
        max_results: {
          type: "number",
          description: "How many messages to return (default 10, keep it small).",
        },
      },
      required: ["query"],
    },
    view: null,
    risk: "read",
    handler: async (input, ctx) => {
      const query = str(input.query);
      if (!query) throw new Error("query is required");
      const max =
        typeof input.max_results === "number"
          ? Math.min(Math.max(1, input.max_results), 25)
          : 10;
      return searchMessages(requireToken(ctx), query, max);
    },
  },

  {
    name: "mail_read_message",
    description:
      "Read the full body of one Gmail message by its ID, which comes from mail_search. Use it when the snippet isn't enough to answer - you need the actual terms, numbers, or commitments in the message.",
    input_schema: {
      type: "object",
      properties: {
        message_id: {
          type: "string",
          description: "Message ID from a mail_search result.",
        },
      },
      required: ["message_id"],
    },
    view: null,
    risk: "read",
    handler: async (input, ctx) => {
      const id = str(input.message_id);
      if (!id) throw new Error("message_id is required");
      const payload = await getMessage(requireToken(ctx), id);
      const body = extractBody(payload);
      if (!body) {
        return { id, body: "", note: "No readable text body on this message." };
      }
      // Long threads can be enormous; the model needs the substance, not every
      // quoted reply, and an unbounded body would crowd out the rest of the turn.
      const MAX = 20_000;
      return {
        id,
        mimeType: body.mimeType,
        truncated: body.content.length > MAX,
        body: body.content.slice(0, MAX),
      };
    },
  },
]);
