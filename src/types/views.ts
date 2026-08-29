/** All available Galaxia view modes - single source of truth. */
export type ViewMode =
  | "dashboard"
  | "staging"
  | "review"
  | "workspace"
  | "wiki"
  | "newsletter"
  | "analytics"
  | "crm"
  | "notes"
  | "whiteboard"
  | "budget"
  | "financials"
  | "receipts"
  | "setup"
  | "admin";

/**
 * Views whose access is managed per-user in the Admin tab.
 * "admin" is admin-role only, so it doesn't appear here. Everything else -
 * including Dashboard - is opt-in per user. Client-safe (no icons).
 */
export const MANAGEABLE_VIEWS: { id: ViewMode; label: string; group: string }[] = [
  { id: "dashboard", label: "Dashboard", group: "General" },
  { id: "workspace", label: "Gantt", group: "Workspace" },
  { id: "notes", label: "Notes", group: "Workspace" },
  { id: "whiteboard", label: "Whiteboard", group: "Workspace" },
  { id: "crm", label: "Contacts", group: "Workspace" },
  { id: "newsletter", label: "Newsletter Queue", group: "Marketing" },
  { id: "analytics", label: "Analytics", group: "Marketing" },
  { id: "wiki", label: "Wiki", group: "Knowledge" },
  { id: "budget", label: "Budget", group: "Finance" },
  { id: "financials", label: "Paperwork", group: "Finance" },
  { id: "receipts", label: "Receipts", group: "Finance" },
  { id: "staging", label: "Website", group: "Site" },
  { id: "review", label: "Review", group: "Site" },
];

export const ALL_MANAGEABLE_VIEW_IDS: ViewMode[] = MANAGEABLE_VIEWS.map((v) => v.id);
