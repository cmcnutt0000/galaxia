/**
 * Newsletters - the Newsletter tab.
 *
 * Two distinct things live here. A *newsletter* is a draft being assembled out
 * of ordered sections; the *idea queue* is a running list of items worth
 * covering, which a human later turns into sections. Adding to the queue is the
 * cheap, low-commitment move - prefer it when nothing is being drafted yet.
 */

import * as store from "@/lib/pm-store";
import type { NewsletterSectionType } from "@/types/pm";
import { defineTools, type ToolDef } from "../registry";

const SECTION_TYPES = ["header", "story", "link", "image", "divider"];

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v !== "" ? v : undefined;

export const newsletterTools: ToolDef[] = defineTools([
  {
    name: "newsletter_list",
    description:
      "List every newsletter with its subject, status (draft, review, sent), and section count. Call this first when you need a newsletter ID, or to find which draft is currently in progress.",
    input_schema: { type: "object", properties: {}, required: [] },
    view: "newsletter",
    risk: "read",
    handler: async () => {
      const newsletters = await store.listNewsletters();
      // Sections are dropped here - a list of twenty full drafts would bury the
      // model in body copy it didn't ask for. newsletter_get returns them.
      return newsletters.map((n) => ({
        id: n.id,
        subject: n.subject,
        status: n.status,
        sectionCount: n.sections?.length || 0,
        scheduledAt: n.scheduledAt,
        sentAt: n.sentAt,
        updatedAt: n.updatedAt,
      }));
    },
  },

  {
    name: "newsletter_get",
    description:
      "Read one newsletter in full, including every section with its ID and body text. Use this before editing a section - newsletter_update_section needs the section ID, and this is the only place to get it.",
    input_schema: {
      type: "object",
      properties: {
        newsletter_id: { type: "string", description: "Newsletter ID" },
      },
      required: ["newsletter_id"],
    },
    view: "newsletter",
    risk: "read",
    handler: async (input) => {
      const id = str(input.newsletter_id);
      if (!id) throw new Error("newsletter_id is required");
      return store.getNewsletter(id);
    },
  },

  {
    name: "newsletter_create",
    description:
      "Start a new newsletter draft with a subject line and preheader. It begins empty and in draft status; build it up with newsletter_add_section. Check newsletter_list first - an existing draft is usually what should be added to instead.",
    input_schema: {
      type: "object",
      properties: {
        subject: { type: "string", description: "Email subject line" },
        preheader: {
          type: "string",
          description:
            "Preview text shown after the subject in the inbox, roughly 100 characters",
        },
      },
      required: ["subject"],
    },
    view: "newsletter",
    risk: "write",
    handler: async (input, ctx) =>
      store.createNewsletter({
        subject: String(input.subject ?? ""),
        preheader: String(input.preheader ?? ""),
        createdBy: ctx.userName,
      }),
  },

  {
    name: "newsletter_add_section",
    description:
      "Append a section to a newsletter draft. Sections are the building blocks of the email: `header` for a banner, `story` for a titled block of prose, `link` for a call-to-action button, `image`, and `divider` for a rule between blocks. The new section lands at the bottom.",
    input_schema: {
      type: "object",
      properties: {
        newsletter_id: {
          type: "string",
          description: "Newsletter to add the section to",
        },
        type: {
          type: "string",
          enum: SECTION_TYPES,
          description: "Section type",
        },
        title: { type: "string", description: "Section title" },
        description: {
          type: "string",
          description: "Section body text in Markdown",
        },
        linkUrl: { type: "string", description: "URL for link-type sections" },
        linkLabel: { type: "string", description: "Link button label" },
        imageUrl: {
          type: "string",
          description: "Image URL for image-type sections",
        },
      },
      required: ["newsletter_id", "type", "title"],
    },
    view: "newsletter",
    risk: "write",
    handler: async (input) => {
      const newsletterId = str(input.newsletter_id);
      if (!newsletterId) throw new Error("newsletter_id is required");

      // Sort order is derived from the current length rather than taken as
      // input, so the model can't collide two sections onto one position.
      const newsletter = await store.getNewsletter(newsletterId);
      if (!newsletter) {
        throw new Error(`Unknown newsletter: ${newsletterId}`);
      }
      return store.addNewsletterSection(newsletterId, {
        type: (str(input.type) ?? "story") as NewsletterSectionType,
        title: String(input.title ?? ""),
        description: String(input.description ?? ""),
        imageUrl: str(input.imageUrl) ?? null,
        linkUrl: str(input.linkUrl) ?? null,
        linkLabel: str(input.linkLabel) ?? null,
        sortOrder: newsletter.sections?.length || 0,
      });
    },
  },

  {
    name: "newsletter_update_section",
    description:
      "Edit one section of a newsletter draft in place - rewrite its copy, fix a link, swap an image. Only the fields you pass change. Get both IDs from newsletter_get; the section ID is not the newsletter ID.",
    input_schema: {
      type: "object",
      properties: {
        newsletter_id: {
          type: "string",
          description: "Newsletter containing the section",
        },
        section_id: {
          type: "string",
          description: "ID of the section to edit",
        },
        type: { type: "string", enum: SECTION_TYPES },
        title: { type: "string", description: "New section title" },
        description: { type: "string", description: "New body in Markdown" },
        linkUrl: { type: "string" },
        linkLabel: { type: "string" },
        imageUrl: { type: "string" },
      },
      required: ["newsletter_id", "section_id"],
    },
    view: "newsletter",
    risk: "write",
    handler: async (input) => {
      const newsletterId = str(input.newsletter_id);
      const sectionId = str(input.section_id);
      if (!newsletterId) throw new Error("newsletter_id is required");
      if (!sectionId) throw new Error("section_id is required");

      // Only keys actually supplied are patched - spreading the whole input
      // would blank every field the model left out, and `sortOrder` isn't
      // editable here (use the tab's drag handles to reorder).
      const patch: Parameters<typeof store.updateNewsletterSection>[2] = {};
      if (str(input.type) !== undefined)
        patch.type = input.type as NewsletterSectionType;
      if (str(input.title) !== undefined) patch.title = String(input.title);
      if (input.description !== undefined)
        patch.description = String(input.description);
      if (input.linkUrl !== undefined)
        patch.linkUrl = str(input.linkUrl) ?? null;
      if (input.linkLabel !== undefined)
        patch.linkLabel = str(input.linkLabel) ?? null;
      if (input.imageUrl !== undefined)
        patch.imageUrl = str(input.imageUrl) ?? null;

      if (Object.keys(patch).length === 0) {
        throw new Error(
          "No fields to update - pass at least one field besides the IDs.",
        );
      }
      return store.updateNewsletterSection(newsletterId, sectionId, patch);
    },
  },

  {
    name: "newsletter_add_idea",
    description:
      "Add an item to the newsletter idea queue - the running list of things worth covering in the next send. Reach for this whenever something newsletter-worthy comes up (a published article, a milestone, an event) and no draft is open yet. Cheaper than starting a newsletter: a human decides later what makes the cut.",
    input_schema: {
      type: "object",
      properties: {
        text: {
          type: "string",
          description: "What to cover, in a sentence or two",
        },
        link: {
          type: "string",
          description: "URL for the item - the article, PR, or doc it refers to",
        },
        source: {
          type: "string",
          description:
            'Where the item came from, e.g. "Task: Launch page" or "PR #42". Omit if added by hand.',
        },
      },
      required: ["text"],
    },
    view: "newsletter",
    risk: "write",
    handler: async (input) => {
      const text = str(input.text);
      if (!text) throw new Error("text is required");
      return store.addNewsletterIdea(
        text,
        str(input.link) ?? null,
        str(input.source) ?? null,
      );
    },
  },

  {
    name: "newsletter_list_ideas",
    description:
      "List the queued newsletter ideas, newest first. Use this when drafting a newsletter to see what has piled up since the last send, or to check whether an item is already queued before adding a duplicate.",
    input_schema: { type: "object", properties: {}, required: [] },
    view: "newsletter",
    risk: "read",
    handler: async () => store.listNewsletterIdeas(),
  },
]);
