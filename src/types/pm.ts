/**
 * Project Management types — the data model for the built-in PM system.
 *
 * Replaces the Plane-specific types with a backend-agnostic model
 * that can be backed by localStorage, SQLite, Postgres, or any future store.
 */

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

export interface PMProject {
  id: string;
  name: string;
  identifier: string; // e.g. "POL", "TCLC"
  color: string; // Hex color for Gantt bars
  /** Project lead(s) — display names */
  leads: string[];
  createdAt: string; // ISO 8601
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Tasks (replaces Plane Work Items)
// ---------------------------------------------------------------------------

export type TaskPriority = "urgent" | "high" | "medium" | "low" | "none";
export type TaskOutput =
  | "wiki"
  | "website"
  | "pd-site"
  | "social"
  | "email"
  | "document"
  | "event"
  | "code"
  | "newsletter";
export type TaskStateGroup =
  | "backlog"
  | "unstarted"
  | "started"
  | "completed"
  | "cancelled";

/** A reference link attached to a task (e.g. a shared Google Doc). */
export interface TaskLink {
  url: string;
  /** Display label — the page's HTML title when we can fetch it, else "". */
  title: string;
}

/**
 * Kinds of TCLC calendar event. Drives the icon on the timeline's date stream,
 * nothing else — an event's kind carries no behaviour.
 */
export const CALENDAR_EVENT_KINDS = [
  "post",
  "campaign",
  "meeting",
  "deadline",
  "report",
  "launch",
  "other",
] as const;
export type CalendarEventKind = (typeof CALENDAR_EVENT_KINDS)[number];

export const CALENDAR_EVENT_KIND_LABELS: Record<CalendarEventKind, string> = {
  post: "Post",
  campaign: "Campaign",
  meeting: "Meeting",
  deadline: "Deadline",
  report: "Report due",
  launch: "Launch",
  other: "Other",
};

/**
 * A dated entry on a project's Content Calendar — a post, a campaign window, a
 * due date. Deliberately thinner than a task: no assignee and no completion
 * state, because anything that needs an owner or a done/not-done answer belongs
 * in `tasks` (where it also reaches My Tasks and the Gantt).
 */
export interface CalendarEvent {
  id: string;
  /** Project this event belongs to. */
  projectId: string;
  /** The stream (row) it sits on — a `CalendarStream.id`, or "" for none. */
  streamId: string;
  title: string;
  kind: CalendarEventKind;
  /** YYYY-MM-DD */
  date: string;
  /** YYYY-MM-DD for multi-day windows; null for a single date. */
  endDate: string | null;
  /** "HH:MM" 24h local, or "" for all-day. */
  startTime: string;
  endTime: string;
  location: string;
  notes: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * A recurring thing on the TCLC calendar — "Student Survey", "Coaching
 * session", "Facilitator training".
 *
 * An activity is a name, not a date. Tasks attach it to particular days
 * through their effective dates, so the same activity can run on 11/20 for
 * RP7 and 12/11 for OV8 under two different Gantt items. It exists as its own
 * row so a rename reaches every date at once and so there is somewhere to keep
 * notes; the Activities panel on the TCLC board lists what links to each.
 */
export interface TclcActivity {
  id: string;
  name: string;
  notes: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Content Calendar streams
// ---------------------------------------------------------------------------

/**
 * The textures a calendar stream can carry, so rows stay distinguishable in
 * grayscale or with a colour-vision deficiency (colour alone isn't enough).
 */
export const STREAM_TEXTURES = [
  "solid",
  "diagonal",
  "dots",
  "crosshatch",
  "vertical",
  "grid",
] as const;
export type StreamTexture = (typeof STREAM_TEXTURES)[number];

/**
 * A row on a project's Content Calendar — e.g. "Instagram", "Newsletter",
 * "Blog" for a Social Media project. Streams are per-project and user-defined,
 * generalizing the old fixed TCLC cohort rows. Each carries its own colour AND
 * texture so rows stay legible without relying on colour.
 */
export interface CalendarStream {
  id: string;
  projectId: string;
  name: string;
  /** hex, e.g. "#0ea5e9" */
  color: string;
  texture: StreamTexture;
  /** Row order within the project (ascending). */
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * One day a TCLC task lands on the cohort board, and which activity happens
 * that day. `activityId` is null for a date nobody has named yet — the board
 * shows it as a bare date rather than hiding it.
 */
export interface TaskEffectiveDate {
  /** YYYY-MM-DD */
  date: string;
  /** `TclcActivity.id`, or null when unnamed. */
  activityId: string | null;
}

/**
 * Read a stored `effectiveDates` value into the current shape. Tolerates the
 * two earlier shapes — a bare date string, and `{date, label}` from before
 * activities had their own rows — so an older row loads as an unnamed date
 * rather than throwing the whole task off the board.
 */
export function normalizeEffectiveDates(raw: unknown): TaskEffectiveDate[] {
  if (!Array.isArray(raw)) return [];
  const out: TaskEffectiveDate[] = [];
  for (const entry of raw) {
    if (typeof entry === "string") {
      out.push({ date: entry, activityId: null });
    } else if (entry && typeof entry === "object") {
      const { date, activityId } = entry as { date?: unknown; activityId?: unknown };
      if (typeof date === "string") {
        out.push({ date, activityId: typeof activityId === "string" && activityId ? activityId : null });
      }
    }
  }
  return out;
}

export interface PMTask {
  id: string;
  projectId: string;
  name: string;
  description: string; // Markdown
  priority: TaskPriority;
  stateGroup: TaskStateGroup;
  stateName: string; // Display name, e.g. "In Progress"
  assignees: string[]; // User IDs
  /** Where this task's output lives — helps AI agents know where to execute */
  output: TaskOutput[];
  labels: string[];
  /** TCLC program cohort (e.g. "OV6", "RP7", "General"). "" / undefined = none. */
  cohort?: string;
  /**
   * TCLC only — the specific days this task lands on the cohort board, each
   * naming the activity that happens then. A task that recurs across four PD
   * days carries four dates. Empty means the task is not on the board at all;
   * its Gantt dates are not a stand-in.
   */
  effectiveDates?: TaskEffectiveDate[];
  /** Attached reference links (Google Docs, design boards, etc.) */
  links?: TaskLink[];
  startDate: string | null; // YYYY-MM-DD
  targetDate: string | null; // YYYY-MM-DD
  /** Parent task ID for subtask nesting */
  parentId: string | null;
  /** Task IDs this task depends on (for Gantt dependency arrows) */
  dependencies: string[];
  /** Completion percentage 0-100 */
  progress: number;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Wiki Pages (replaces Plane Pages)
// ---------------------------------------------------------------------------

export interface WikiPage {
  id: string;
  projectId: string | null; // null = workspace-level page
  title: string;
  content: string; // Markdown
  /** Parent page ID for tree structure */
  parentId: string | null;
  /** Sort order within parent */
  sortOrder: number;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
  /** ISO timestamp if soft-deleted, null/undefined if active */
  deletedAt?: string | null;
}

// ---------------------------------------------------------------------------
// CRM Contacts
// ---------------------------------------------------------------------------

export type ContactType =
  | "partner"
  | "school"
  | "speaker"
  | "donor"
  | "press"
  | "vendor"
  | "other";

export interface CRMContact {
  id: string;
  name: string;
  organization: string;
  role: string;
  email: string;
  phone: string;
  type: ContactType;
  /** Additional email addresses that also belong to this contact */
  aliases: string[];
  /** Project IDs this contact is associated with */
  projectIds: string[];
  /** US state / region */
  state: string;
  /** Cohort or group label */
  cohort: string;
  /** Member ID of the last person who contacted them */
  lastContactBy: string | null;
  lastContactDate: string | null; // YYYY-MM-DD
  notes: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * A persisted rule keyed by email domain (e.g. "orchardview.org"). When set,
 * the Gmail sync auto-applies the organization and/or type to every contact
 * from that domain — in the current review list and on all future syncs.
 */
export interface ContactDomainRule {
  domain: string;
  organization: string | null;
  type: ContactType | null;
  projectIds: string[] | null;
  state: string | null;
  cohort: string | null;
}

/**
 * A reusable follow-up email template. The body/subject may contain
 * {{name}}, {{firstName}}, {{organization}} tokens that the AI drafter fills
 * from the contact.
 */
export interface EmailTemplate {
  id: string;
  name: string;
  category: string;
  subject: string;
  body: string;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------

export interface Note {
  id: string;
  title: string;
  content: string; // Markdown
  /** Template ID this note was created from (null if freeform) */
  templateId: string | null;
  /** Project IDs this note is tagged with */
  projectIds: string[];
  /** Member IDs of attendees */
  attendees: string[];
  /** Custom tags for organization */
  tags: string[];
  /** Meeting/note date */
  noteDate: string | null; // YYYY-MM-DD
  /** Meeting time */
  noteTime: string | null; // HH:MM
  /** AI-generated summary */
  summary: string;
  /** Whether this note is pinned to the top of the list */
  pinned: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  /** Optimistic-locking version, bumped on every write */
  version: number;
}

export interface NoteTemplate {
  id: string;
  name: string;
  /** Default content (Markdown with placeholders) */
  content: string;
  /** Default tags to pre-fill */
  defaultTags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ExtractedTaskSuggestion {
  name: string;
  description: string;
  assigneeName: string;
  assigneeId: string | null;
  projectIdentifier: string;
  projectId: string | null;
  priority: TaskPriority;
  targetDate: string | null;
}

// ---------------------------------------------------------------------------
// Whiteboards (Excalidraw canvases)
// ---------------------------------------------------------------------------

export interface Whiteboard {
  id: string;
  name: string;
  /** JSON snapshot of the Excalidraw scene: { elements, files }. Live edits
   *  converge over Yjs; this is the durable copy persisted to Turso. */
  scene: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  /** Optimistic-locking version, bumped on every write */
  version: number;
}

/** Board list row — everything except the (potentially large) scene blob. */
export type WhiteboardSummary = Omit<Whiteboard, "scene">;

// ---------------------------------------------------------------------------
// Gantt-specific view types
// ---------------------------------------------------------------------------

export interface GanttTask {
  id: string;
  name: string;
  project: string; // Project identifier
  projectColor: string;
  startDate: Date;
  endDate: Date;
  progress: number;
  dependencies: string[];
  stateGroup: TaskStateGroup;
}

export type GanttZoom = "day" | "week" | "month";

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

export interface PMLabel {
  id: string;
  projectId: string;
  name: string;
  color: string;
}

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------

export interface PMMember {
  id: string;
  name: string;
  email: string;
  avatarUrl?: string;
  /** Which thumb they picked — an index into the offered variants. */
  avatarVariant?: number;
  /** Bare hex for the thumb itself. "" = the seed's own colour. */
  avatarShapeColor?: string;
  /** Bare hex for the disc behind it. "" = the style's default. */
  avatarColor?: string;
}

// ---------------------------------------------------------------------------
// Newsletters
// ---------------------------------------------------------------------------

export type NewsletterSectionType = "header" | "story" | "link" | "image" | "divider";
export type NewsletterStatus = "draft" | "review" | "sent";

export interface NewsletterSection {
  id: string;
  type: NewsletterSectionType;
  title: string;
  description: string;
  imageUrl: string | null;
  linkUrl: string | null;
  linkLabel: string | null;
  sortOrder: number;
}

export interface Newsletter {
  id: string;
  subject: string;
  preheader: string;
  status: NewsletterStatus;
  sections: NewsletterSection[];
  scheduledAt: string | null;
  sentAt: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}
