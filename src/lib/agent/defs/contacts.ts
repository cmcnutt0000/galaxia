/**
 * CRM contacts - the Contacts tab.
 *
 * The shared people/organization directory. Deals (`Deal.contactId`) and
 * grants (`Grant.contactId`) both point at rows created here, so this is the
 * table to reach for first when another tool wants a contact id.
 *
 * Gmail-side features of the tab - draft creation and the sync candidate
 * scanner - are deliberately not exposed: they read and write the caller's
 * mailbox, which is a wider blast radius than a CRM edit.
 */

import * as store from "@/lib/pm-store";
import type { ContactType } from "@/types/pm";
import { defineTools, type ToolDef } from "../registry";
import { resolveAssignees, resolveProjectId } from "./_resolve";

const CONTACT_TYPES = [
  "partner",
  "school",
  "speaker",
  "donor",
  "press",
  "vendor",
  "other",
];

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v !== "" ? v : undefined;

/** Project identifiers ("ops") → stored project ids. */
async function resolveProjectIds(identifiers?: unknown): Promise<string[]> {
  if (!Array.isArray(identifiers)) return [];
  return Promise.all(identifiers.map((i) => resolveProjectId(String(i))));
}

/** One member name → their id, or null. `lastContactBy` stores a member id. */
async function resolveMemberId(name?: string): Promise<string | null> {
  if (!name) return null;
  const [id] = await resolveAssignees([name]);
  return id ?? null;
}

export const contactTools: ToolDef[] = defineTools([
  {
    name: "crm_list_contacts",
    description:
      "List CRM contacts — people and organizations you work with (partners, schools, speakers, donors, press, vendors). Call this to find a contact's ID before creating a deal or grant, or to answer questions like who we know at a district. Optionally filter by name/organization/email fragment or by contact type.",
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            "Case-insensitive fragment matched against name, organization, email, and role",
        },
        type: {
          type: "string",
          enum: CONTACT_TYPES,
          description: "Only return contacts of this type",
        },
      },
      required: [],
    },
    view: "crm",
    risk: "read",
    handler: async (input) => {
      // The store has no filtered query - the directory is small enough to
      // filter here, and the model needs *some* way to search by name.
      const contacts = await store.listContacts();
      const query = str(input.query)?.toLowerCase();
      const type = str(input.type);
      return contacts.filter((c) => {
        if (type && c.type !== type) return false;
        if (!query) return true;
        return [c.name, c.organization, c.email, c.role]
          .join(" ")
          .toLowerCase()
          .includes(query);
      });
    },
  },

  {
    name: "crm_get_contact",
    description:
      "Fetch one CRM contact by ID, including notes, aliases, linked projects, and last-contact history. Use after crm_list_contacts when you need the full record rather than the summary.",
    input_schema: {
      type: "object",
      properties: {
        contact_id: { type: "string", description: "ID of the contact" },
      },
      required: ["contact_id"],
    },
    view: "crm",
    risk: "read",
    handler: async (input) => {
      const contactId = str(input.contact_id);
      if (!contactId) throw new Error("contact_id is required");
      return store.getContact(contactId);
    },
  },

  {
    name: "crm_create_contact",
    description:
      "Add a new person or organization to the CRM. Use when someone new turns up in a conversation, a note, or a partnership and isn't in the directory yet. Search with crm_list_contacts first — duplicates are worse than a missing row, since deals and grants attach to a single contact id.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Person's full name" },
        organization: {
          type: "string",
          description: "School, district, company, or foundation",
        },
        role: { type: "string", description: "Job title" },
        email: { type: "string" },
        phone: { type: "string" },
        type: {
          type: "string",
          enum: CONTACT_TYPES,
          description: "Relationship type. Defaults to 'other'.",
        },
        aliases: {
          type: "array",
          items: { type: "string" },
          description: "Additional email addresses for the same person",
        },
        project_identifiers: {
          type: "array",
          items: { type: "string" },
          description:
            "Projects this contact is tied to, by identifier (as listed by pm_list_projects)",
        },
        state: { type: "string", description: "US state or region" },
        cohort: { type: "string", description: "Cohort or group label" },
        notes: { type: "string" },
      },
      required: ["name"],
    },
    view: "crm",
    risk: "write",
    handler: async (input) => {
      const name = str(input.name);
      if (!name) throw new Error("name is required");
      return store.createContact({
        name,
        organization: str(input.organization) ?? "",
        role: str(input.role) ?? "",
        email: str(input.email) ?? "",
        phone: str(input.phone) ?? "",
        type: (str(input.type) ?? "other") as ContactType,
        aliases: (input.aliases as string[] | undefined) ?? [],
        projectIds: await resolveProjectIds(input.project_identifiers),
        state: str(input.state) ?? "",
        cohort: str(input.cohort) ?? "",
        lastContactBy: null,
        lastContactDate: null,
        notes: str(input.notes) ?? "",
      });
    },
  },

  {
    name: "crm_update_contact",
    description:
      "Update a CRM contact by ID. Only the fields you pass change. Use for corrections (new email, job change), for appending context to notes, or for logging that someone was contacted via last_contact_date.",
    input_schema: {
      type: "object",
      properties: {
        contact_id: { type: "string", description: "ID of the contact" },
        name: { type: "string" },
        organization: { type: "string" },
        role: { type: "string" },
        email: { type: "string" },
        phone: { type: "string" },
        type: { type: "string", enum: CONTACT_TYPES },
        aliases: {
          type: "array",
          items: { type: "string" },
          description: "Replaces the current alias list",
        },
        project_identifiers: {
          type: "array",
          items: { type: "string" },
          description:
            "Replaces the linked projects, by identifier (as listed by pm_list_projects)",
        },
        state: { type: "string" },
        cohort: { type: "string" },
        last_contact_by: {
          type: "string",
          description: "Member name of whoever last reached out",
        },
        last_contact_date: { type: "string", description: "YYYY-MM-DD" },
        notes: {
          type: "string",
          description: "Replaces the notes field — include prior text to keep it",
        },
      },
      required: ["contact_id"],
    },
    view: "crm",
    risk: "write",
    handler: async (input) => {
      const contactId = str(input.contact_id);
      if (!contactId) throw new Error("contact_id is required");

      // Build the patch explicitly rather than forwarding the tool input.
      //
      // `updateContact` turns each key it receives into a column via
      // `fieldMap[key] || key`, so a key that isn't a real column lands in the
      // SQL verbatim - forwarding raw input would emit
      // `SET contact_id = ?, project_identifiers = ?` and fail the whole call.
      const patch: Parameters<typeof store.updateContact>[1] = {};

      if (str(input.name) !== undefined) patch.name = String(input.name);
      if (input.organization !== undefined)
        patch.organization = String(input.organization);
      if (input.role !== undefined) patch.role = String(input.role);
      if (input.email !== undefined) patch.email = String(input.email);
      if (input.phone !== undefined) patch.phone = String(input.phone);
      if (str(input.type) !== undefined)
        patch.type = input.type as ContactType;
      if (input.aliases !== undefined)
        patch.aliases = input.aliases as string[];
      if (input.project_identifiers !== undefined)
        patch.projectIds = await resolveProjectIds(input.project_identifiers);
      if (input.state !== undefined) patch.state = String(input.state);
      if (input.cohort !== undefined) patch.cohort = String(input.cohort);
      if (str(input.last_contact_by) !== undefined)
        patch.lastContactBy = await resolveMemberId(
          String(input.last_contact_by),
        );
      if (str(input.last_contact_date) !== undefined)
        patch.lastContactDate = String(input.last_contact_date);
      if (input.notes !== undefined) patch.notes = String(input.notes);

      if (Object.keys(patch).length === 0) {
        throw new Error(
          "No fields to update — pass at least one field besides contact_id.",
        );
      }
      return store.updateContact(contactId, patch);
    },
  },

  {
    name: "crm_delete_contact",
    description:
      "Permanently delete a CRM contact by ID. Contacts have no trash — this cannot be undone, and any deal or grant pointing at this contact is left with a dangling reference. Prefer editing the record or noting the relationship ended.",
    input_schema: {
      type: "object",
      properties: {
        contact_id: {
          type: "string",
          description: "ID of the contact to delete",
        },
      },
      required: ["contact_id"],
    },
    view: "crm",
    risk: "destructive",
    handler: async (input) => {
      const contactId = str(input.contact_id);
      if (!contactId) throw new Error("contact_id is required");
      return store.deleteContact(contactId);
    },
  },
]);
