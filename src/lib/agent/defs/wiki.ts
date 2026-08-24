/**
 * Wiki pages - the Wiki tab.
 *
 * These call `pm-store` directly. The old path went through `lib/tools/pm-api.ts`,
 * which added an HTTP hop and two bugs on the way (see the handlers below).
 */

import * as store from "@/lib/pm-store";
import { defineTools, type ToolDef } from "../registry";
import { resolveOptionalProjectId } from "./_resolve";

const PROJECT_IDS = "as listed by pm_list_projects";

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v !== "" ? v : undefined;

export const wikiTools: ToolDef[] = defineTools([
  {
    name: "pm_list_wiki_pages",
    description:
      "List wiki pages - the team's internal documentation. Call this before writing a new page to check whether one already covers the topic, and to get the page ID that pm_update_wiki_page needs. Filter by project, or omit the identifier for every page including workspace-level ones.",
    input_schema: {
      type: "object",
      properties: {
        project_identifier: {
          type: "string",
          description: `Project identifier (${PROJECT_IDS}). Omit to list all pages.`,
        },
      },
      required: [],
    },
    view: "wiki",
    risk: "read",
    handler: async (input) =>
      // The identifier is resolved to an id first. `listWikiPages` filters on
      // `project_id`, so the old path - which forwarded the raw identifier -
      // compared "CC" against a row id and returned an empty list every time.
      store.listWikiPages(
        await resolveOptionalProjectId(str(input.project_identifier)),
      ),
  },

  {
    name: "pm_create_wiki_page",
    description:
      "Write a new wiki page. Use this for documentation meant to outlive a conversation - process notes, decisions, onboarding material, reference the team will look up later. Attach it to a project when it's project-specific; leave the identifier off for workspace-wide docs.",
    input_schema: {
      type: "object",
      properties: {
        project_identifier: {
          type: "string",
          description: `Project to attach the page to (${PROJECT_IDS}). Omit for a workspace-level page.`,
        },
        title: { type: "string", description: "Page title" },
        content: { type: "string", description: "Page body in Markdown" },
      },
      required: ["title", "content"],
    },
    view: "wiki",
    risk: "write",
    handler: async (input, ctx) =>
      store.createWikiPage({
        projectId:
          (await resolveOptionalProjectId(str(input.project_identifier))) ??
          null,
        title: String(input.title ?? ""),
        content: String(input.content ?? ""),
        parentId: null,
        sortOrder: 0,
        // Stamped with the caller, not the agent. The old path hardcoded
        // "claude", so every page the agent touched showed the same author and
        // the wiki lost the record of who actually asked for the change.
        createdBy: ctx.userName,
        updatedBy: ctx.userName,
        deletedAt: null,
      }),
  },

  {
    name: "pm_update_wiki_page",
    description:
      "Edit an existing wiki page by ID. Only the fields you pass are changed, so send just the content to rewrite a page while keeping its title. Get the ID from pm_list_wiki_pages first.",
    input_schema: {
      type: "object",
      properties: {
        page_id: { type: "string", description: "ID of the page to update" },
        title: { type: "string", description: "New title" },
        content: { type: "string", description: "New body in Markdown" },
      },
      required: ["page_id"],
    },
    view: "wiki",
    risk: "write",
    handler: async (input, ctx) => {
      const pageId = str(input.page_id);
      if (!pageId) throw new Error("page_id is required");

      // Built explicitly: `updateWikiPage` turns every key it receives into a
      // column, so forwarding the raw tool input would put `page_id` in the SQL.
      const patch: Parameters<typeof store.updateWikiPage>[1] = {
        updatedBy: ctx.userName,
      };
      if (str(input.title) !== undefined) patch.title = String(input.title);
      if (input.content !== undefined) patch.content = String(input.content);

      if (Object.keys(patch).length === 1) {
        throw new Error(
          "No fields to update - pass a title, content, or both alongside page_id.",
        );
      }
      return store.updateWikiPage(pageId, patch);
    },
  },

  {
    name: "pm_delete_wiki_page",
    description:
      "Move a wiki page to the trash by ID. The page leaves every listing but is recoverable from the Wiki tab's trash, so this is reversible by a human - still, confirm the page is genuinely obsolete rather than merely out of date, since an edit via pm_update_wiki_page is usually the better fix.",
    input_schema: {
      type: "object",
      properties: {
        page_id: { type: "string", description: "ID of the page to trash" },
      },
      required: ["page_id"],
    },
    view: "wiki",
    risk: "destructive",
    handler: async (input) => {
      const pageId = str(input.page_id);
      if (!pageId) throw new Error("page_id is required");
      return store.deleteWikiPage(pageId);
    },
  },
]);
