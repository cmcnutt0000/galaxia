/**
 * PM data store - Turso (libSQL) backed.
 *
 * All data is shared across team members via the Turso database.
 * JSON arrays (assignees, labels, tags, etc.) are stored as TEXT columns.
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
  TaskPriority,
  TaskStateGroup,
  TaskOutput,
} from "@/types/pm";
import { normalizeEffectiveDates, STREAM_TEXTURES } from "@/types/pm";
import { safeVariant, safeShapeColor, safeColor } from "@/lib/avatar";
import type { InValue } from "@libsql/client";
import { getDb, migrate, seed } from "@/lib/db";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// The update builders below interpolate column names into SQL. Those names can
// come from a request-body object key, so a key like `name = (SELECT …)--` would
// be an injection. Values are always parameterized (?), so only the column name
// needs guarding: reject anything that isn't a plain snake_case identifier.
function safeCol(col: string): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(col)) {
    throw new Error(`Illegal column name: ${col}`);
  }
  return col;
}

function generateId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function now(): string {
  return new Date().toISOString();
}

function parseJson<T>(val: unknown, fallback: T): T {
  if (typeof val !== "string") return fallback;
  try { return JSON.parse(val); } catch { return fallback; }
}

let _initPromise: Promise<void> | null = null;

/** Ensure schema + seed data exist. Uses a promise lock to prevent concurrent init. */
export async function ensureInit(): Promise<void> {
  if (_initPromise) return _initPromise;
  _initPromise = (async () => {
    await migrate();
    await seed();
  })();
  return _initPromise;
}

// Alias for backward compat
export const seedDemoData = ensureInit;

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

export async function listProjects(): Promise<PMProject[]> {
  await ensureInit();
  const db = getDb();
  const { rows } = await db.execute({ sql: "SELECT * FROM projects ORDER BY name", args: [] });
  return rows.map((r: Record<string, unknown>) => ({
    id: r.id as string,
    name: r.name as string,
    identifier: r.identifier as string,
    color: r.color as string,
    leads: parseJson(r.leads, []),
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
  }));
}

export async function getProject(id: string): Promise<PMProject | null> {
  await ensureInit();
  const db = getDb();
  const { rows } = await db.execute({ sql: "SELECT * FROM projects WHERE id = ?", args: [id] });
  if (rows.length === 0) return null;
  const r = rows[0] as Record<string, unknown>;
  return { id: r.id as string, name: r.name as string, identifier: r.identifier as string, color: r.color as string, leads: parseJson(r.leads, []), createdAt: r.created_at as string, updatedAt: r.updated_at as string };
}

export async function createProject(data: Pick<PMProject, "name" | "identifier" | "color"> & { leads?: string[] }): Promise<PMProject> {
  await ensureInit();
  const db = getDb();
  const id = generateId();
  const ts = now();
  await db.execute({ sql: "INSERT INTO projects (id, name, identifier, color, leads, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)", args: [id, data.name, data.identifier, data.color, JSON.stringify(data.leads || []), ts, ts] });
  return { id, name: data.name, identifier: data.identifier, color: data.color, leads: data.leads || [], createdAt: ts, updatedAt: ts };
}

export async function updateProject(id: string, data: Partial<Pick<PMProject, "name" | "identifier" | "color" | "leads">>): Promise<PMProject | null> {
  await ensureInit();
  const db = getDb();
  const sets: string[] = [];
  const args: InValue[] = [];
  if (data.name !== undefined) { sets.push("name = ?"); args.push(data.name); }
  if (data.identifier !== undefined) { sets.push("identifier = ?"); args.push(data.identifier); }
  if (data.color !== undefined) { sets.push("color = ?"); args.push(data.color); }
  if (data.leads !== undefined) { sets.push("leads = ?"); args.push(JSON.stringify(data.leads)); }
  sets.push("version = version + 1"); sets.push("updated_at = ?"); args.push(now());
  args.push(id);
  await db.execute({ sql: `UPDATE projects SET ${sets.join(", ")} WHERE id = ?`, args });
  return getProject(id);
}

export async function deleteProject(id: string): Promise<boolean> {
  await ensureInit();
  const db = getDb();
  await db.batch([
    { sql: "DELETE FROM tasks WHERE project_id = ?", args: [id] },
    { sql: "DELETE FROM wiki_pages WHERE project_id = ?", args: [id] },
    { sql: "DELETE FROM projects WHERE id = ?", args: [id] },
  ]);
  return true;
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

function rowToTask(r: Record<string, unknown>): PMTask {
  return {
    id: r.id as string, projectId: r.project_id as string, name: r.name as string,
    description: r.description as string, priority: r.priority as TaskPriority,
    stateGroup: r.state_group as TaskStateGroup, stateName: r.state_name as string,
    assignees: parseJson(r.assignees, []), output: parseJson(r.output, []),
    labels: parseJson(r.labels, []), cohort: (r.cohort as string) || "",
    effectiveDates: normalizeEffectiveDates(parseJson(r.effective_dates, [])),
    links: parseJson(r.links, []),
    startDate: (r.start_date as string) || null,
    targetDate: (r.target_date as string) || null, parentId: (r.parent_id as string) || null,
    dependencies: parseJson(r.dependencies, []), progress: Number(r.progress),
    createdAt: r.created_at as string, updatedAt: r.updated_at as string,
  };
}

export async function listTasks(projectId?: string): Promise<PMTask[]> {
  await ensureInit();
  const db = getDb();
  const sql = projectId
    ? "SELECT * FROM tasks WHERE project_id = ? ORDER BY created_at DESC"
    : "SELECT * FROM tasks ORDER BY created_at DESC";
  const args = projectId ? [projectId] : [];
  const { rows } = await db.execute({ sql, args });
  return rows.map((r) => rowToTask(r as Record<string, unknown>));
}

export async function searchTasks(query?: {
  namePattern?: string;
  outputType?: string;
  stateGroup?: string;
  projectId?: string;
}): Promise<PMTask[]> {
  await ensureInit();
  const allTasks = await listTasks(query?.projectId);
  return allTasks.filter((t) => {
    if (query?.namePattern && !t.name.toLowerCase().includes(query.namePattern.toLowerCase())) return false;
    if (query?.outputType && !t.output.includes(query.outputType as TaskOutput)) return false;
    if (query?.stateGroup && t.stateGroup !== query.stateGroup) return false;
    return true;
  });
}

export async function getTask(id: string): Promise<PMTask | null> {
  await ensureInit();
  const db = getDb();
  const { rows } = await db.execute({ sql: "SELECT * FROM tasks WHERE id = ?", args: [id] });
  return rows.length > 0 ? rowToTask(rows[0] as Record<string, unknown>) : null;
}

export async function createTask(data: Omit<PMTask, "id" | "createdAt" | "updatedAt">): Promise<PMTask> {
  await ensureInit();
  const db = getDb();
  const id = generateId();
  const ts = now();
  await db.execute({
    sql: `INSERT INTO tasks (id, project_id, name, description, priority, state_group, state_name, assignees, output, labels, cohort, effective_dates, links, start_date, target_date, parent_id, dependencies, progress, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [id, data.projectId, data.name, data.description, data.priority, data.stateGroup, data.stateName, JSON.stringify(data.assignees), JSON.stringify(data.output), JSON.stringify(data.labels), data.cohort ?? "", JSON.stringify(data.effectiveDates ?? []), JSON.stringify(data.links ?? []), data.startDate, data.targetDate, data.parentId, JSON.stringify(data.dependencies), data.progress, ts, ts],
  });
  return { ...data, id, createdAt: ts, updatedAt: ts };
}

export async function updateTask(id: string, data: Partial<Omit<PMTask, "id" | "createdAt" | "updatedAt">>): Promise<PMTask | null> {
  await ensureInit();
  const db = getDb();
  const sets: string[] = [];
  const args: InValue[] = [];
  const fieldMap: Record<string, string> = { projectId: "project_id", stateGroup: "state_group", stateName: "state_name", startDate: "start_date", targetDate: "target_date", parentId: "parent_id", effectiveDates: "effective_dates" };
  const jsonFields = new Set(["assignees", "output", "labels", "dependencies", "links", "effectiveDates"]);

  for (const [key, value] of Object.entries(data)) {
    const col = fieldMap[key] || key;
    sets.push(`${safeCol(col)} = ?`);
    args.push(jsonFields.has(key) ? JSON.stringify(value) : value as InValue);
  }
  sets.push("version = version + 1"); sets.push("updated_at = ?"); args.push(now());
  args.push(id);
  await db.execute({ sql: `UPDATE tasks SET ${sets.join(", ")} WHERE id = ?`, args });
  return getTask(id);
}

export async function deleteTask(id: string): Promise<boolean> {
  await ensureInit();
  const db = getDb();
  await db.execute({ sql: "DELETE FROM tasks WHERE id = ?", args: [id] });
  return true;
}

// ---------------------------------------------------------------------------
// Wiki Pages
// ---------------------------------------------------------------------------

function rowToPage(r: Record<string, unknown>): WikiPage {
  return {
    id: r.id as string, projectId: (r.project_id as string) || null, title: r.title as string,
    content: r.content as string, parentId: (r.parent_id as string) || null,
    sortOrder: Number(r.sort_order), createdBy: r.created_by as string, updatedBy: r.updated_by as string,
    deletedAt: (r.deleted_at as string) || null,
    createdAt: r.created_at as string, updatedAt: r.updated_at as string,
  };
}

export async function listWikiPages(projectId?: string | null): Promise<WikiPage[]> {
  await ensureInit();
  const db = getDb();
  let sql = "SELECT * FROM wiki_pages WHERE deleted_at IS NULL";
  const args: InValue[] = [];
  if (projectId !== undefined && projectId !== null) { sql += " AND project_id = ?"; args.push(projectId); }
  sql += " ORDER BY sort_order, title";
  const { rows } = await db.execute({ sql, args });
  return rows.map((r) => rowToPage(r as Record<string, unknown>));
}

export async function listTrashedWikiPages(): Promise<WikiPage[]> {
  await ensureInit();
  const db = getDb();
  const { rows } = await db.execute({ sql: "SELECT * FROM wiki_pages WHERE deleted_at IS NOT NULL", args: [] });
  return rows.map((r) => rowToPage(r as Record<string, unknown>));
}

export async function getWikiPage(id: string): Promise<WikiPage | null> {
  await ensureInit();
  const db = getDb();
  const { rows } = await db.execute({ sql: "SELECT * FROM wiki_pages WHERE id = ?", args: [id] });
  return rows.length > 0 ? rowToPage(rows[0] as Record<string, unknown>) : null;
}

export async function createWikiPage(data: Omit<WikiPage, "id" | "createdAt" | "updatedAt">): Promise<WikiPage> {
  await ensureInit();
  const db = getDb();
  const id = generateId();
  const ts = now();
  await db.execute({
    sql: "INSERT INTO wiki_pages (id, project_id, title, content, parent_id, sort_order, created_by, updated_by, deleted_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    args: [id, data.projectId, data.title, data.content, data.parentId, data.sortOrder, data.createdBy, data.updatedBy, data.deletedAt || null, ts, ts],
  });
  return { ...data, id, createdAt: ts, updatedAt: ts };
}

export async function updateWikiPage(id: string, data: Partial<Omit<WikiPage, "id" | "createdAt" | "updatedAt">>): Promise<WikiPage | null> {
  await ensureInit();
  const db = getDb();
  const sets: string[] = [];
  const args: InValue[] = [];
  const fieldMap: Record<string, string> = { projectId: "project_id", parentId: "parent_id", sortOrder: "sort_order", createdBy: "created_by", updatedBy: "updated_by", deletedAt: "deleted_at" };
  for (const [key, value] of Object.entries(data)) {
    sets.push(`${fieldMap[key] || key} = ?`); args.push(value as InValue);
  }
  sets.push("version = version + 1"); sets.push("updated_at = ?"); args.push(now());
  args.push(id);
  await db.execute({ sql: `UPDATE wiki_pages SET ${sets.join(", ")} WHERE id = ?`, args });
  return getWikiPage(id);
}

export async function deleteWikiPage(id: string): Promise<boolean> {
  await ensureInit();
  const db = getDb();
  await db.execute({ sql: "UPDATE wiki_pages SET deleted_at = ? WHERE id = ?", args: [now(), id] });
  return true;
}

export async function restoreWikiPage(id: string): Promise<boolean> {
  await ensureInit();
  const db = getDb();
  await db.execute({ sql: "UPDATE wiki_pages SET deleted_at = NULL WHERE id = ?", args: [id] });
  return true;
}

export async function permanentlyDeleteWikiPage(id: string): Promise<boolean> {
  await ensureInit();
  const db = getDb();
  await db.execute({ sql: "DELETE FROM wiki_pages WHERE id = ?", args: [id] });
  return true;
}

export async function emptyWikiTrash(): Promise<number> {
  await ensureInit();
  const db = getDb();
  const { rowsAffected } = await db.execute({ sql: "DELETE FROM wiki_pages WHERE deleted_at IS NOT NULL", args: [] });
  return rowsAffected;
}

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------

function rowToMember(r: Record<string, unknown>): PMMember {
  return {
    id: r.id as string,
    name: r.name as string,
    email: r.email as string,
    avatarUrl: (r.avatar_url as string) || undefined,
    avatarVariant: Number(r.avatar_variant) || 0,
    avatarShapeColor: (r.avatar_shape_color as string) || "",
    avatarColor: (r.avatar_color as string) || "",
  };
}

export async function listMembers(): Promise<PMMember[]> {
  await ensureInit();
  const db = getDb();
  const { rows } = await db.execute({ sql: "SELECT * FROM members ORDER BY name", args: [] });
  return rows.map((r) => rowToMember(r as Record<string, unknown>));
}

export async function getMember(id: string): Promise<PMMember | null> {
  await ensureInit();
  const db = getDb();
  const { rows } = await db.execute({ sql: "SELECT * FROM members WHERE id = ?", args: [id] });
  return rows.length > 0 ? rowToMember(rows[0] as Record<string, unknown>) : null;
}

export async function upsertMember(data: { name: string; email: string; avatarUrl?: string }): Promise<PMMember> {
  await ensureInit();
  const db = getDb();
  const id = generateId();
  // Deliberately does not touch the avatar_* choice columns - this runs on
  // every sign-in, and a Google profile refresh must not undo someone's pick.
  await db.execute({
    sql: `INSERT INTO members (id, name, email, avatar_url) VALUES (?, ?, ?, ?)
          ON CONFLICT(email) DO UPDATE SET name = excluded.name, avatar_url = excluded.avatar_url`,
    args: [id, data.name, data.email, data.avatarUrl || null],
  });
  // Return the actual row (may have pre-existing id)
  const { rows } = await db.execute({ sql: "SELECT * FROM members WHERE LOWER(email) = LOWER(?)", args: [data.email] });
  return rowToMember(rows[0] as Record<string, unknown>);
}

/**
 * Save the avatar someone picked. Keyed by email rather than id because the
 * caller is the signed-in user, and the session carries an email, not a member
 * id. Every value is validated here, not just in the picker - they end up in a
 * URL other people's browsers load.
 */
export async function setMemberAvatar(
  email: string,
  choice: { variant?: number; shapeColor?: string; color?: string }
): Promise<PMMember | null> {
  await ensureInit();
  const db = getDb();
  await db.execute({
    sql: "UPDATE members SET avatar_variant = ?, avatar_shape_color = ?, avatar_color = ? WHERE LOWER(email) = LOWER(?)",
    args: [safeVariant(choice.variant), safeShapeColor(choice.shapeColor), safeColor(choice.color), email],
  });
  const { rows } = await db.execute({
    sql: "SELECT * FROM members WHERE LOWER(email) = LOWER(?)",
    args: [email],
  });
  return rows.length > 0 ? rowToMember(rows[0] as Record<string, unknown>) : null;
}

export async function deleteMember(id: string): Promise<boolean> {
  await ensureInit();
  const db = getDb();
  await db.execute({ sql: "DELETE FROM members WHERE id = ?", args: [id] });
  return true;
}

// ---------------------------------------------------------------------------
// Newsletters
// ---------------------------------------------------------------------------

function rowToNewsletter(r: Record<string, unknown>): Newsletter {
  return {
    id: r.id as string, subject: r.subject as string, preheader: r.preheader as string,
    status: r.status as Newsletter["status"], sections: parseJson(r.sections, []),
    scheduledAt: (r.scheduled_at as string) || null, sentAt: (r.sent_at as string) || null,
    createdBy: r.created_by as string, createdAt: r.created_at as string, updatedAt: r.updated_at as string,
  };
}

export async function listNewsletters(): Promise<Newsletter[]> {
  await ensureInit();
  const db = getDb();
  const { rows } = await db.execute({ sql: "SELECT * FROM newsletters ORDER BY updated_at DESC", args: [] });
  return rows.map((r) => rowToNewsletter(r as Record<string, unknown>));
}

export async function getNewsletter(id: string): Promise<Newsletter | null> {
  await ensureInit();
  const db = getDb();
  const { rows } = await db.execute({ sql: "SELECT * FROM newsletters WHERE id = ?", args: [id] });
  return rows.length > 0 ? rowToNewsletter(rows[0] as Record<string, unknown>) : null;
}

export async function createNewsletter(data: Pick<Newsletter, "subject" | "preheader" | "createdBy">): Promise<Newsletter> {
  await ensureInit();
  const db = getDb();
  const id = generateId();
  const ts = now();
  await db.execute({ sql: "INSERT INTO newsletters (id, subject, preheader, status, sections, created_by, created_at, updated_at) VALUES (?, ?, ?, 'draft', '[]', ?, ?, ?)", args: [id, data.subject, data.preheader, data.createdBy, ts, ts] });
  return { id, subject: data.subject, preheader: data.preheader, status: "draft", sections: [], scheduledAt: null, sentAt: null, createdBy: data.createdBy, createdAt: ts, updatedAt: ts };
}

export async function updateNewsletter(id: string, data: Partial<Omit<Newsletter, "id" | "createdAt" | "updatedAt">>): Promise<Newsletter | null> {
  await ensureInit();
  const db = getDb();
  const sets: string[] = [];
  const args: InValue[] = [];
  const fieldMap: Record<string, string> = { createdBy: "created_by", scheduledAt: "scheduled_at", sentAt: "sent_at" };
  for (const [key, value] of Object.entries(data)) {
    const col = fieldMap[key] || key;
    sets.push(`${safeCol(col)} = ?`);
    args.push(key === "sections" ? JSON.stringify(value) : value as InValue);
  }
  sets.push("version = version + 1"); sets.push("updated_at = ?"); args.push(now());
  args.push(id);
  await db.execute({ sql: `UPDATE newsletters SET ${sets.join(", ")} WHERE id = ?`, args });
  return getNewsletter(id);
}

export async function deleteNewsletter(id: string): Promise<boolean> {
  await ensureInit();
  const db = getDb();
  await db.execute({ sql: "DELETE FROM newsletters WHERE id = ?", args: [id] });
  return true;
}

/**
 * Atomically modify newsletter sections with optimistic locking.
 * Reads current version, applies the transform, writes back with version check.
 * Retries once on conflict (another user modified between read and write).
 */
async function modifyNewsletterSections(
  newsletterId: string,
  transform: (sections: NewsletterSection[]) => NewsletterSection[],
): Promise<Newsletter | null> {
  await ensureInit();
  const db = getDb();

  for (let attempt = 0; attempt < 2; attempt++) {
    const nl = await getNewsletter(newsletterId);
    if (!nl) return null;

    // Read current version
    const { rows } = await db.execute({
      sql: "SELECT version FROM newsletters WHERE id = ?",
      args: [newsletterId],
    });
    const currentVersion = Number((rows[0] as Record<string, unknown>)?.version ?? 1);

    const newSections = transform(nl.sections);
    const ts = now();

    // Write back with version check - fails if another user modified between read and write
    const { rowsAffected } = await db.execute({
      sql: "UPDATE newsletters SET sections = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?",
      args: [JSON.stringify(newSections), ts, newsletterId, currentVersion],
    });

    if (rowsAffected > 0) {
      return getNewsletter(newsletterId);
    }
    // Version mismatch - retry with fresh data
  }
  // Both attempts failed - return current state
  return getNewsletter(newsletterId);
}

export async function addNewsletterSection(newsletterId: string, section: Omit<NewsletterSection, "id">): Promise<Newsletter | null> {
  const newSection = { ...section, id: generateId() };
  return modifyNewsletterSections(newsletterId, (sections) => [...sections, newSection]);
}

export async function updateNewsletterSection(newsletterId: string, sectionId: string, data: Partial<Omit<NewsletterSection, "id">>): Promise<Newsletter | null> {
  return modifyNewsletterSections(newsletterId, (sections) =>
    sections.map((s) => (s.id === sectionId ? { ...s, ...data } : s)),
  );
}

export async function removeNewsletterSection(newsletterId: string, sectionId: string): Promise<Newsletter | null> {
  return modifyNewsletterSections(newsletterId, (sections) =>
    sections.filter((s) => s.id !== sectionId),
  );
}

export async function reorderNewsletterSections(newsletterId: string, sectionIds: string[]): Promise<Newsletter | null> {
  return modifyNewsletterSections(newsletterId, (sections) => {
    const map = new Map(sections.map((s) => [s.id, s]));
    const reordered: NewsletterSection[] = [];
    for (let i = 0; i < sectionIds.length; i++) {
      const s = map.get(sectionIds[i]);
      if (s) reordered.push({ ...s, sortOrder: i });
    }
    return reordered;
  });
}

// ---------------------------------------------------------------------------
// Ideas (newsletter + social)
// ---------------------------------------------------------------------------

export interface NewsletterIdea {
  id: string;
  text: string;
  /** Optional URL attached to the item (e.g. the published article, PR, or doc). */
  link: string | null;
  /** Where the item came from - e.g. "Task: Launch page", "PR #42". null if added by hand. */
  source: string | null;
  createdAt: string;
}

/** A titled snapshot of the newsletter queue at the moment it was marked sent. */
export interface NewsletterArchive {
  id: string;
  title: string;
  items: NewsletterIdea[];
  sentBy: string;
  createdAt: string;
}

function rowToIdea(r: Record<string, unknown>): NewsletterIdea {
  return {
    id: r.id as string,
    text: r.text as string,
    link: (r.link as string) || null,
    source: (r.source as string) || null,
    createdAt: r.created_at as string,
  };
}

async function listIdeas(type: string): Promise<NewsletterIdea[]> {
  await ensureInit();
  const db = getDb();
  const { rows } = await db.execute({ sql: "SELECT * FROM ideas WHERE type = ? ORDER BY created_at DESC", args: [type] });
  return rows.map((r) => rowToIdea(r as Record<string, unknown>));
}

async function addIdea(type: string, text: string, link?: string | null, source?: string | null): Promise<NewsletterIdea> {
  await ensureInit();
  const db = getDb();
  const id = generateId();
  const ts = now();
  await db.execute({
    sql: "INSERT INTO ideas (id, type, text, link, source, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    args: [id, type, text, link || null, source || null, ts],
  });
  return { id, text, link: link || null, source: source || null, createdAt: ts };
}

async function deleteIdea(id: string): Promise<boolean> {
  await ensureInit();
  const db = getDb();
  await db.execute({ sql: "DELETE FROM ideas WHERE id = ?", args: [id] });
  return true;
}

export const listNewsletterIdeas = () => listIdeas("newsletter");
export const addNewsletterIdea = (text: string, link?: string | null, source?: string | null) =>
  addIdea("newsletter", text, link, source);
export const deleteNewsletterIdea = (id: string) => deleteIdea(id);

// ── Newsletter archives ──

function rowToArchive(r: Record<string, unknown>): NewsletterArchive {
  return {
    id: r.id as string,
    title: r.title as string,
    items: parseJson(r.items, [] as NewsletterIdea[]),
    sentBy: (r.sent_by as string) || "",
    createdAt: r.created_at as string,
  };
}

export async function listNewsletterArchives(): Promise<NewsletterArchive[]> {
  await ensureInit();
  const db = getDb();
  const { rows } = await db.execute({ sql: "SELECT * FROM newsletter_archives ORDER BY created_at DESC", args: [] });
  return rows.map((r) => rowToArchive(r as Record<string, unknown>));
}

/**
 * Snapshot the current newsletter queue into a titled archive, then clear the
 * queue so the next newsletter starts empty. Returns the created archive, or
 * null if the queue was empty (nothing to archive).
 */
export async function archiveNewsletterQueue(title: string, sentBy: string): Promise<NewsletterArchive | null> {
  await ensureInit();
  const db = getDb();
  const items = await listNewsletterIdeas();
  if (items.length === 0) return null;
  const id = generateId();
  const ts = now();
  await db.execute({
    sql: "INSERT INTO newsletter_archives (id, title, items, sent_by, created_at) VALUES (?, ?, ?, ?, ?)",
    args: [id, title, JSON.stringify(items), sentBy, ts],
  });
  await db.execute({ sql: "DELETE FROM ideas WHERE type = 'newsletter'", args: [] });
  return { id, title, items, sentBy, createdAt: ts };
}

export async function deleteNewsletterArchive(id: string): Promise<boolean> {
  await ensureInit();
  const db = getDb();
  await db.execute({ sql: "DELETE FROM newsletter_archives WHERE id = ?", args: [id] });
  return true;
}

// ---------------------------------------------------------------------------
// CRM Contacts
// ---------------------------------------------------------------------------

function rowToContact(r: Record<string, unknown>): CRMContact {
  return {
    id: r.id as string, name: r.name as string, organization: r.organization as string,
    role: r.role as string, email: r.email as string, phone: r.phone as string,
    type: r.type as CRMContact["type"], aliases: parseJson(r.aliases, []), projectIds: parseJson(r.project_ids, []),
    state: (r.state as string) || "", cohort: (r.cohort as string) || "",
    lastContactBy: (r.last_contact_by as string) || null,
    lastContactDate: (r.last_contact_date as string) || null,
    notes: r.notes as string, createdAt: r.created_at as string, updatedAt: r.updated_at as string,
  };
}

export async function listContacts(): Promise<CRMContact[]> {
  await ensureInit();
  const db = getDb();
  const { rows } = await db.execute({ sql: "SELECT * FROM contacts ORDER BY name", args: [] });
  return rows.map((r) => rowToContact(r as Record<string, unknown>));
}

export async function getContact(id: string): Promise<CRMContact | null> {
  await ensureInit();
  const db = getDb();
  const { rows } = await db.execute({ sql: "SELECT * FROM contacts WHERE id = ?", args: [id] });
  return rows.length > 0 ? rowToContact(rows[0] as Record<string, unknown>) : null;
}

export async function createContact(data: Omit<CRMContact, "id" | "createdAt" | "updatedAt">): Promise<CRMContact> {
  await ensureInit();
  const db = getDb();
  const id = generateId();
  const ts = now();
  await db.execute({
    sql: "INSERT INTO contacts (id, name, organization, role, email, phone, type, aliases, project_ids, state, cohort, last_contact_by, last_contact_date, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    args: [id, data.name, data.organization, data.role, data.email, data.phone, data.type, JSON.stringify(data.aliases), JSON.stringify(data.projectIds), data.state, data.cohort, data.lastContactBy, data.lastContactDate, data.notes, ts, ts],
  });
  return { ...data, id, createdAt: ts, updatedAt: ts };
}

export async function updateContact(id: string, data: Partial<Omit<CRMContact, "id" | "createdAt" | "updatedAt">>): Promise<CRMContact | null> {
  await ensureInit();
  const db = getDb();
  const sets: string[] = [];
  const args: InValue[] = [];
  const fieldMap: Record<string, string> = { projectIds: "project_ids", lastContactBy: "last_contact_by", lastContactDate: "last_contact_date" };
  const jsonFields = new Set(["projectIds", "aliases"]);
  for (const [key, value] of Object.entries(data)) {
    sets.push(`${fieldMap[key] || key} = ?`);
    args.push(jsonFields.has(key) ? JSON.stringify(value) : value as InValue);
  }
  sets.push("version = version + 1"); sets.push("updated_at = ?"); args.push(now());
  args.push(id);
  await db.execute({ sql: `UPDATE contacts SET ${sets.join(", ")} WHERE id = ?`, args });
  return getContact(id);
}

export async function deleteContact(id: string): Promise<boolean> {
  await ensureInit();
  const db = getDb();
  await db.execute({ sql: "DELETE FROM contacts WHERE id = ?", args: [id] });
  return true;
}

// --- Contact suggestion rejections (Gmail sync) ---

/** Emails the user has dismissed from the Gmail sync - never suggest these again. */
export async function listContactRejections(): Promise<string[]> {
  await ensureInit();
  const db = getDb();
  const { rows } = await db.execute({ sql: "SELECT email FROM contact_rejections", args: [] });
  return rows.map((r) => String((r as Record<string, unknown>).email));
}

/** Record one or more rejected emails (idempotent - duplicates are ignored). */
export async function addContactRejections(emails: string[], rejectedBy = ""): Promise<number> {
  await ensureInit();
  const db = getDb();
  const ts = now();
  let added = 0;
  for (const raw of emails) {
    const email = raw.trim().toLowerCase();
    if (!email) continue;
    await db.execute({
      sql: "INSERT OR IGNORE INTO contact_rejections (email, rejected_by, rejected_at) VALUES (?, ?, ?)",
      args: [email, rejectedBy, ts],
    });
    added++;
  }
  return added;
}

// --- Per-domain enrichment rules (Gmail sync) ---

export async function listDomainRules(): Promise<ContactDomainRule[]> {
  await ensureInit();
  const db = getDb();
  const { rows } = await db.execute({ sql: "SELECT * FROM contact_domain_rules", args: [] });
  return rows.map((row) => {
    const r = row as Record<string, unknown>;
    return {
      domain: String(r.domain),
      organization: r.organization != null ? String(r.organization) : null,
      type: r.type != null ? (String(r.type) as ContactDomainRule["type"]) : null,
      projectIds: r.project_ids != null ? parseJson(r.project_ids, [] as string[]) : null,
      state: r.state != null ? String(r.state) : null,
      cohort: r.cohort != null ? String(r.cohort) : null,
    };
  });
}

/**
 * Create or update a domain rule. Null fields are left untouched on an existing
 * rule (COALESCE merge), so org/type/projects/state/cohort can be set
 * independently across calls.
 */
export async function upsertDomainRule(rule: ContactDomainRule, updatedBy = ""): Promise<ContactDomainRule> {
  await ensureInit();
  const db = getDb();
  const domain = rule.domain.trim().toLowerCase();
  const projectIdsJson = rule.projectIds != null ? JSON.stringify(rule.projectIds) : null;
  await db.execute({
    sql: `INSERT INTO contact_domain_rules (domain, organization, type, project_ids, state, cohort, updated_by, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(domain) DO UPDATE SET
            organization = COALESCE(excluded.organization, contact_domain_rules.organization),
            type = COALESCE(excluded.type, contact_domain_rules.type),
            project_ids = COALESCE(excluded.project_ids, contact_domain_rules.project_ids),
            state = COALESCE(excluded.state, contact_domain_rules.state),
            cohort = COALESCE(excluded.cohort, contact_domain_rules.cohort),
            updated_by = excluded.updated_by,
            updated_at = excluded.updated_at`,
    args: [domain, rule.organization, rule.type, projectIdsJson, rule.state, rule.cohort, updatedBy, now()],
  });
  return { domain, organization: rule.organization, type: rule.type, projectIds: rule.projectIds, state: rule.state, cohort: rule.cohort };
}

// ---------------------------------------------------------------------------
// Email templates (CRM follow-up drafter)
// ---------------------------------------------------------------------------

function rowToEmailTemplate(r: Record<string, unknown>): EmailTemplate {
  return {
    id: r.id as string,
    name: (r.name as string) || "",
    category: (r.category as string) || "",
    subject: (r.subject as string) || "",
    body: (r.body as string) || "",
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
  };
}

export async function listEmailTemplates(): Promise<EmailTemplate[]> {
  await ensureInit();
  const db = getDb();
  const { rows } = await db.execute({ sql: "SELECT * FROM email_templates ORDER BY name", args: [] });
  return rows.map((r) => rowToEmailTemplate(r as Record<string, unknown>));
}

export async function getEmailTemplate(id: string): Promise<EmailTemplate | null> {
  await ensureInit();
  const db = getDb();
  const { rows } = await db.execute({ sql: "SELECT * FROM email_templates WHERE id = ?", args: [id] });
  return rows.length > 0 ? rowToEmailTemplate(rows[0] as Record<string, unknown>) : null;
}

export async function createEmailTemplate(data: Omit<EmailTemplate, "id" | "createdAt" | "updatedAt">): Promise<EmailTemplate> {
  await ensureInit();
  const db = getDb();
  const id = generateId();
  const ts = now();
  await db.execute({
    sql: "INSERT INTO email_templates (id, name, category, subject, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    args: [id, data.name, data.category, data.subject, data.body, ts, ts],
  });
  return { ...data, id, createdAt: ts, updatedAt: ts };
}

export async function updateEmailTemplate(id: string, data: Partial<Omit<EmailTemplate, "id" | "createdAt" | "updatedAt">>): Promise<EmailTemplate | null> {
  await ensureInit();
  const db = getDb();
  const sets: string[] = [];
  const args: InValue[] = [];
  for (const [key, value] of Object.entries(data)) {
    sets.push(`${safeCol(key)} = ?`);
    args.push(value as InValue);
  }
  if (sets.length === 0) return getEmailTemplate(id);
  sets.push("updated_at = ?"); args.push(now());
  args.push(id);
  await db.execute({ sql: `UPDATE email_templates SET ${sets.join(", ")} WHERE id = ?`, args });
  return getEmailTemplate(id);
}

export async function deleteEmailTemplate(id: string): Promise<boolean> {
  await ensureInit();
  const db = getDb();
  await db.execute({ sql: "DELETE FROM email_templates WHERE id = ?", args: [id] });
  return true;
}

// ---------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------

function rowToNote(r: Record<string, unknown>): Note {
  return {
    id: r.id as string, title: r.title as string, content: r.content as string,
    templateId: (r.template_id as string) || null,
    projectIds: parseJson(r.project_ids, []), attendees: parseJson(r.attendees, []),
    tags: parseJson(r.tags, []), noteDate: (r.note_date as string) || null,
    noteTime: (r.note_time as string) || null, summary: r.summary as string,
    pinned: !!(r.pinned as number),
    createdBy: r.created_by as string,
    createdAt: r.created_at as string, updatedAt: r.updated_at as string,
    version: Number(r.version ?? 1),
  };
}

function rowToTemplate(r: Record<string, unknown>): NoteTemplate {
  return {
    id: r.id as string, name: r.name as string, content: r.content as string,
    defaultTags: parseJson(r.default_tags, []),
    createdAt: r.created_at as string, updatedAt: r.updated_at as string,
  };
}

export async function listNotes(): Promise<Note[]> {
  await ensureInit();
  const db = getDb();
  const { rows } = await db.execute({ sql: "SELECT * FROM notes WHERE deleted_at IS NULL ORDER BY pinned DESC, updated_at DESC", args: [] });
  return rows.map((r) => rowToNote(r as Record<string, unknown>));
}

/**
 * Lightweight list for the Notes sidebar: every field EXCEPT the full body -
 * `content` is truncated to a short preview so the payload stays small (the full
 * 656-note list is ~1.4MB of body text otherwise). Fetch the full note with
 * getNote() when one is opened.
 */
export async function listNoteSummaries(): Promise<Note[]> {
  await ensureInit();
  const db = getDb();
  const { rows } = await db.execute({
    sql: "SELECT id, title, substr(content, 1, 280) AS content, template_id, project_ids, attendees, tags, note_date, note_time, summary, pinned, created_by, created_at, updated_at, version FROM notes WHERE deleted_at IS NULL ORDER BY pinned DESC, updated_at DESC",
    args: [],
  });
  return rows.map((r) => rowToNote(r as Record<string, unknown>));
}

export async function listTrashedNotes(): Promise<Note[]> {
  await ensureInit();
  const db = getDb();
  const { rows } = await db.execute({ sql: "SELECT * FROM notes WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC", args: [] });
  return rows.map((r) => rowToNote(r as Record<string, unknown>));
}

export async function getNote(id: string): Promise<Note | null> {
  await ensureInit();
  const db = getDb();
  const { rows } = await db.execute({ sql: "SELECT * FROM notes WHERE id = ?", args: [id] });
  return rows.length > 0 ? rowToNote(rows[0] as Record<string, unknown>) : null;
}

export async function createNote(data: Omit<Note, "id" | "createdAt" | "updatedAt" | "version">): Promise<Note> {
  await ensureInit();
  const db = getDb();
  const id = generateId();
  const ts = now();
  await db.execute({
    sql: "INSERT INTO notes (id, title, content, template_id, project_ids, attendees, tags, note_date, note_time, summary, pinned, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    args: [id, data.title, data.content, data.templateId, JSON.stringify(data.projectIds), JSON.stringify(data.attendees), JSON.stringify(data.tags), data.noteDate, data.noteTime, data.summary, data.pinned ? 1 : 0, data.createdBy, ts, ts],
  });
  return { ...data, id, createdAt: ts, updatedAt: ts, version: 1 };
}

export async function updateNote(id: string, data: Partial<Omit<Note, "id" | "createdAt" | "updatedAt">>): Promise<Note | null> {
  await ensureInit();
  const db = getDb();
  const sets: string[] = [];
  const args: InValue[] = [];
  const fieldMap: Record<string, string> = { templateId: "template_id", projectIds: "project_ids", noteDate: "note_date", noteTime: "note_time", createdBy: "created_by" };
  const jsonFields = new Set(["projectIds", "attendees", "tags"]);
  const boolFields = new Set(["pinned"]);
  for (const [key, value] of Object.entries(data)) {
    sets.push(`${fieldMap[key] || key} = ?`);
    args.push(boolFields.has(key) ? (value ? 1 : 0) : jsonFields.has(key) ? JSON.stringify(value) : value as InValue);
  }
  sets.push("version = version + 1"); sets.push("updated_at = ?"); args.push(now());
  args.push(id);
  await db.execute({ sql: `UPDATE notes SET ${sets.join(", ")} WHERE id = ?`, args });
  return getNote(id);
}

/**
 * Version-checked note write (optimistic locking, mirrors the newsletter pattern).
 * The UPDATE only applies when the stored version still matches `expectedVersion`.
 * On a version mismatch it returns `{ conflict: true, note: <current server note> }`
 * WITHOUT overwriting, so the caller can warn the user instead of clobbering a
 * concurrent edit. Returns `{ conflict: false, note: null }` if the note is gone.
 */
export async function updateNoteChecked(
  id: string,
  data: Partial<Omit<Note, "id" | "createdAt" | "updatedAt" | "version">>,
  expectedVersion: number,
): Promise<{ note: Note | null; conflict: boolean }> {
  await ensureInit();
  const db = getDb();
  const sets: string[] = [];
  const args: InValue[] = [];
  const fieldMap: Record<string, string> = { templateId: "template_id", projectIds: "project_ids", noteDate: "note_date", noteTime: "note_time", createdBy: "created_by" };
  const jsonFields = new Set(["projectIds", "attendees", "tags"]);
  const boolFields = new Set(["pinned"]);
  for (const [key, value] of Object.entries(data)) {
    sets.push(`${fieldMap[key] || key} = ?`);
    args.push(boolFields.has(key) ? (value ? 1 : 0) : jsonFields.has(key) ? JSON.stringify(value) : value as InValue);
  }
  sets.push("version = version + 1"); sets.push("updated_at = ?"); args.push(now());
  args.push(id); args.push(expectedVersion);
  const { rowsAffected } = await db.execute({
    sql: `UPDATE notes SET ${sets.join(", ")} WHERE id = ? AND version = ?`,
    args,
  });
  const current = await getNote(id);
  if (rowsAffected > 0) return { note: current, conflict: false };
  // No row updated: either the note is gone, or another writer bumped the version.
  return { note: current, conflict: current !== null };
}

export async function deleteNote(id: string): Promise<boolean> {
  await ensureInit();
  const db = getDb();
  await db.execute({ sql: "UPDATE notes SET deleted_at = ? WHERE id = ?", args: [now(), id] });
  return true;
}

export async function restoreNote(id: string): Promise<boolean> {
  await ensureInit();
  const db = getDb();
  await db.execute({ sql: "UPDATE notes SET deleted_at = NULL WHERE id = ?", args: [id] });
  return true;
}

export async function permanentlyDeleteNote(id: string): Promise<boolean> {
  await ensureInit();
  const db = getDb();
  await db.execute({ sql: "DELETE FROM notes WHERE id = ?", args: [id] });
  return true;
}

export async function emptyNoteTrash(): Promise<number> {
  await ensureInit();
  const db = getDb();
  const { rowsAffected } = await db.execute({ sql: "DELETE FROM notes WHERE deleted_at IS NOT NULL", args: [] });
  return rowsAffected;
}

// Note Templates

export async function listNoteTemplates(): Promise<NoteTemplate[]> {
  await ensureInit();
  const db = getDb();
  const { rows } = await db.execute({ sql: "SELECT * FROM note_templates ORDER BY name", args: [] });
  return rows.map((r) => rowToTemplate(r as Record<string, unknown>));
}

export async function createNoteTemplate(data: Omit<NoteTemplate, "id" | "createdAt" | "updatedAt">): Promise<NoteTemplate> {
  await ensureInit();
  const db = getDb();
  const id = generateId();
  const ts = now();
  await db.execute({
    sql: "INSERT INTO note_templates (id, name, content, default_tags, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    args: [id, data.name, data.content, JSON.stringify(data.defaultTags), ts, ts],
  });
  return { ...data, id, createdAt: ts, updatedAt: ts };
}

export async function updateNoteTemplate(id: string, data: Partial<Omit<NoteTemplate, "id" | "createdAt" | "updatedAt">>): Promise<NoteTemplate | null> {
  await ensureInit();
  const db = getDb();
  const sets: string[] = [];
  const args: InValue[] = [];
  const fieldMap: Record<string, string> = { defaultTags: "default_tags" };
  for (const [key, value] of Object.entries(data)) {
    sets.push(`${fieldMap[key] || key} = ?`);
    args.push(key === "defaultTags" ? JSON.stringify(value) : value as InValue);
  }
  sets.push("version = version + 1"); sets.push("updated_at = ?"); args.push(now());
  args.push(id);
  await db.execute({ sql: `UPDATE note_templates SET ${sets.join(", ")} WHERE id = ?`, args });
  const { rows } = await db.execute({ sql: "SELECT * FROM note_templates WHERE id = ?", args: [id] });
  return rows.length > 0 ? rowToTemplate(rows[0] as Record<string, unknown>) : null;
}

export async function deleteNoteTemplate(id: string): Promise<boolean> {
  await ensureInit();
  const db = getDb();
  await db.execute({ sql: "DELETE FROM note_templates WHERE id = ?", args: [id] });
  return true;
}

// ---------------------------------------------------------------------------
// Whiteboards (Excalidraw canvases)
// ---------------------------------------------------------------------------

function rowToWhiteboard(r: Record<string, unknown>): Whiteboard {
  return {
    id: r.id as string,
    name: r.name as string,
    scene: (r.scene as string) || "{}",
    createdBy: (r.created_by as string) || "",
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
    version: (r.version as number) ?? 1,
  };
}

/** Board list - omits the (potentially large) scene blob for a lean sidebar. */
export async function listWhiteboards(): Promise<WhiteboardSummary[]> {
  await ensureInit();
  const db = getDb();
  const { rows } = await db.execute({
    sql: "SELECT id, name, created_by, created_at, updated_at, version FROM whiteboards ORDER BY updated_at DESC",
    args: [],
  });
  return rows.map((r) => {
    const { scene: _omit, ...summary } = rowToWhiteboard({ ...(r as Record<string, unknown>), scene: "{}" });
    return summary;
  });
}

export async function getWhiteboard(id: string): Promise<Whiteboard | null> {
  await ensureInit();
  const db = getDb();
  const { rows } = await db.execute({ sql: "SELECT * FROM whiteboards WHERE id = ?", args: [id] });
  return rows.length > 0 ? rowToWhiteboard(rows[0] as Record<string, unknown>) : null;
}

export async function createWhiteboard(data: { name: string; createdBy: string }): Promise<Whiteboard> {
  await ensureInit();
  const db = getDb();
  const id = generateId();
  const ts = now();
  await db.execute({
    sql: "INSERT INTO whiteboards (id, name, scene, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    args: [id, data.name, "{}", data.createdBy, ts, ts],
  });
  return { id, name: data.name, scene: "{}", createdBy: data.createdBy, createdAt: ts, updatedAt: ts, version: 1 };
}

export async function updateWhiteboard(
  id: string,
  data: Partial<Pick<Whiteboard, "name" | "scene">>,
): Promise<Whiteboard | null> {
  await ensureInit();
  const db = getDb();
  const sets: string[] = [];
  const args: InValue[] = [];
  for (const [key, value] of Object.entries(data)) {
    sets.push(`${safeCol(key)} = ?`);
    args.push(value as InValue);
  }
  if (sets.length === 0) return getWhiteboard(id);
  sets.push("version = version + 1"); sets.push("updated_at = ?"); args.push(now());
  args.push(id);
  await db.execute({ sql: `UPDATE whiteboards SET ${sets.join(", ")} WHERE id = ?`, args });
  return getWhiteboard(id);
}

export async function deleteWhiteboard(id: string): Promise<boolean> {
  await ensureInit();
  const db = getDb();
  await db.execute({ sql: "DELETE FROM whiteboards WHERE id = ?", args: [id] });
  return true;
}

// ---------------------------------------------------------------------------
// User Settings (per-user, keyed by email)
// ---------------------------------------------------------------------------

export interface UserSettings {
  dashboardLayout: string; // JSON string of DashboardLayout
  theme: string;
  /** JSON string of Record<tableId, Record<columnId, widthPx>>. */
  tableLayouts: string;
  /** JSON string of Record<viewId, unknown> - small per-view UI state. */
  viewState: string;
}

export async function getUserSettings(email: string): Promise<UserSettings | null> {
  await ensureInit();
  const db = getDb();
  const { rows } = await db.execute({ sql: "SELECT * FROM user_settings WHERE email = ?", args: [email] });
  if (rows.length === 0) return null;
  const r = rows[0] as Record<string, unknown>;
  return {
    dashboardLayout: r.dashboard_layout as string,
    theme: r.theme as string,
    // Rows written before the column existed read back as null.
    tableLayouts: (r.table_layouts as string) || "{}",
    viewState: (r.view_state as string) || "{}",
  };
}

// ---------------------------------------------------------------------------
// Calendar events (the date stream on a project timeline)
// ---------------------------------------------------------------------------

function rowToCalendarEvent(r: Record<string, unknown>): CalendarEvent {
  return {
    id: r.id as string,
    projectId: (r.project_id as string) || "",
    streamId: (r.stream_id as string) || "",
    title: r.title as string,
    kind: (r.kind as CalendarEvent["kind"]) || "other",
    date: r.event_date as string,
    endDate: (r.end_date as string) || null,
    startTime: (r.start_time as string) || "",
    endTime: (r.end_time as string) || "",
    location: (r.location as string) || "",
    notes: (r.notes as string) || "",
    createdBy: (r.created_by as string) || "",
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
  };
}

export async function listCalendarEvents(projectId?: string): Promise<CalendarEvent[]> {
  await ensureInit();
  const db = getDb();
  const { rows } = projectId
    ? await db.execute({
        sql: "SELECT * FROM calendar_events WHERE project_id = ? ORDER BY event_date ASC, start_time ASC, title ASC",
        args: [projectId],
      })
    : await db.execute({
        sql: "SELECT * FROM calendar_events ORDER BY event_date ASC, start_time ASC, title ASC",
        args: [],
      });
  return rows.map((r) => rowToCalendarEvent(r as Record<string, unknown>));
}

export async function getCalendarEvent(id: string): Promise<CalendarEvent | null> {
  await ensureInit();
  const db = getDb();
  const { rows } = await db.execute({ sql: "SELECT * FROM calendar_events WHERE id = ?", args: [id] });
  return rows.length > 0 ? rowToCalendarEvent(rows[0] as Record<string, unknown>) : null;
}

export async function createCalendarEvent(
  data: Omit<CalendarEvent, "id" | "createdAt" | "updatedAt">
): Promise<CalendarEvent> {
  await ensureInit();
  const db = getDb();
  const id = generateId();
  const ts = now();
  await db.execute({
    sql: `INSERT INTO calendar_events (id, project_id, stream_id, title, kind, event_date, end_date, start_time, end_time, location, notes, created_by, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      id, data.projectId, data.streamId, data.title, data.kind, data.date, data.endDate,
      data.startTime, data.endTime, data.location, data.notes, data.createdBy, ts, ts,
    ],
  });
  return { ...data, id, createdAt: ts, updatedAt: ts };
}

export async function updateCalendarEvent(
  id: string,
  data: Partial<Omit<CalendarEvent, "id" | "createdAt" | "updatedAt">>
): Promise<CalendarEvent | null> {
  await ensureInit();
  const db = getDb();
  const fieldMap: Record<string, string> = {
    projectId: "project_id", streamId: "stream_id", date: "event_date",
    endDate: "end_date", startTime: "start_time", endTime: "end_time", createdBy: "created_by",
  };
  const sets: string[] = [];
  const args: InValue[] = [];
  for (const [key, value] of Object.entries(data)) {
    sets.push(`${fieldMap[key] || key} = ?`);
    args.push(value as InValue);
  }
  sets.push("version = version + 1");
  sets.push("updated_at = ?");
  args.push(now(), id);
  await db.execute({ sql: `UPDATE calendar_events SET ${sets.join(", ")} WHERE id = ?`, args });
  return getCalendarEvent(id);
}

export async function deleteCalendarEvent(id: string): Promise<boolean> {
  await ensureInit();
  const db = getDb();
  await db.execute({ sql: "DELETE FROM calendar_events WHERE id = ?", args: [id] });
  return true;
}

// ---------------------------------------------------------------------------
// Calendar activities (the named things a task's effective dates point at)
// ---------------------------------------------------------------------------

function rowToCalendarActivity(r: Record<string, unknown>): CalendarActivity {
  return {
    id: r.id as string,
    name: r.name as string,
    notes: (r.notes as string) || "",
    createdBy: (r.created_by as string) || "",
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
  };
}

export async function listCalendarActivities(): Promise<CalendarActivity[]> {
  await ensureInit();
  const db = getDb();
  const { rows } = await db.execute({
    sql: "SELECT * FROM calendar_activities ORDER BY name COLLATE NOCASE ASC",
    args: [],
  });
  return rows.map((r) => rowToCalendarActivity(r as Record<string, unknown>));
}

export async function getCalendarActivity(id: string): Promise<CalendarActivity | null> {
  await ensureInit();
  const db = getDb();
  const { rows } = await db.execute({ sql: "SELECT * FROM calendar_activities WHERE id = ?", args: [id] });
  return rows.length > 0 ? rowToCalendarActivity(rows[0] as Record<string, unknown>) : null;
}

/**
 * Create an activity, or hand back the existing one when the name is already
 * taken. Two people typing the same activity on the same afternoon should end
 * up pointing at one row, not two that drift apart under renaming.
 */
export async function createCalendarActivity(
  data: Pick<CalendarActivity, "name"> & Partial<Pick<CalendarActivity, "notes" | "createdBy">>
): Promise<CalendarActivity> {
  await ensureInit();
  const db = getDb();
  const name = data.name.trim();
  const { rows } = await db.execute({
    sql: "SELECT * FROM calendar_activities WHERE name = ? COLLATE NOCASE",
    args: [name],
  });
  if (rows.length > 0) return rowToCalendarActivity(rows[0] as Record<string, unknown>);

  const id = generateId();
  const ts = now();
  await db.execute({
    sql: `INSERT INTO calendar_activities (id, name, notes, created_by, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?)`,
    args: [id, name, data.notes ?? "", data.createdBy ?? "", ts, ts],
  });
  return {
    id,
    name,
    notes: data.notes ?? "",
    createdBy: data.createdBy ?? "",
    createdAt: ts,
    updatedAt: ts,
  };
}

export async function updateCalendarActivity(
  id: string,
  data: Partial<Pick<CalendarActivity, "name" | "notes">>
): Promise<CalendarActivity | null> {
  await ensureInit();
  const db = getDb();
  const sets: string[] = [];
  const args: InValue[] = [];
  for (const [key, value] of Object.entries(data)) {
    sets.push(`${safeCol(key)} = ?`);
    args.push(typeof value === "string" && key === "name" ? value.trim() : (value as InValue));
  }
  if (!sets.length) return getCalendarActivity(id);
  sets.push("version = version + 1");
  sets.push("updated_at = ?");
  args.push(now(), id);
  await db.execute({ sql: `UPDATE calendar_activities SET ${sets.join(", ")} WHERE id = ?`, args });
  return getCalendarActivity(id);
}

/**
 * Delete an activity and unlink it from every effective date pointing at it.
 * The dates themselves survive as unnamed points - losing a name should never
 * quietly drop scheduled work off the board.
 */
export async function deleteCalendarActivity(id: string): Promise<boolean> {
  await ensureInit();
  const db = getDb();
  const { rows } = await db.execute({
    sql: "SELECT id, effective_dates FROM tasks WHERE effective_dates LIKE ?",
    args: [`%${id}%`],
  });
  for (const row of rows) {
    const r = row as Record<string, unknown>;
    const dates = normalizeEffectiveDates(parseJson(r.effective_dates, []));
    if (!dates.some((d) => d.activityId === id)) continue;
    const cleared = dates.map((d) => (d.activityId === id ? { ...d, activityId: null } : d));
    await db.execute({
      sql: "UPDATE tasks SET effective_dates = ?, version = version + 1, updated_at = ? WHERE id = ?",
      args: [JSON.stringify(cleared), now(), r.id as string],
    });
  }
  await db.execute({ sql: "DELETE FROM calendar_activities WHERE id = ?", args: [id] });
  return true;
}

// ---------------------------------------------------------------------------
// Content Calendar streams (per-project rows)
// ---------------------------------------------------------------------------

function rowToStream(r: Record<string, unknown>): CalendarStream {
  const texture = String(r.texture || "solid");
  return {
    id: r.id as string,
    projectId: String(r.project_id || ""),
    name: String(r.name || ""),
    color: String(r.color || "#64748b"),
    texture: (STREAM_TEXTURES as readonly string[]).includes(texture)
      ? (texture as CalendarStream["texture"])
      : "solid",
    sortOrder: Number(r.sort_order) || 0,
    createdAt: String(r.created_at || ""),
    updatedAt: String(r.updated_at || ""),
  };
}

export async function listStreams(projectId?: string): Promise<CalendarStream[]> {
  await ensureInit();
  const db = getDb();
  const { rows } = projectId
    ? await db.execute({
        sql: "SELECT * FROM calendar_streams WHERE project_id = ? ORDER BY sort_order, name",
        args: [projectId],
      })
    : await db.execute({
        sql: "SELECT * FROM calendar_streams ORDER BY project_id, sort_order, name",
        args: [],
      });
  return rows.map((r) => rowToStream(r as Record<string, unknown>));
}

export async function createStream(
  data: Pick<CalendarStream, "projectId" | "name"> &
    Partial<Pick<CalendarStream, "color" | "texture" | "sortOrder">>
): Promise<CalendarStream> {
  await ensureInit();
  const db = getDb();
  const id = generateId();
  const ts = now();
  // Default the new row to the end of its project's list.
  let sortOrder = data.sortOrder;
  if (sortOrder == null) {
    const { rows } = await db.execute({
      sql: "SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM calendar_streams WHERE project_id = ?",
      args: [data.projectId],
    });
    sortOrder = Number((rows[0] as Record<string, unknown>).next) || 0;
  }
  const color = data.color || "#64748b";
  const texture = data.texture || "solid";
  await db.execute({
    sql: "INSERT INTO calendar_streams (id, project_id, name, color, texture, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    args: [id, data.projectId, data.name, color, texture, sortOrder, ts, ts],
  });
  return {
    id,
    projectId: data.projectId,
    name: data.name,
    color,
    texture,
    sortOrder,
    createdAt: ts,
    updatedAt: ts,
  };
}

export async function updateStream(
  id: string,
  data: Partial<Pick<CalendarStream, "name" | "color" | "texture" | "sortOrder">>
): Promise<CalendarStream | null> {
  await ensureInit();
  const db = getDb();
  const sets: string[] = [];
  const args: InValue[] = [];
  const fieldMap: Record<string, string> = { sortOrder: "sort_order" };
  for (const [key, value] of Object.entries(data)) {
    sets.push(`${fieldMap[key] || key} = ?`);
    args.push(value as InValue);
  }
  if (sets.length === 0) {
    const { rows } = await db.execute({ sql: "SELECT * FROM calendar_streams WHERE id = ?", args: [id] });
    return rows.length ? rowToStream(rows[0] as Record<string, unknown>) : null;
  }
  sets.push("version = version + 1");
  sets.push("updated_at = ?");
  args.push(now());
  args.push(id);
  await db.execute({ sql: `UPDATE calendar_streams SET ${sets.join(", ")} WHERE id = ?`, args });
  const { rows } = await db.execute({ sql: "SELECT * FROM calendar_streams WHERE id = ?", args: [id] });
  return rows.length ? rowToStream(rows[0] as Record<string, unknown>) : null;
}

/**
 * Delete a stream. Its dated items (tasks/events pointing at it) are not
 * deleted - they keep their stream id and fall back to a neutral row on the
 * board, mirroring how deleting an activity leaves its dates in place.
 */
export async function deleteStream(id: string): Promise<boolean> {
  await ensureInit();
  const db = getDb();
  await db.execute({ sql: "DELETE FROM calendar_streams WHERE id = ?", args: [id] });
  return true;
}

export async function saveUserSettings(email: string, data: Partial<UserSettings>): Promise<void> {
  await ensureInit();
  const db = getDb();
  const ts = now();
  await db.execute({
    sql: `INSERT INTO user_settings (email, dashboard_layout, theme, table_layouts, view_state, updated_at) VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(email) DO UPDATE SET
            dashboard_layout = COALESCE(?, user_settings.dashboard_layout),
            theme = COALESCE(?, user_settings.theme),
            table_layouts = COALESCE(?, user_settings.table_layouts),
            view_state = COALESCE(?, user_settings.view_state),
            updated_at = ?`,
    args: [
      email, data.dashboardLayout || "{}", data.theme || "", data.tableLayouts || "{}", data.viewState || "{}", ts,
      data.dashboardLayout ?? null, data.theme ?? null, data.tableLayouts ?? null, data.viewState ?? null, ts,
    ],
  });
}
