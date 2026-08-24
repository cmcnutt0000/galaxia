/**
 * Google Calendar - the caller's primary calendar.
 *
 * `view` is null throughout: calendar has no Galaxia tab of its own, so there is no
 * tab permission to check. The gate is the Google OAuth token on the context -
 * a user who signed in without it simply can't run these.
 */

import * as calendar from "@/lib/tools/calendar";
import { defineTools, type ToolContext, type ToolDef } from "../registry";

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v !== "" ? v : undefined;

const num = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

/**
 * The OAuth token every handler here needs, or the same error each one used to
 * throw by hand. The token is per-session and can expire mid-conversation, so
 * this is a real runtime path, not just a type narrowing.
 */
function requireToken(ctx: ToolContext): string {
  if (!ctx.accessToken) {
    throw new Error("Calendar requires sign-in with Google. Please re-login.");
  }
  return ctx.accessToken;
}

/** Event ID, or a clear error rather than a request against `/events/undefined`. */
const eventId = (v: unknown): string => {
  const id = str(v);
  if (!id) throw new Error("eventId is required");
  return id;
};

export const calendarTools: ToolDef[] = defineTools([
  {
    name: "calendar_list_events",
    description:
      "List the user's upcoming Google Calendar events over the next N days (default 14). Use this for questions about what's coming up or whether a day is free. To find a specific event by name, use calendar_search_events instead.",
    input_schema: {
      type: "object",
      properties: {
        days: {
          type: "number",
          description: "Number of days to look ahead (default 14)",
        },
      },
      required: [],
    },
    view: null,
    risk: "read",
    handler: async (input, ctx) =>
      calendar.listUpcomingEvents(requireToken(ctx), num(input.days) ?? 14),
  },

  {
    name: "calendar_search_events",
    description:
      "Search the user's Google Calendar by text. Use this when you need an event's ID before updating or deleting it, or to check whether a meeting is already on the calendar before creating a duplicate.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search text" },
        days: {
          type: "number",
          description: "Days to look ahead (default 30)",
        },
      },
      required: ["query"],
    },
    view: null,
    risk: "read",
    handler: async (input, ctx) =>
      calendar.searchEvents(
        requireToken(ctx),
        String(input.query ?? ""),
        num(input.days) ?? 30,
      ),
  },

  {
    name: "calendar_create_event",
    description:
      "Create an event on the user's Google Calendar. Times must be full ISO 8601 with an offset, so resolve anything relative (\"next Tuesday at 2\") to a concrete timestamp first. Listing any attendees emails them an invite, so only add people the user named.",
    input_schema: {
      type: "object",
      properties: {
        summary: { type: "string", description: "Event title" },
        description: { type: "string", description: "Event description" },
        location: { type: "string", description: "Event location" },
        startDateTime: {
          type: "string",
          description:
            "Start time in ISO 8601 format (e.g. 2026-03-01T10:00:00-05:00)",
        },
        endDateTime: {
          type: "string",
          description: "End time in ISO 8601 format",
        },
        timeZone: {
          type: "string",
          description: "Time zone (default America/New_York)",
        },
        attendees: {
          type: "array",
          items: { type: "string" },
          description: "Email addresses of attendees",
        },
      },
      required: ["summary", "startDateTime", "endDateTime"],
    },
    view: null,
    risk: "write",
    handler: async (input, ctx) =>
      calendar.createEvent(requireToken(ctx), {
        summary: String(input.summary ?? ""),
        description: str(input.description),
        location: str(input.location),
        startDateTime: String(input.startDateTime ?? ""),
        endDateTime: String(input.endDateTime ?? ""),
        timeZone: str(input.timeZone),
        attendees: input.attendees as string[] | undefined,
      }),
  },

  {
    name: "calendar_update_event",
    description:
      "Change an existing calendar event - retitle it, move it, or edit its details. Only the fields you pass are touched. Needs the event's ID, which comes from calendar_search_events or calendar_list_events; use this rather than deleting and recreating, so attendees keep their existing invite.",
    input_schema: {
      type: "object",
      properties: {
        eventId: { type: "string", description: "Calendar event ID" },
        summary: { type: "string", description: "New title" },
        description: { type: "string", description: "New description" },
        location: { type: "string", description: "New location" },
        startDateTime: {
          type: "string",
          description: "New start time (ISO 8601)",
        },
        endDateTime: { type: "string", description: "New end time (ISO 8601)" },
      },
      required: ["eventId"],
    },
    view: null,
    risk: "write",
    handler: async (input, ctx) =>
      calendar.updateEvent(requireToken(ctx), {
        eventId: eventId(input.eventId),
        summary: str(input.summary),
        description: str(input.description),
        location: str(input.location),
        startDateTime: str(input.startDateTime),
        endDateTime: str(input.endDateTime),
      }),
  },

  {
    name: "calendar_delete_event",
    description:
      "Delete a calendar event by ID. The event is gone for everyone on it and attendees are notified of the cancellation; there is no undo. To move or rename a meeting, use calendar_update_event instead.",
    input_schema: {
      type: "object",
      properties: {
        eventId: { type: "string", description: "Calendar event ID to delete" },
      },
      required: ["eventId"],
    },
    view: null,
    risk: "destructive",
    handler: async (input, ctx) => {
      const id = eventId(input.eventId);
      // deleteEvent resolves to void - return the id so the model gets a
      // confirmable result rather than an empty tool response.
      await calendar.deleteEvent(requireToken(ctx), id);
      return { deleted: true, eventId: id };
    },
  },
]);
