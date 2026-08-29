/**
 * PM client - browser-safe API wrapper.
 *
 * Mirrors every function in pm-store.ts but uses fetch() calls
 * to /api/pm-data instead of direct database access.
 *
 * This module MUST NOT import from @libsql/client, pm-store, or db.ts.
 * It only uses fetch() and types from @/types/pm.
 */

import type {
  PMProject,
  PMTask,
  PMMember,
  WikiPage,
  Newsletter,
  NewsletterSection,
  CRMContact,
  ContactDomainRule,
  EmailTemplate,
  Note,
  NoteTemplate,
  Whiteboard,
  WhiteboardSummary,
  CalendarEvent,
  CalendarActivity,
  CalendarStream,
} from "@/types/pm";

// ---------------------------------------------------------------------------
// Re-exported types (originally defined in pm-store.ts)
// ---------------------------------------------------------------------------

export interface NewsletterIdea {
  id: string;
  text: string;
  link: string | null;
  source: string | null;
  createdAt: string;
}

export interface NewsletterArchive {
  id: string;
  title: string;
  items: NewsletterIdea[];
  sentBy: string;
  createdAt: string;
}

export interface UserSettings {
  dashboardLayout: string;
  theme: string;
  /** JSON string of Record<tableId, Record<columnId, widthPx>>. */
  tableLayouts?: string;
  /** JSON string of Record<viewId, unknown> - small per-view UI state. */
  viewState?: string;
}

// ---------------------------------------------------------------------------
// Fetch helpers
// ---------------------------------------------------------------------------

const API_BASE = "/api/pm-data";

// ---------------------------------------------------------------------------
// Stale-while-revalidate cache for GET reads.
//
// On revisit a GET returns its cached value instantly (so switching Galaxia tabs is
// snappy instead of re-hitting Turso), then revalidates in the background and -
// if the server data changed - notifies subscribers so the open view can refresh.
// Any mutation (POST) clears the cache so the next read is fresh.
// ---------------------------------------------------------------------------

const getCache = new Map<string, { data: unknown }>();
const revalidateListeners = new Set<() => void>();

/** Subscribe to background-revalidation changes; returns an unsubscribe fn. */
export function onPmDataRevalidated(fn: () => void): () => void {
  revalidateListeners.add(fn);
  return () => { revalidateListeners.delete(fn); };
}

/** Drop all cached reads - call before a refetch that must be fresh (e.g. a
 *  remote real-time change), since another client's mutation can't clear this
 *  client's cache. */
export function invalidatePmCache(): void {
  getCache.clear();
}
function emitRevalidated() {
  for (const fn of [...revalidateListeners]) {
    try { fn(); } catch { /* listener errors shouldn't break revalidation */ }
  }
}

async function fetchGet<T>(action: string, params?: Record<string, string>): Promise<T> {
  const url = new URL(API_BASE, window.location.origin);
  url.searchParams.set("action", action);
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null) {
        url.searchParams.set(key, value);
      }
    }
  }
  const key = url.toString();
  const cached = getCache.get(key);

  const revalidate = async (): Promise<T> => {
    const res = await fetch(key);
    if (!res.ok) {
      const body = await res.json().catch(() => ({ error: res.statusText }));
      throw new Error(body.error || `GET ${action} failed: ${res.status}`);
    }
    const json = (await res.json()) as T;
    const changed = cached && JSON.stringify(cached.data) !== JSON.stringify(json);
    getCache.set(key, { data: json });
    if (changed) emitRevalidated();
    return json;
  };

  if (cached) {
    void revalidate().catch(() => { /* keep serving cache on transient failure */ });
    return cached.data as T;
  }
  return revalidate();
}

async function fetchPost<T>(action: string, data?: Record<string, unknown>): Promise<T> {
  const res = await fetch(API_BASE, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...data }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(body.error || `POST ${action} failed: ${res.status}`);
  }
  // A mutation may have changed any read - drop the cache so reads refetch.
  getCache.clear();
  return res.json();
}

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

export async function listProjects(): Promise<PMProject[]> {
  return fetchGet<PMProject[]>("list_projects");
}

export async function getProject(id: string): Promise<PMProject | null> {
  return fetchGet<PMProject | null>("get_project", { id });
}

export async function createProject(
  data: Pick<PMProject, "name" | "identifier" | "color"> & { leads?: string[] }
): Promise<PMProject> {
  return fetchPost<PMProject>("create_project", data);
}

export async function updateProject(
  id: string,
  data: Partial<Pick<PMProject, "name" | "identifier" | "color" | "leads">>
): Promise<PMProject | null> {
  return fetchPost<PMProject | null>("update_project", { id, ...data });
}

export async function deleteProject(id: string): Promise<boolean> {
  const result = await fetchPost<{ deleted: boolean }>("delete_project", { id });
  return result.deleted;
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

export async function listTasks(projectId?: string): Promise<PMTask[]> {
  const params: Record<string, string> = {};
  if (projectId) params.projectId = projectId;
  return fetchGet<PMTask[]>("list_tasks", params);
}

export async function getTask(id: string): Promise<PMTask | null> {
  return fetchGet<PMTask | null>("get_task", { id });
}

export async function createTask(
  data: Omit<PMTask, "id" | "createdAt" | "updatedAt">
): Promise<PMTask> {
  return fetchPost<PMTask>("create_task", data as unknown as Record<string, unknown>);
}

export async function updateTask(
  id: string,
  data: Partial<Omit<PMTask, "id" | "createdAt" | "updatedAt">>
): Promise<PMTask | null> {
  return fetchPost<PMTask | null>("update_task", {
    id,
    ...(data as unknown as Record<string, unknown>),
  });
}

export async function deleteTask(id: string): Promise<boolean> {
  const result = await fetchPost<{ deleted: boolean }>("delete_task", { id });
  return result.deleted;
}

// ---------------------------------------------------------------------------
// Wiki Pages
// ---------------------------------------------------------------------------

export async function listWikiPages(projectId?: string | null): Promise<WikiPage[]> {
  const params: Record<string, string> = {};
  if (projectId !== undefined) {
    params.projectId = projectId === null ? "null" : projectId;
  }
  return fetchGet<WikiPage[]>("list_wiki_pages", params);
}

export async function listTrashedWikiPages(): Promise<WikiPage[]> {
  return fetchGet<WikiPage[]>("list_trashed_wiki_pages");
}

export async function getWikiPage(id: string): Promise<WikiPage | null> {
  return fetchGet<WikiPage | null>("get_wiki_page", { id });
}

export async function createWikiPage(
  data: Omit<WikiPage, "id" | "createdAt" | "updatedAt">
): Promise<WikiPage> {
  return fetchPost<WikiPage>("create_wiki_page", data as unknown as Record<string, unknown>);
}

export async function updateWikiPage(
  id: string,
  data: Partial<Omit<WikiPage, "id" | "createdAt" | "updatedAt">>
): Promise<WikiPage | null> {
  return fetchPost<WikiPage | null>("update_wiki_page", {
    id,
    ...(data as unknown as Record<string, unknown>),
  });
}

export async function deleteWikiPage(id: string): Promise<boolean> {
  const result = await fetchPost<{ deleted: boolean }>("delete_wiki_page", { id });
  return result.deleted;
}

export async function restoreWikiPage(id: string): Promise<boolean> {
  const result = await fetchPost<{ restored: boolean }>("restore_wiki_page", { id });
  return result.restored;
}

export async function permanentlyDeleteWikiPage(id: string): Promise<boolean> {
  const result = await fetchPost<{ deleted: boolean }>("permanently_delete_wiki_page", { id });
  return result.deleted;
}

export async function emptyWikiTrash(): Promise<number> {
  const result = await fetchPost<{ deletedCount: number }>("empty_wiki_trash");
  return result.deletedCount;
}

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------

export async function listMembers(): Promise<PMMember[]> {
  return fetchGet<PMMember[]>("list_members");
}

export async function upsertMember(
  data: { name: string; email: string; avatarUrl?: string }
): Promise<PMMember> {
  return fetchPost<PMMember>("upsert_member", data);
}

export async function deleteMember(id: string): Promise<boolean> {
  const result = await fetchPost<{ deleted: boolean }>("delete_member", { id });
  return result.deleted;
}

/** Save the signed-in user's own avatar choice. The server picks the row. */
export async function setMemberAvatar(choice: {
  variant: number;
  shapeColor: string;
  color: string;
}): Promise<PMMember | null> {
  return fetchPost<PMMember | null>("set_member_avatar", choice);
}

// ---------------------------------------------------------------------------
// Newsletters
// ---------------------------------------------------------------------------

export async function listNewsletters(): Promise<Newsletter[]> {
  return fetchGet<Newsletter[]>("list_newsletters");
}

export async function getNewsletter(id: string): Promise<Newsletter | null> {
  return fetchGet<Newsletter | null>("get_newsletter", { id });
}

export async function createNewsletter(
  data: Pick<Newsletter, "subject" | "preheader" | "createdBy">
): Promise<Newsletter> {
  return fetchPost<Newsletter>("create_newsletter", data);
}

export async function updateNewsletter(
  id: string,
  data: Partial<Omit<Newsletter, "id" | "createdAt" | "updatedAt">>
): Promise<Newsletter | null> {
  return fetchPost<Newsletter | null>("update_newsletter", {
    id,
    ...(data as unknown as Record<string, unknown>),
  });
}

export async function deleteNewsletter(id: string): Promise<boolean> {
  const result = await fetchPost<{ deleted: boolean }>("delete_newsletter", { id });
  return result.deleted;
}

export async function addNewsletterSection(
  newsletterId: string,
  section: Omit<NewsletterSection, "id">
): Promise<Newsletter | null> {
  return fetchPost<Newsletter | null>("add_newsletter_section", {
    newsletterId,
    ...(section as unknown as Record<string, unknown>),
  });
}

export async function updateNewsletterSection(
  newsletterId: string,
  sectionId: string,
  data: Partial<Omit<NewsletterSection, "id">>
): Promise<Newsletter | null> {
  return fetchPost<Newsletter | null>("update_newsletter_section", {
    newsletterId,
    sectionId,
    ...(data as unknown as Record<string, unknown>),
  });
}

export async function removeNewsletterSection(
  newsletterId: string,
  sectionId: string
): Promise<Newsletter | null> {
  return fetchPost<Newsletter | null>("remove_newsletter_section", {
    newsletterId,
    sectionId,
  });
}

export async function reorderNewsletterSections(
  newsletterId: string,
  sectionIds: string[]
): Promise<Newsletter | null> {
  return fetchPost<Newsletter | null>("reorder_newsletter_sections", {
    newsletterId,
    sectionIds,
  });
}

// ---------------------------------------------------------------------------
// Ideas (newsletter + social)
// ---------------------------------------------------------------------------

export async function listNewsletterIdeas(): Promise<NewsletterIdea[]> {
  return fetchGet<NewsletterIdea[]>("list_newsletter_ideas");
}

export async function addNewsletterIdea(
  text: string,
  link?: string | null,
  source?: string | null,
): Promise<NewsletterIdea> {
  return fetchPost<NewsletterIdea>("add_newsletter_idea", { text, link: link || null, source: source || null });
}

export async function deleteNewsletterIdea(id: string): Promise<boolean> {
  const result = await fetchPost<{ deleted: boolean }>("delete_newsletter_idea", { id });
  return result.deleted;
}

export async function listNewsletterArchives(): Promise<NewsletterArchive[]> {
  return fetchGet<NewsletterArchive[]>("list_newsletter_archives");
}

export async function archiveNewsletterQueue(title: string, sentBy: string): Promise<NewsletterArchive | null> {
  return fetchPost<NewsletterArchive | null>("archive_newsletter_queue", { title, sentBy });
}

export async function deleteNewsletterArchive(id: string): Promise<boolean> {
  const result = await fetchPost<{ deleted: boolean }>("delete_newsletter_archive", { id });
  return result.deleted;
}

// ---------------------------------------------------------------------------
// CRM Contacts
// ---------------------------------------------------------------------------

export async function listContacts(): Promise<CRMContact[]> {
  return fetchGet<CRMContact[]>("list_contacts");
}

export async function getContact(id: string): Promise<CRMContact | null> {
  return fetchGet<CRMContact | null>("get_contact", { id });
}

export async function createContact(
  data: Omit<CRMContact, "id" | "createdAt" | "updatedAt">
): Promise<CRMContact> {
  return fetchPost<CRMContact>("create_contact", data as unknown as Record<string, unknown>);
}

export async function listContactRejections(): Promise<string[]> {
  return fetchGet<string[]>("list_contact_rejections");
}

export async function addContactRejections(emails: string[]): Promise<number> {
  const result = await fetchPost<{ added: number }>("add_contact_rejections", { emails });
  return result.added;
}

export async function listDomainRules(): Promise<ContactDomainRule[]> {
  return fetchGet<ContactDomainRule[]>("list_domain_rules");
}

export async function upsertDomainRule(rule: ContactDomainRule): Promise<ContactDomainRule> {
  return fetchPost<ContactDomainRule>("upsert_domain_rule", rule as unknown as Record<string, unknown>);
}

export async function updateContact(
  id: string,
  data: Partial<Omit<CRMContact, "id" | "createdAt" | "updatedAt">>
): Promise<CRMContact | null> {
  return fetchPost<CRMContact | null>("update_contact", {
    id,
    ...(data as unknown as Record<string, unknown>),
  });
}

export async function deleteContact(id: string): Promise<boolean> {
  const result = await fetchPost<{ deleted: boolean }>("delete_contact", { id });
  return result.deleted;
}

// ---------------------------------------------------------------------------
// Email templates (CRM follow-up drafter)
// ---------------------------------------------------------------------------

export async function listEmailTemplates(): Promise<EmailTemplate[]> {
  return fetchGet<EmailTemplate[]>("list_email_templates");
}

export async function createEmailTemplate(
  data: Omit<EmailTemplate, "id" | "createdAt" | "updatedAt">
): Promise<EmailTemplate> {
  return fetchPost<EmailTemplate>("create_email_template", data as unknown as Record<string, unknown>);
}

export async function updateEmailTemplate(
  id: string,
  data: Partial<Omit<EmailTemplate, "id" | "createdAt" | "updatedAt">>
): Promise<EmailTemplate | null> {
  return fetchPost<EmailTemplate | null>("update_email_template", {
    id,
    ...(data as unknown as Record<string, unknown>),
  });
}

export async function deleteEmailTemplate(id: string): Promise<boolean> {
  const result = await fetchPost<{ deleted: boolean }>("delete_email_template", { id });
  return result.deleted;
}

// ---------------------------------------------------------------------------
// User Settings
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------

export async function listNotes(): Promise<Note[]> {
  return fetchGet<Note[]>("list_notes");
}

/** Lightweight list (no full body) for the Notes sidebar; open a note for its content. */
export async function listNoteSummaries(): Promise<Note[]> {
  return fetchGet<Note[]>("list_note_summaries");
}

export async function getNote(id: string): Promise<Note | null> {
  return fetchGet<Note | null>("get_note", { id });
}

export async function createNote(data: Omit<Note, "id" | "createdAt" | "updatedAt" | "version">): Promise<Note> {
  return fetchPost<Note>("create_note", data);
}

export async function updateNote(id: string, data: Partial<Omit<Note, "id" | "createdAt" | "updatedAt">>): Promise<Note | null> {
  return fetchPost<Note | null>("update_note", { id, ...data });
}

/**
 * Version-checked note write. Returns `{ conflict: true }` (without overwriting) when
 * the stored version no longer matches `expectedVersion`, so callers can warn instead
 * of clobbering a concurrent edit.
 */
export async function updateNoteChecked(
  id: string,
  data: Partial<Omit<Note, "id" | "createdAt" | "updatedAt" | "version">>,
  expectedVersion: number,
): Promise<{ note: Note | null; conflict: boolean }> {
  return fetchPost<{ note: Note | null; conflict: boolean }>("update_note_checked", { id, expectedVersion, ...data });
}

export async function deleteNote(id: string): Promise<boolean> {
  const res = await fetchPost<{ deleted: boolean }>("delete_note", { id });
  return res.deleted;
}

export async function listTrashedNotes(): Promise<Note[]> {
  return fetchGet<Note[]>("list_trashed_notes");
}

export async function restoreNote(id: string): Promise<boolean> {
  const res = await fetchPost<{ restored: boolean }>("restore_note", { id });
  return res.restored;
}

export async function permanentlyDeleteNote(id: string): Promise<boolean> {
  const res = await fetchPost<{ deleted: boolean }>("permanently_delete_note", { id });
  return res.deleted;
}

export async function emptyNoteTrash(): Promise<number> {
  const res = await fetchPost<{ deletedCount: number }>("empty_note_trash", {});
  return res.deletedCount;
}

// Note Templates

export async function listNoteTemplates(): Promise<NoteTemplate[]> {
  return fetchGet<NoteTemplate[]>("list_note_templates");
}

export async function createNoteTemplate(data: Omit<NoteTemplate, "id" | "createdAt" | "updatedAt">): Promise<NoteTemplate> {
  return fetchPost<NoteTemplate>("create_note_template", data);
}

export async function updateNoteTemplate(id: string, data: Partial<Omit<NoteTemplate, "id" | "createdAt" | "updatedAt">>): Promise<NoteTemplate | null> {
  return fetchPost<NoteTemplate | null>("update_note_template", { id, ...data });
}

export async function deleteNoteTemplate(id: string): Promise<boolean> {
  const res = await fetchPost<{ deleted: boolean }>("delete_note_template", { id });
  return res.deleted;
}

// ---------------------------------------------------------------------------
// Content Calendar events
// ---------------------------------------------------------------------------

export async function listCalendarEvents(projectId?: string): Promise<CalendarEvent[]> {
  return fetchGet<CalendarEvent[]>("list_calendar_events", projectId ? { projectId } : undefined);
}

export async function createCalendarEvent(
  data: Omit<CalendarEvent, "id" | "createdAt" | "updatedAt">
): Promise<CalendarEvent> {
  return fetchPost<CalendarEvent>("create_calendar_event", data);
}

export async function updateCalendarEvent(
  id: string,
  data: Partial<Omit<CalendarEvent, "id" | "createdAt" | "updatedAt">>
): Promise<CalendarEvent | null> {
  return fetchPost<CalendarEvent | null>("update_calendar_event", { id, ...data });
}

export async function deleteCalendarEvent(id: string): Promise<boolean> {
  const res = await fetchPost<{ deleted: boolean }>("delete_calendar_event", { id });
  return res.deleted;
}

// ---------------------------------------------------------------------------
// Calendar activities
// ---------------------------------------------------------------------------

export async function listCalendarActivities(): Promise<CalendarActivity[]> {
  return fetchGet<CalendarActivity[]>("list_calendar_activities");
}

export async function createCalendarActivity(data: {
  name: string;
  notes?: string;
}): Promise<CalendarActivity> {
  return fetchPost<CalendarActivity>("create_calendar_activity", data);
}

export async function updateCalendarActivity(
  id: string,
  data: Partial<Pick<CalendarActivity, "name" | "notes">>
): Promise<CalendarActivity | null> {
  return fetchPost<CalendarActivity | null>("update_calendar_activity", { id, ...data });
}

export async function deleteCalendarActivity(id: string): Promise<boolean> {
  const res = await fetchPost<{ deleted: boolean }>("delete_calendar_activity", { id });
  return res.deleted;
}

// ---------------------------------------------------------------------------
// Content Calendar streams
// ---------------------------------------------------------------------------

export async function listStreams(projectId?: string): Promise<CalendarStream[]> {
  return fetchGet<CalendarStream[]>("list_calendar_streams", projectId ? { projectId } : undefined);
}

export async function createStream(data: {
  projectId: string;
  name: string;
  color?: string;
  texture?: CalendarStream["texture"];
  sortOrder?: number;
}): Promise<CalendarStream> {
  return fetchPost<CalendarStream>("create_calendar_stream", data);
}

export async function updateStream(
  id: string,
  data: Partial<Pick<CalendarStream, "name" | "color" | "texture" | "sortOrder">>
): Promise<CalendarStream | null> {
  return fetchPost<CalendarStream | null>("update_calendar_stream", { id, ...data });
}

export async function deleteStream(id: string): Promise<boolean> {
  const res = await fetchPost<{ deleted: boolean }>("delete_calendar_stream", { id });
  return res.deleted;
}

// ---------------------------------------------------------------------------
// Whiteboards
// ---------------------------------------------------------------------------

export async function listWhiteboards(): Promise<WhiteboardSummary[]> {
  return fetchGet<WhiteboardSummary[]>("list_whiteboards");
}

export async function getWhiteboard(id: string): Promise<Whiteboard | null> {
  return fetchGet<Whiteboard | null>("get_whiteboard", { id });
}

export async function createWhiteboard(
  data: { name: string; createdBy: string }
): Promise<Whiteboard> {
  return fetchPost<Whiteboard>("create_whiteboard", data);
}

export async function updateWhiteboard(
  id: string,
  data: Partial<Pick<Whiteboard, "name" | "scene">>
): Promise<Whiteboard | null> {
  return fetchPost<Whiteboard | null>("update_whiteboard", { id, ...data });
}

export async function deleteWhiteboard(id: string): Promise<boolean> {
  const res = await fetchPost<{ deleted: boolean }>("delete_whiteboard", { id });
  return res.deleted;
}

// ---------------------------------------------------------------------------
// User Settings
// ---------------------------------------------------------------------------

export async function getUserSettings(email: string): Promise<UserSettings | null> {
  return fetchGet<UserSettings | null>("get_user_settings", { email });
}

export async function saveUserSettings(
  email: string,
  data: Partial<UserSettings>
): Promise<void> {
  await fetchPost("save_user_settings", { email, ...data });
}

// ---------------------------------------------------------------------------
// Seeding (no-op on client - happens server-side automatically)
// ---------------------------------------------------------------------------

export async function seedDemoData(): Promise<void> {
  // No-op: database initialization and seeding happens server-side
  // when the first pm-store function is called via the API route.
}

export const ensureInit = seedDemoData;
