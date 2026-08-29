/**
 * Database client - Turso (libSQL) for persistent shared storage.
 *
 * All Galaxia data (projects, tasks, wiki, contacts, newsletters, members,
 * user settings) lives here so it's shared across all team members.
 *
 * Falls back to in-memory SQLite when env vars are missing (local dev).
 */

import { createClient, type Client } from "@libsql/client";
import wikiSeedData from "@/data/wiki-seed.json";

let _client: Client | null = null;

export function getDb(): Client {
  if (_client) return _client;

  const url = process.env.TURSO_DATABASE_URL?.trim();
  const authToken = process.env.TURSO_AUTH_TOKEN?.trim();

  if (url) {
    // Remote Turso needs a token; a local `file:` URL does not. Either way one
    // shared database, unlike `:memory:` which is per-connection (so writes and
    // reads can land in different in-memory DBs across server bundles).
    _client = createClient(authToken ? { url, authToken } : { url });
  } else {
    _client = createClient({ url: ":memory:" });
    console.warn(
      "[db] No TURSO_DATABASE_URL - using in-memory SQLite (not shared across " +
        "requests; set TURSO_DATABASE_URL=file:local.db for a persistent local DB)"
    );
  }

  return _client;
}

/**
 * Run the full schema migration. Safe to call multiple times (IF NOT EXISTS).
 */
export async function migrate(): Promise<void> {
  const db = getDb();

  await db.batch([
    // Projects
    {
      sql: `CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        identifier TEXT NOT NULL,
        color TEXT NOT NULL DEFAULT '#888888',
        leads TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      args: [],
    },
    // Tasks
    {
      sql: `CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        priority TEXT NOT NULL DEFAULT 'medium',
        state_group TEXT NOT NULL DEFAULT 'unstarted',
        state_name TEXT NOT NULL DEFAULT 'Todo',
        assignees TEXT NOT NULL DEFAULT '[]',
        output TEXT NOT NULL DEFAULT '[]',
        labels TEXT NOT NULL DEFAULT '[]',
        cohort TEXT NOT NULL DEFAULT '',
        effective_dates TEXT NOT NULL DEFAULT '[]',
        links TEXT NOT NULL DEFAULT '[]',
        start_date TEXT,
        target_date TEXT,
        parent_id TEXT,
        dependencies TEXT NOT NULL DEFAULT '[]',
        progress INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      args: [],
    },
    // Wiki pages
    {
      sql: `CREATE TABLE IF NOT EXISTS wiki_pages (
        id TEXT PRIMARY KEY,
        project_id TEXT,
        title TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        parent_id TEXT,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL DEFAULT 'system',
        updated_by TEXT NOT NULL DEFAULT 'system',
        deleted_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      args: [],
    },
    // Members
    {
      sql: `CREATE TABLE IF NOT EXISTS members (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        avatar_url TEXT,
        avatar_variant INTEGER NOT NULL DEFAULT 0,
        avatar_shape_color TEXT NOT NULL DEFAULT '',
        avatar_color TEXT NOT NULL DEFAULT '',
        UNIQUE(email)
      )`,
      args: [],
    },
    // Contacts (CRM)
    {
      sql: `CREATE TABLE IF NOT EXISTS contacts (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        organization TEXT NOT NULL DEFAULT '',
        role TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        type TEXT NOT NULL DEFAULT 'other',
        aliases TEXT NOT NULL DEFAULT '[]',
        project_ids TEXT NOT NULL DEFAULT '[]',
        state TEXT NOT NULL DEFAULT '',
        cohort TEXT NOT NULL DEFAULT '',
        last_contact_by TEXT,
        last_contact_date TEXT,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      args: [],
    },
    // Contact suggestions the user rejected during a Gmail sync - kept so the
    // same address is never surfaced again.
    {
      sql: `CREATE TABLE IF NOT EXISTS contact_rejections (
        email TEXT PRIMARY KEY,
        rejected_by TEXT NOT NULL DEFAULT '',
        rejected_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      args: [],
    },
    // Per-domain enrichment rules for the Gmail sync (e.g. orchardview.org →
    // School). Applied to every contact from that domain, now and going forward.
    {
      sql: `CREATE TABLE IF NOT EXISTS contact_domain_rules (
        domain TEXT PRIMARY KEY,
        organization TEXT,
        type TEXT,
        project_ids TEXT,
        state TEXT,
        cohort TEXT,
        updated_by TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      args: [],
    },
    // Deals / opportunities (Finance CRM). Each deal attaches to a shared
    // contact (contact_id → contacts.id) so the person/org record is reused.
    {
      sql: `CREATE TABLE IF NOT EXISTS deals (
        id TEXT PRIMARY KEY,
        contact_id TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '',
        location TEXT NOT NULL DEFAULT '',
        nickname TEXT NOT NULL DEFAULT '',
        stage TEXT NOT NULL DEFAULT 'lead',
        value REAL NOT NULL DEFAULT 0,
        fy2027 REAL NOT NULL DEFAULT 0,
        fy2028 REAL NOT NULL DEFAULT 0,
        probability TEXT NOT NULL DEFAULT '',
        expected_close_date TEXT,
        owner TEXT,
        notes TEXT NOT NULL DEFAULT '',
        deleted_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      args: [],
    },
    // Reusable follow-up email templates for the CRM's AI drafter.
    {
      sql: `CREATE TABLE IF NOT EXISTS email_templates (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT '',
        subject TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      args: [],
    },
    // Newsletters
    {
      sql: `CREATE TABLE IF NOT EXISTS newsletters (
        id TEXT PRIMARY KEY,
        subject TEXT NOT NULL DEFAULT '',
        preheader TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'draft',
        sections TEXT NOT NULL DEFAULT '[]',
        scheduled_at TEXT,
        sent_at TEXT,
        created_by TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      args: [],
    },
    // Ideas (newsletter + social). For newsletter items, `link` is an optional
    // URL and `source` notes where the item came from (e.g. "Task: …", "PR #12").
    {
      sql: `CREATE TABLE IF NOT EXISTS ideas (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL DEFAULT 'newsletter',
        text TEXT NOT NULL,
        link TEXT,
        source TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      args: [],
    },
    // Sent-newsletter archives - a titled snapshot of the queue at send time.
    // `items` is a JSON array of the archived queue items ({id,text,link,source,createdAt}).
    {
      sql: `CREATE TABLE IF NOT EXISTS newsletter_archives (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '',
        items TEXT NOT NULL DEFAULT '[]',
        sent_by TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      args: [],
    },
    // Notes
    {
      sql: `CREATE TABLE IF NOT EXISTS notes (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL DEFAULT '',
        template_id TEXT,
        project_ids TEXT NOT NULL DEFAULT '[]',
        attendees TEXT NOT NULL DEFAULT '[]',
        tags TEXT NOT NULL DEFAULT '[]',
        note_date TEXT,
        note_time TEXT,
        summary TEXT NOT NULL DEFAULT '',
        created_by TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      args: [],
    },
    // Note templates
    {
      sql: `CREATE TABLE IF NOT EXISTS note_templates (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        default_tags TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      args: [],
    },
    // Grants
    {
      sql: `CREATE TABLE IF NOT EXISTS grants (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        funder TEXT NOT NULL DEFAULT '',
        amount TEXT NOT NULL DEFAULT '',
        deadline TEXT,
        status TEXT NOT NULL DEFAULT 'researching',
        priority TEXT NOT NULL DEFAULT 'medium',
        apply_url TEXT NOT NULL DEFAULT '',
        profile_url TEXT NOT NULL DEFAULT '',
        project_ids TEXT NOT NULL DEFAULT '[]',
        lead_id TEXT,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      args: [],
    },
    // User settings (per-user, keyed by email)
    {
      sql: `CREATE TABLE IF NOT EXISTS user_settings (
        email TEXT PRIMARY KEY,
        dashboard_layout TEXT NOT NULL DEFAULT '{}',
        theme TEXT NOT NULL DEFAULT '',
        table_layouts TEXT NOT NULL DEFAULT '{}',
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      args: [],
    },
    // Impact log (public-facing activity feed)
    {
      sql: `CREATE TABLE IF NOT EXISTS impact_log (
        id TEXT PRIMARY KEY,
        program TEXT NOT NULL,
        program_name TEXT NOT NULL,
        summary TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      args: [],
    },
    // Receipts (budget receipt reconciliation)
    {
      sql: `CREATE TABLE IF NOT EXISTS receipts (
        id TEXT PRIMARY KEY,
        file_hash TEXT NOT NULL,
        file_name TEXT NOT NULL DEFAULT '',
        blob_url TEXT NOT NULL,
        year TEXT NOT NULL,
        vendor TEXT NOT NULL DEFAULT '',
        amount REAL NOT NULL DEFAULT 0,
        receipt_date TEXT,
        matched_sheet TEXT,
        matched_row INTEGER,
        status TEXT NOT NULL DEFAULT 'pending',
        created_by TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      args: [],
    },
    // Purchase groups for order-form and receipt reconciliation
    // One group = one receipt covering N order-form lines, mapped to one budget
    // row. `letter` is the invoice tag written into budget col I + order-form
    // col H. `order_lines` is JSON: [{ formId, formLabel, tab, row }].
    {
      sql: `CREATE TABLE IF NOT EXISTS purchase_groups (
        id TEXT PRIMARY KEY,
        year TEXT NOT NULL,
        letter TEXT NOT NULL,
        receipt_id TEXT,
        receipt_url TEXT,
        vendor TEXT NOT NULL DEFAULT '',
        budget_sheet TEXT NOT NULL,
        budget_row INTEGER NOT NULL,
        order_lines TEXT NOT NULL DEFAULT '[]',
        ordered_total REAL NOT NULL DEFAULT 0,
        actual_total REAL NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      args: [],
    },
    // Drive receipt scan cache. One row per Google Drive file the receipts
    // scanner has read. `modified_time` is the Drive file's modifiedTime - if it
    // changes, the file is re-read; otherwise the cached vendor/amount/date are
    // reused so we never re-run vision on an unchanged file. `status` flips to
    // 'linked' once the file is attached to a budget row, which drops it from
    // the searchable scan list.
    {
      sql: `CREATE TABLE IF NOT EXISTS drive_receipts (
        file_id TEXT PRIMARY KEY,
        file_name TEXT NOT NULL DEFAULT '',
        mime_type TEXT NOT NULL DEFAULT '',
        folder_path TEXT NOT NULL DEFAULT '',
        modified_time TEXT,
        vendor TEXT NOT NULL DEFAULT '',
        amount REAL NOT NULL DEFAULT 0,
        receipt_date TEXT,
        scan_note TEXT NOT NULL DEFAULT '',
        extracted_at TEXT,
        status TEXT NOT NULL DEFAULT 'unlinked',
        matched_sheet TEXT,
        matched_row INTEGER,
        linked_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      args: [],
    },
    // Functional expense classification (Financials tab). One row per
    // (bucket, category) pair a human has reviewed - unreviewed pairs are
    // derived at read time and never written here, so `reviewed` is always 1
    // and the absence of a row is itself the signal. `scope` is a bucket or '*'.
    {
      sql: `CREATE TABLE IF NOT EXISTS expense_classifications (
        id TEXT PRIMARY KEY,
        scope TEXT NOT NULL DEFAULT '*',
        category TEXT NOT NULL,
        natural_line TEXT NOT NULL DEFAULT 'other',
        program_pct REAL NOT NULL DEFAULT 0,
        mg_pct REAL NOT NULL DEFAULT 0,
        fundraising_pct REAL NOT NULL DEFAULT 0,
        reviewed INTEGER NOT NULL DEFAULT 0,
        updated_by TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      args: [],
    },
    // Organization profile printed on financial statement headers (EIN,
    // address, preparer). Key/value so adding a field doesn't need a migration.
    {
      sql: `CREATE TABLE IF NOT EXISTS financial_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      args: [],
    },
    // Whiteboards (Excalidraw canvases - live collab via Yjs, durable snapshot here)
    {
      sql: `CREATE TABLE IF NOT EXISTS whiteboards (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL DEFAULT 'Untitled Board',
        scene TEXT NOT NULL DEFAULT '{}',
        created_by TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      args: [],
    },
    // Calendar events form the date/time stream on a project's timeline.
    // Deliberately thinner than a task: no assignee, no status, no project.
    // Anything that needs an owner or a done state should be a task instead.
    {
      sql: `CREATE TABLE IF NOT EXISTS calendar_events (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL DEFAULT '',
        stream_id TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'other',
        event_date TEXT NOT NULL,
        end_date TEXT,
        start_time TEXT NOT NULL DEFAULT '',
        end_time TEXT NOT NULL DEFAULT '',
        location TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        created_by TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      args: [],
    },
    // Calendar activities are the recurring things a task's effective dates
    // point at. A name, not a date: the dates live on the tasks,
    // so a rename here reaches every one of them at once.
    {
      sql: `CREATE TABLE IF NOT EXISTS calendar_activities (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        created_by TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      args: [],
    },
    // Content Calendar streams are the per-project rows, such as social, email,
    // and blog. Each has its own color
    // and texture so rows stay legible without relying on color.
    {
      sql: `CREATE TABLE IF NOT EXISTS calendar_streams (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        name TEXT NOT NULL,
        color TEXT NOT NULL DEFAULT '#64748b',
        texture TEXT NOT NULL DEFAULT 'solid',
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      args: [],
    },
    // Indexes
    { sql: `CREATE INDEX IF NOT EXISTS idx_calendar_events_date ON calendar_events(event_date)`, args: [] },
    { sql: `CREATE INDEX IF NOT EXISTS idx_calendar_events_project ON calendar_events(project_id)`, args: [] },
    { sql: `CREATE INDEX IF NOT EXISTS idx_calendar_streams_project ON calendar_streams(project_id)`, args: [] },
    { sql: `CREATE INDEX IF NOT EXISTS idx_impact_log_date ON impact_log(created_at)`, args: [] },
    { sql: `CREATE INDEX IF NOT EXISTS idx_drive_receipts_status ON drive_receipts(status)`, args: [] },
    { sql: `CREATE INDEX IF NOT EXISTS idx_purchase_groups_year ON purchase_groups(year)`, args: [] },
    { sql: `CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id)`, args: [] },
    { sql: `CREATE INDEX IF NOT EXISTS idx_wiki_project ON wiki_pages(project_id)`, args: [] },
    { sql: `CREATE INDEX IF NOT EXISTS idx_ideas_type ON ideas(type)`, args: [] },
    { sql: `CREATE INDEX IF NOT EXISTS idx_receipts_hash ON receipts(file_hash)`, args: [] },
    { sql: `CREATE INDEX IF NOT EXISTS idx_receipts_year ON receipts(year)`, args: [] },
  ]);

  // Import activities from the table name used by older installations. The
  // legacy table remains untouched so this migration is recoverable.
  const legacyActivities = await db.execute({
    sql: "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'tclc_activities'",
    args: [],
  });
  if (legacyActivities.rows.length > 0) {
    await db.execute({
      sql: `INSERT OR IGNORE INTO calendar_activities
            (id, name, notes, created_by, created_at, updated_at)
            SELECT id, name, notes, created_by, created_at, updated_at
            FROM tclc_activities`,
      args: [],
    });
  }

  // Normalize values used by older organization-specific builds.
  await db.execute({
    sql: `UPDATE tasks
          SET output = REPLACE(output, '"pd-site"', '"website"')
          WHERE output LIKE '%"pd-site"%'`,
    args: [],
  });
  await db.execute({
    sql: `UPDATE notes
          SET tags = REPLACE(tags, '"cat:professional development"', '"cat:training"')
          WHERE tags LIKE '%"cat:professional development"%'`,
    args: [],
  });

  // Add version columns for optimistic locking (idempotent - ignores if already exists)
  const versionTables = ["projects", "tasks", "wiki_pages", "newsletters", "contacts", "notes", "note_templates", "grants", "deals", "whiteboards", "calendar_events", "calendar_activities", "calendar_streams"];
  for (const table of versionTables) {
    try {
      await db.execute({ sql: `ALTER TABLE ${table} ADD COLUMN version INTEGER NOT NULL DEFAULT 1`, args: [] });
    } catch {
      // Column already exists - safe to ignore
    }
  }

  // Per-user column widths, keyed by table id (idempotent)
  try {
    await db.execute({ sql: `ALTER TABLE user_settings ADD COLUMN table_layouts TEXT NOT NULL DEFAULT '{}'`, args: [] });
  } catch {
    // Column already exists - safe to ignore
  }

  // Per-user, per-view UI state, keyed by view id - small things a view should
  // reopen on, such as the year a calendar board was last left on.
  try {
    await db.execute({ sql: `ALTER TABLE user_settings ADD COLUMN view_state TEXT NOT NULL DEFAULT '{}'`, args: [] });
  } catch {
    // Column already exists - safe to ignore
  }

  // Add an optional project group or cohort to tasks (idempotent)
  try {
    await db.execute({ sql: `ALTER TABLE tasks ADD COLUMN cohort TEXT NOT NULL DEFAULT ''`, args: [] });
  } catch {
    // Column already exists - safe to ignore
  }

  // Add links column to tasks (idempotent - attached reference links, JSON array)
  try {
    await db.execute({ sql: `ALTER TABLE tasks ADD COLUMN links TEXT NOT NULL DEFAULT '[]'`, args: [] });
  } catch {
    // Column already exists - safe to ignore
  }

  // Add the avatar choice to members (idempotent - which thumb, what color
  // the thumb is, and the color behind it)
  for (const col of [
    "avatar_variant INTEGER NOT NULL DEFAULT 0",
    "avatar_shape_color TEXT NOT NULL DEFAULT ''",
    "avatar_color TEXT NOT NULL DEFAULT ''",
  ]) {
    try {
      await db.execute({ sql: `ALTER TABLE members ADD COLUMN ${col}`, args: [] });
    } catch {
      // Column already exists - safe to ignore
    }
  }

  // Add effective_dates to tasks (idempotent, JSON array of dated activities)
  try {
    await db.execute({ sql: `ALTER TABLE tasks ADD COLUMN effective_dates TEXT NOT NULL DEFAULT '[]'`, args: [] });
  } catch {
    // Column already exists - safe to ignore
  }

  // Add link + source columns to ideas (idempotent - newsletter queue items
  // carry an optional URL and a provenance note)
  for (const col of ["link", "source"]) {
    try {
      await db.execute({ sql: `ALTER TABLE ideas ADD COLUMN ${col} TEXT`, args: [] });
    } catch {
      // Column already exists - safe to ignore
    }
  }

  // Add pinned column to notes (idempotent)
  try {
    await db.execute({ sql: `ALTER TABLE notes ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0`, args: [] });
  } catch {
    // Column already exists - safe to ignore
  }

  // Add deleted_at column to notes for soft delete (idempotent)
  try {
    await db.execute({ sql: `ALTER TABLE notes ADD COLUMN deleted_at TEXT`, args: [] });
  } catch {
    // Column already exists - safe to ignore
  }

  // Add nickname + description + probability columns to deals (idempotent, TEXT)
  for (const col of ["nickname", "description", "probability", "location"]) {
    try {
      await db.execute({ sql: `ALTER TABLE deals ADD COLUMN ${col} TEXT NOT NULL DEFAULT ''`, args: [] });
    } catch {
      // Column already exists - safe to ignore
    }
  }
  // Add fiscal-year prediction columns to deals (idempotent, numeric)
  for (const col of ["fy2027", "fy2028"]) {
    try {
      await db.execute({ sql: `ALTER TABLE deals ADD COLUMN ${col} REAL NOT NULL DEFAULT 0`, args: [] });
    } catch {
      // Column already exists - safe to ignore
    }
  }
  // Add deleted_at column to deals for soft delete + recovery (idempotent)
  try {
    await db.execute({ sql: `ALTER TABLE deals ADD COLUMN deleted_at TEXT`, args: [] });
  } catch {
    // Column already exists - safe to ignore
  }

  // Add state + cohort columns to contacts (idempotent)
  for (const col of ["state", "cohort"]) {
    try {
      await db.execute({ sql: `ALTER TABLE contacts ADD COLUMN ${col} TEXT NOT NULL DEFAULT ''`, args: [] });
    } catch {
      // Column already exists - safe to ignore
    }
  }

  // Add main-contact link + nickname columns to grants (idempotent) - mirrors
  // the Deal → CRMContact pattern so Grants shares the CRM's contact machinery
  for (const col of ["contact_id", "nickname"]) {
    try {
      await db.execute({ sql: `ALTER TABLE grants ADD COLUMN ${col} TEXT NOT NULL DEFAULT ''`, args: [] });
    } catch {
      // Column already exists - safe to ignore
    }
  }

  // Add awarded_date to grants (idempotent, nullable) - the date an "awarded"
  // grant was actually awarded, so budget projections can filter by grant year.
  try {
    await db.execute({ sql: `ALTER TABLE grants ADD COLUMN awarded_date TEXT`, args: [] });
  } catch {
    // Column already exists - safe to ignore
  }

  // Add submitted_date to grants (idempotent, nullable) - the date an application
  // was submitted, shown next to the deadline.
  try {
    await db.execute({ sql: `ALTER TABLE grants ADD COLUMN submitted_date TEXT`, args: [] });
  } catch {
    // Column already exists - safe to ignore
  }

  // Add aliases column to contacts (idempotent, JSON array)
  try {
    await db.execute({ sql: `ALTER TABLE contacts ADD COLUMN aliases TEXT NOT NULL DEFAULT '[]'`, args: [] });
  } catch {
    // Column already exists - safe to ignore
  }

  // Add project_ids/state/cohort to domain rules (idempotent, nullable)
  for (const col of ["project_ids", "state", "cohort"]) {
    try {
      await db.execute({ sql: `ALTER TABLE contact_domain_rules ADD COLUMN ${col} TEXT`, args: [] });
    } catch {
      // Column already exists - safe to ignore
    }
  }
}

/**
 * Seed default projects and members if tables are empty.
 */
export async function seed(): Promise<void> {
  const db = getDb();

  // Projects
  const { rows: projRows } = await db.execute({ sql: "SELECT COUNT(*) as cnt FROM projects", args: [] });
  if (Number((projRows[0] as Record<string, unknown>).cnt) === 0) {
    const projects = [
      { id: "proj-social", name: "Social Media", identifier: "SOC", color: "#0ea5e9", leads: "[]" },
      { id: "proj-marketing", name: "Marketing", identifier: "MKT", color: "#a855f7", leads: "[]" },
      { id: "proj-product", name: "Product", identifier: "PRD", color: "#f59e0b", leads: "[]" },
      { id: "proj-ops", name: "Operations", identifier: "OPS", color: "#22c55e", leads: "[]" },
    ];
    await db.batch(projects.map((p) => ({
      sql: "INSERT INTO projects (id, name, identifier, color, leads) VALUES (?, ?, ?, ?, ?)",
      args: [p.id, p.name, p.identifier, p.color, p.leads],
    })));
  }

  // Members self-create on first sign-in (upsertMember), so none are seeded.

  // Content Calendar streams + a few sample dates for the Social Media project,
  // to show the Calendar view working out of the box.
  const { rows: streamRows } = await db.execute({ sql: "SELECT COUNT(*) as cnt FROM calendar_streams", args: [] });
  if (Number((streamRows[0] as Record<string, unknown>).cnt) === 0) {
    const streams = [
      { id: "stream-ig", name: "Instagram", color: "#ec4899", texture: "dots", order: 0 },
      { id: "stream-nl", name: "Newsletter", color: "#f59e0b", texture: "solid", order: 1 },
      { id: "stream-blog", name: "Blog", color: "#14b8a6", texture: "diagonal", order: 2 },
    ];
    await db.batch(streams.map((s) => ({
      sql: "INSERT INTO calendar_streams (id, project_id, name, color, texture, sort_order) VALUES (?, 'proj-social', ?, ?, ?, ?)",
      args: [s.id, s.name, s.color, s.texture, s.order],
    })));

    const cd = (offset: number) => {
      const date = new Date();
      date.setDate(date.getDate() + offset);
      return date.toISOString().split("T")[0];
    };
    const events = [
      { id: "cev-1", stream: "stream-ig", title: "Launch teaser post", kind: "post", date: cd(3), end: null },
      { id: "cev-2", stream: "stream-nl", title: "Monthly newsletter", kind: "campaign", date: cd(10), end: null },
      { id: "cev-3", stream: "stream-blog", title: "Feature write-up", kind: "post", date: cd(18), end: null },
    ];
    await db.batch(events.map((e) => ({
      sql: "INSERT INTO calendar_events (id, project_id, stream_id, title, kind, event_date, end_date, created_by) VALUES (?, 'proj-social', ?, ?, ?, ?, ?, 'system')",
      args: [e.id, e.stream, e.title, e.kind, e.date, e.end],
    })));
  }

  // Wiki pages from seed data
  const { rows: wikiRows } = await db.execute({ sql: "SELECT COUNT(*) as cnt FROM wiki_pages", args: [] });
  if (Number((wikiRows[0] as Record<string, unknown>).cnt) === 0) {
    const pages = wikiSeedData as Array<{
      id: string; projectId: string | null; title: string; content: string;
      parentId: string | null; sortOrder: number; createdBy: string; updatedBy: string;
    }>;
    // Batch in groups of 10 (Turso limit)
    for (let i = 0; i < pages.length; i += 10) {
      const batch = pages.slice(i, i + 10);
      await db.batch(batch.map((p) => ({
        sql: "INSERT INTO wiki_pages (id, project_id, title, content, parent_id, sort_order, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        args: [p.id, p.projectId, p.title, p.content, p.parentId, p.sortOrder, p.createdBy, p.updatedBy],
      })));
    }
  }

  // Note templates
  const { rows: tmplRows } = await db.execute({ sql: "SELECT COUNT(*) as cnt FROM note_templates", args: [] });
  if (Number((tmplRows[0] as Record<string, unknown>).cnt) === 0) {
    const templates = [
      { id: "tmpl-meeting", name: "Meeting Notes", content: "# Meeting Notes\n\n## Attendees\n\n- \n\n## Agenda\n\n1. \n\n## Discussion\n\n\n\n## Action Items\n\n- [ ] \n\n## Next Steps\n\n", defaultTags: '["meeting"]' },
      { id: "tmpl-1on1", name: "1:1 Check-in", content: "# 1:1 Check-in\n\n## How are things going?\n\n\n\n## What are you working on?\n\n\n\n## Blockers or concerns?\n\n\n\n## Action items\n\n- [ ] \n", defaultTags: '["check-in"]' },
      { id: "tmpl-board", name: "Board Meeting", content: "# Board Meeting\n\n## Roll Call\n\n\n\n## Approval of Previous Minutes\n\n\n\n## Financial Report\n\n\n\n## Program Updates\n\n\n\n## Old Business\n\n\n\n## New Business\n\n\n\n## Action Items\n\n- [ ] \n\n## Next Meeting\n\n", defaultTags: '["meeting"]' },
      { id: "tmpl-brainstorm", name: "Brainstorm", content: "# Brainstorm: [Topic]\n\n## Context\n\n\n\n## Ideas\n\n- \n\n## Pros / Cons\n\n| Idea | Pros | Cons |\n|------|------|------|\n| | | |\n\n## Decision\n\n\n\n## Next Steps\n\n- [ ] \n", defaultTags: '["other"]' },
    ];
    await db.batch(templates.map((t) => ({
      sql: "INSERT INTO note_templates (id, name, content, default_tags) VALUES (?, ?, ?, ?)",
      args: [t.id, t.name, t.content, t.defaultTags],
    })));
  }

  // Email templates (Contacts follow-up drafter). Tokens {{firstName}}, {{name}},
  // {{organization}} are filled by the AI drafter from the contact; it appends
  // the signed-in sender's own name as the sign-off.
  const { rows: etRows } = await db.execute({ sql: "SELECT COUNT(*) as cnt FROM email_templates", args: [] });
  if (Number((etRows[0] as Record<string, unknown>).cnt) === 0) {
    const emailTemplates = [
      { id: "et-intro", name: "Intro follow-up", category: "Outreach", subject: "Following up", body: "Hi {{firstName}},\n\nIt was great connecting. I wanted to follow up and share a bit more about how we could work together with {{organization}}.\n\nWould you be open to a short call in the next week or two?\n\nBest," },
      { id: "et-proposal", name: "Proposal follow-up", category: "Pipeline", subject: "Next steps", body: "Hi {{firstName}},\n\nThanks again for taking a look at the proposal. I'm happy to walk through any of the details or adjust it to fit {{organization}}'s priorities.\n\nWhat questions can I answer to help you move forward?\n\nBest," },
      { id: "et-checkin", name: "Check-in / nudge", category: "Pipeline", subject: "Checking in", body: "Hi {{firstName}},\n\nI wanted to check in and see where things stand on your end. No pressure at all. Just let me know if there's anything I can do to help.\n\nBest," },
      { id: "et-thankyou", name: "Thank-you", category: "Relationship", subject: "Thank you, {{firstName}}", body: "Hi {{firstName}},\n\nThank you so much for your support. It genuinely makes our work possible.\n\nI'll keep you posted.\n\nWith gratitude,", },
      { id: "et-recap", name: "Meeting recap", category: "Outreach", subject: "Recap of our conversation", body: "Hi {{firstName}},\n\nThanks for the time today. To recap what we discussed:\n\n- \n- \n\nI'll follow up on the items above. Let me know if I missed anything.\n\nBest," },
      { id: "et-reengage", name: "Re-engagement", category: "Relationship", subject: "Reconnecting", body: "Hi {{firstName}},\n\nIt's been a little while since we last talked. I'd love to reconnect and hear how things are going at {{organization}}.\n\nWould a quick call make sense sometime soon?\n\nBest," },
    ];
    await db.batch(emailTemplates.map((t) => ({
      sql: "INSERT INTO email_templates (id, name, category, subject, body) VALUES (?, ?, ?, ?, ?)",
      args: [t.id, t.name, t.category, t.subject, t.body],
    })));
  }

  // Demo tasks
  const { rows: taskRows } = await db.execute({ sql: "SELECT COUNT(*) as cnt FROM tasks", args: [] });
  if (Number((taskRows[0] as Record<string, unknown>).cnt) === 0) {
    const now = new Date();
    const d = (offset: number) => {
      const date = new Date(now);
      date.setDate(date.getDate() + offset);
      return date.toISOString().split("T")[0];
    };
    const ts = now.toISOString();
    const tasks = [
      { id: "task-1", pid: "proj-social", name: "Plan the monthly content calendar", desc: "Draft the month's posts across each channel and schedule them.", pri: "high", sg: "started", sn: "In Progress", assignees: "[]", output: '["social"]', labels: '["Planning"]', sd: d(-5), td: d(10), prog: 40 },
      { id: "task-2", pid: "proj-marketing", name: "Draft the launch announcement", desc: "Write the announcement email and landing-page copy.", pri: "high", sg: "unstarted", sn: "Todo", assignees: "[]", output: '["email","website"]', labels: '["Launch"]', sd: d(5), td: d(20), prog: 0 },
      { id: "task-3", pid: "proj-product", name: "Write release notes for the next version", desc: "Summarize what shipped and what's next.", pri: "medium", sg: "started", sn: "In Progress", assignees: "[]", output: '["document"]', labels: '["Docs"]', sd: d(-3), td: d(7), prog: 30 },
      { id: "task-4", pid: "proj-ops", name: "Set up nightly database backups", desc: "Verify the backup job runs and lands in the right place.", pri: "low", sg: "backlog", sn: "Backlog", assignees: "[]", output: '["code"]', labels: '["Infrastructure"]', sd: d(15), td: d(25), prog: 0 },
    ];
    await db.batch(tasks.map((t) => ({
      sql: `INSERT INTO tasks (id, project_id, name, description, priority, state_group, state_name, assignees, output, labels, start_date, target_date, progress, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [t.id, t.pid, t.name, t.desc, t.pri, t.sg, t.sn, t.assignees, t.output, t.labels, t.sd, t.td, t.prog, ts, ts],
    })));
  }
}
