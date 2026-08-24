/**
 * Whiteboards - the Whiteboard tab (Excalidraw canvases).
 *
 * Deliberately a thin surface: list, create, delete. The agent manages boards,
 * it does not draw on them.
 *
 * `getWhiteboard` and `updateWhiteboard` stay unexposed on purpose. A board's
 * `scene` is a JSON Excalidraw document whose live state converges over Yjs
 * between whoever has the board open. A model generating or overwriting that
 * blob would produce elements the editor can't reconcile and would clobber the
 * in-flight CRDT state of everyone drawing - corrupting the board rather than
 * editing it. Creating a named empty board for a human to fill in is the useful
 * thing to automate here.
 */

import * as store from "@/lib/pm-store";
import { defineTools, type ToolDef } from "../registry";

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v !== "" ? v : undefined;

export const whiteboardTools: ToolDef[] = defineTools([
  {
    name: "whiteboard_list",
    description:
      "List the team's whiteboards — Excalidraw canvases used for diagramming and planning — with names, who made each one, and when it was last touched. Call this to find whether a board already exists for a topic before making another, and to get the board ID whiteboard_delete needs. Returns metadata only; the drawing itself is only viewable in the Whiteboard tab.",
    input_schema: { type: "object", properties: {}, required: [] },
    view: "whiteboard",
    risk: "read",
    handler: async () => store.listWhiteboards(),
  },

  {
    name: "whiteboard_create",
    description:
      "Create a new, empty whiteboard with a given name, ready for someone to draw on in the Whiteboard tab. Use this when a person asks for a canvas to sketch on — a diagram, a planning space, a retro board. It cannot put any content on the board; the drawing is done by hand in the editor.",
    input_schema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Board name shown in the whiteboard list",
        },
      },
      required: ["name"],
    },
    view: "whiteboard",
    risk: "write",
    handler: async (input, ctx) => {
      const name = str(input.name);
      if (!name) throw new Error("name is required");
      // Stamped with the caller, so the board list credits the person who
      // asked rather than the agent.
      return store.createWhiteboard({ name, createdBy: ctx.userName });
    },
  },

  {
    name: "whiteboard_delete",
    description:
      "Permanently delete a whiteboard by ID, along with everything drawn on it. Whiteboards have no trash and the scene cannot be reconstructed — there is no undo. Only do this when someone has clearly identified the board as disposable; renaming it in the Whiteboard tab is the safer move for a board that's merely stale.",
    input_schema: {
      type: "object",
      properties: {
        whiteboard_id: {
          type: "string",
          description: "ID of the board to delete, from whiteboard_list",
        },
      },
      required: ["whiteboard_id"],
    },
    view: "whiteboard",
    risk: "destructive",
    handler: async (input) => {
      const boardId = str(input.whiteboard_id);
      if (!boardId) throw new Error("whiteboard_id is required");
      return store.deleteWhiteboard(boardId);
    },
  },
]);
