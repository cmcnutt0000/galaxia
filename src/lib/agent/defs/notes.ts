/**
 * Meeting notes - the Notes tab.
 *
 * Notes differ from wiki pages in one way that shapes every tool here: they are
 * edited live over Yjs while people are in the meeting. Two humans and the agent
 * can hold the same note open at once, so writes go through the version-checked
 * store path rather than the unconditional one.
 */

import * as store from "@/lib/pm-store";
import { defineTools, type ToolDef } from "../registry";
import { resolveAssignees, resolveProjectId } from "./_resolve";

const PROJECT_IDS = "as listed by pm_list_projects";

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v !== "" ? v : undefined;

/** Resolve a list of project identifiers ("ops") to row ids. */
async function resolveProjectIds(identifiers?: string[]): Promise<string[]> {
  if (!identifiers || identifiers.length === 0) return [];
  return Promise.all(identifiers.map((i) => resolveProjectId(i)));
}

export const noteTools: ToolDef[] = defineTools([
  {
    name: "notes_list",
    description:
      "Browse the team's meeting notes: titles, dates, attendees, tags, projects, AI summaries, and each note's current version — but only the first 280 characters of the body. Start here whenever you need to find a note, since you rarely know its ID. Read the full body of the one you want with notes_get; there are hundreds of notes and their combined text is far too large to hold in context at once.",
    input_schema: { type: "object", properties: {}, required: [] },
    view: "notes",
    risk: "read",
    // listNoteSummaries, not listNotes: the sidebar query that truncates
    // `content`. listNotes returns every full body (~1.4MB) and is not worth
    // exposing to a model at all.
    handler: async () => store.listNoteSummaries(),
  },

  {
    name: "notes_get",
    description:
      "Read one meeting note in full by ID, including the complete Markdown body that notes_list truncates. Also the only way to get the note's `version`, which notes_update requires — so call this immediately before editing, not from memory.",
    input_schema: {
      type: "object",
      properties: {
        note_id: { type: "string", description: "ID of the note to read" },
      },
      required: ["note_id"],
    },
    view: "notes",
    risk: "read",
    handler: async (input) => {
      const noteId = str(input.note_id);
      if (!noteId) throw new Error("note_id is required");
      const note = await store.getNote(noteId);
      if (!note) throw new Error(`No note with ID ${noteId}.`);
      return note;
    },
  },

  {
    name: "notes_create",
    description:
      "Create a meeting note. Use this to capture minutes, agendas, call recaps, or a running log the team will look back at by date. Tag it with the projects it belongs to and the people who were there so it surfaces in their filters. For durable reference documentation that isn't tied to a meeting, write a wiki page instead.",
    input_schema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Note title" },
        content: { type: "string", description: "Note body in Markdown" },
        project_identifiers: {
          type: "array",
          items: { type: "string" },
          description: `Projects this note belongs to (${PROJECT_IDS})`,
        },
        attendees: {
          type: "array",
          items: { type: "string" },
          description: "Member names who attended",
        },
        tags: {
          type: "array",
          items: { type: "string" },
          description: "Freeform tags for organizing the note list",
        },
        note_date: {
          type: "string",
          description: "Date of the meeting, YYYY-MM-DD",
        },
        note_time: {
          type: "string",
          description: "Time of the meeting, HH:MM (24-hour)",
        },
        summary: {
          type: "string",
          description: "Short summary shown in the note list",
        },
        template_id: {
          type: "string",
          description:
            "ID of a note template this note follows, from notes_list_templates. Omit for a freeform note.",
        },
        pinned: {
          type: "boolean",
          description: "Pin the note to the top of the list",
        },
      },
      required: ["title"],
    },
    view: "notes",
    risk: "write",
    handler: async (input, ctx) =>
      store.createNote({
        title: String(input.title ?? ""),
        content: String(input.content ?? ""),
        templateId: str(input.template_id) ?? null,
        projectIds: await resolveProjectIds(
          input.project_identifiers as string[] | undefined,
        ),
        // Attendees are member ids, same shape as task assignees.
        attendees: await resolveAssignees(input.attendees as string[] | undefined),
        tags: (input.tags as string[] | undefined) ?? [],
        noteDate: str(input.note_date) ?? null,
        noteTime: str(input.note_time) ?? null,
        summary: String(input.summary ?? ""),
        pinned: input.pinned === true,
        // Stamped with the caller so the note list shows who actually asked
        // for it, not the agent.
        createdBy: ctx.userName,
      }),
  },

  {
    name: "notes_update",
    description:
      "Edit a meeting note by ID — rewrite the body, retitle it, add attendees or tags, pin it. Only the fields you pass change. Requires the note's current `version` from notes_get: notes are edited live by the team, so the write is rejected rather than applied if someone changed the note since you read it.",
    input_schema: {
      type: "object",
      properties: {
        note_id: { type: "string", description: "ID of the note to update" },
        version: {
          type: "number",
          description:
            "The `version` field from your most recent notes_get on this note. The edit only lands if the note hasn't changed since.",
        },
        title: { type: "string" },
        content: {
          type: "string",
          description: "New body in Markdown, replacing the whole note",
        },
        project_identifiers: {
          type: "array",
          items: { type: "string" },
          description: `Projects, replacing the current list (${PROJECT_IDS})`,
        },
        attendees: {
          type: "array",
          items: { type: "string" },
          description: "Member names, replacing the current attendees",
        },
        tags: {
          type: "array",
          items: { type: "string" },
          description: "Tags, replacing the current list",
        },
        note_date: { type: "string", description: "YYYY-MM-DD" },
        note_time: { type: "string", description: "HH:MM (24-hour)" },
        summary: { type: "string" },
        pinned: { type: "boolean" },
      },
      required: ["note_id", "version"],
    },
    view: "notes",
    risk: "write",
    handler: async (input) => {
      const noteId = str(input.note_id);
      if (!noteId) throw new Error("note_id is required");
      if (typeof input.version !== "number") {
        throw new Error(
          "version is required — call notes_get first and pass the `version` it returns.",
        );
      }

      // Built explicitly rather than forwarded: updateNoteChecked turns every
      // key it receives into a column, so a stray `note_id` would land in the
      // SQL verbatim (same trap as pm_update_task).
      const patch: Parameters<typeof store.updateNoteChecked>[1] = {};

      if (str(input.title) !== undefined) patch.title = String(input.title);
      if (input.content !== undefined) patch.content = String(input.content);
      if (input.project_identifiers !== undefined)
        patch.projectIds = await resolveProjectIds(
          input.project_identifiers as string[],
        );
      if (input.attendees !== undefined)
        patch.attendees = await resolveAssignees(input.attendees as string[]);
      if (input.tags !== undefined) patch.tags = input.tags as string[];
      if (str(input.note_date) !== undefined)
        patch.noteDate = String(input.note_date);
      if (str(input.note_time) !== undefined)
        patch.noteTime = String(input.note_time);
      if (input.summary !== undefined) patch.summary = String(input.summary);
      if (typeof input.pinned === "boolean") patch.pinned = input.pinned;

      if (Object.keys(patch).length === 0) {
        throw new Error(
          "No fields to update — pass at least one field besides note_id and version.",
        );
      }

      // Optimistic locking, not a blind UPDATE.
      //
      // Notes are collaboratively edited over Yjs: a teammate may be typing in
      // this note right now. An unconditional write would overwrite whatever
      // they had just added with the body the model read seconds earlier, and
      // nothing would surface the loss. updateNoteChecked only applies the
      // write while the stored version still matches, and reports the clash
      // instead of resolving it.
      const { note, conflict } = await store.updateNoteChecked(
        noteId,
        patch,
        input.version,
      );

      if (conflict) {
        // Fail loudly with the current version so the model can re-read and
        // re-apply its edit on top of the newer text. Errors are recoverable -
        // the agent loop hands this back and lets it retry.
        throw new Error(
          `Note ${noteId} changed while you were working on it (it is now version ${note?.version}, you passed ${input.version}). Someone else edited it, possibly right now. Call notes_get again, re-apply your change on top of the current body, and retry with the new version. Do not resend the body you already had.`,
        );
      }
      if (!note) throw new Error(`No note with ID ${noteId}.`);
      return note;
    },
  },

  {
    name: "notes_delete",
    description:
      "Move a meeting note to the trash by ID. This is a soft delete: the note leaves the list but stays recoverable from the Notes tab's trash, so a human can undo it. Prefer notes_update when the note is merely out of date.",
    input_schema: {
      type: "object",
      properties: {
        note_id: { type: "string", description: "ID of the note to trash" },
      },
      required: ["note_id"],
    },
    view: "notes",
    risk: "destructive",
    handler: async (input) => {
      const noteId = str(input.note_id);
      if (!noteId) throw new Error("note_id is required");
      return store.deleteNote(noteId);
    },
  },

  {
    name: "notes_list_templates",
    description:
      "List the note templates the team writes meetings against — each with its Markdown skeleton and default tags. Call this before notes_create when the note is a recurring meeting type, so the new note follows the same structure the team already uses instead of an invented one.",
    input_schema: { type: "object", properties: {}, required: [] },
    view: "notes",
    risk: "read",
    handler: async () => store.listNoteTemplates(),
  },
]);
