/**
 * Sync the Galaxia allowlist (`hud_users`) from a Google Sheet - server-only.
 *
 * The sheet's TABS map to Galaxia views: a tab named "Budget" (or "budget")
 * lists the people who should have Budget access. An email is read as "should
 * have view X" when it appears anywhere on tab X. The sync reconciles that
 * desired state against `hud_users`:
 *
 *   - email in the sheet, not a user yet   → created (member, view-only)
 *   - email's tabs changed                 → allowedViews updated to match
 *   - email gone from every tab            → user removed (access revoked)
 *
 * Design decisions (see the feature request):
 *   - Admins are NEVER touched by the sheet. An email that is currently an admin
 *     is left exactly as-is (not downgraded, not deleted) and reported as
 *     skipped. Admin membership stays managed by hand in the Admin tab.
 *   - The sheet grants OPEN (view) access only. Edit rights stay manual, so a
 *     create lands view-only and an update preserves whatever edit rights an
 *     admin set by hand (intersected with the new allowed set by updateHudUser).
 *   - The sheet is the source of truth for members: allowedViews is set to
 *     exactly what the sheet says, so removing someone from a tab revokes it.
 *
 * Safety: reading an empty or misconfigured sheet must never be mistaken for
 * "remove everyone". computeAccessDiff throws before producing a diff when no
 * tab maps to a view or no email is found at all; the auto (cron) apply path
 * adds a mass-revoke circuit breaker on top (see the route).
 */

import {
  listHudUsers,
  addHudUser,
  updateHudUser,
  removeHudUser,
  allowedDomain,
  type HudUser,
} from "./access";
import { getSheetNames, getSheetValues } from "./google-sheets";
import { MANAGEABLE_VIEWS, type ViewMode } from "@/types/views";

// ---------------------------------------------------------------------------
// Tab title → view
// ---------------------------------------------------------------------------

/**
 * Resolve a sheet tab title to a manageable view, matching either the view's
 * label ("Budget", "Contacts", "Gantt", "Website") or its raw id ("budget",
 * "crm", "workspace", "staging"), case- and whitespace-insensitively. Returns
 * null for tabs that don't name a view (instructions, notes, a legend), which
 * are ignored by the sync.
 */
export function resolveTabView(title: string): ViewMode | null {
  const norm = title.trim().toLowerCase();
  if (!norm) return null;
  for (const v of MANAGEABLE_VIEWS) {
    if (norm === v.id.toLowerCase() || norm === v.label.toLowerCase()) return v.id;
  }
  return null;
}

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;

/** Every unique lowercased email found anywhere in a tab's cells. */
function emailsInGrid(grid: string[][]): string[] {
  const found = new Set<string>();
  for (const row of grid) {
    for (const cell of row) {
      const matches = String(cell ?? "").match(EMAIL_RE);
      if (matches) for (const m of matches) found.add(m.toLowerCase());
    }
  }
  return [...found];
}

// ---------------------------------------------------------------------------
// Read desired state from the sheet
// ---------------------------------------------------------------------------

export interface SheetAccess {
  /** email → the set of views it should have, from the tabs it appears on. */
  desired: Map<string, Set<ViewMode>>;
  /** Tabs that mapped to a view, with how many emails each contributed. */
  recognizedTabs: { title: string; view: ViewMode; emailCount: number }[];
  /** Tabs that named nothing (ignored). Surfaced so a typo'd tab is visible. */
  unknownTabs: string[];
  /** Emails dropped for not matching the configured sign-in domain. */
  rejectedByDomain: string[];
}

/**
 * Read the spreadsheet into the desired allow-map. One values.get per mapped
 * tab (there are ~13 views at most, well under any quota concern).
 */
export async function readSheetAccess(spreadsheetId: string): Promise<SheetAccess> {
  const titles = await getSheetNames(spreadsheetId);
  const domain = allowedDomain();

  const desired = new Map<string, Set<ViewMode>>();
  const recognizedTabs: SheetAccess["recognizedTabs"] = [];
  const unknownTabs: string[] = [];
  const rejectedByDomain = new Set<string>();

  for (const title of titles) {
    const view = resolveTabView(title);
    if (!view) {
      unknownTabs.push(title);
      continue;
    }
    // Quote the tab name so titles with spaces/punctuation read correctly; a
    // literal single quote inside a Sheets range is escaped by doubling it.
    const grid = await getSheetValues(spreadsheetId, `'${title.replace(/'/g, "''")}'`);
    let count = 0;
    for (const email of emailsInGrid(grid)) {
      if (domain && !email.endsWith(`@${domain}`)) {
        rejectedByDomain.add(email);
        continue;
      }
      let set = desired.get(email);
      if (!set) {
        set = new Set<ViewMode>();
        desired.set(email, set);
      }
      set.add(view);
      count++;
    }
    recognizedTabs.push({ title, view, emailCount: count });
  }

  return {
    desired,
    recognizedTabs,
    unknownTabs,
    rejectedByDomain: [...rejectedByDomain],
  };
}

// ---------------------------------------------------------------------------
// Diff
// ---------------------------------------------------------------------------

export interface AccessDiff {
  creates: { email: string; views: ViewMode[] }[];
  updates: { email: string; from: ViewMode[]; to: ViewMode[] }[];
  deletes: { email: string; views: ViewMode[] }[];
  /** Emails in the sheet that are currently admins - left untouched. */
  skippedAdmins: string[];
  recognizedTabs: SheetAccess["recognizedTabs"];
  unknownTabs: string[];
  rejectedByDomain: string[];
  /** Current member count, for the mass-revoke guard and the UI summary. */
  memberCount: number;
}

/** True when two view lists hold the same set (order-independent). */
function sameViews(a: ViewMode[], b: ViewMode[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((v) => set.has(v));
}

const sortViews = (s: Iterable<ViewMode>): ViewMode[] => [...s].sort();

/**
 * Compare the sheet's desired state against the current allowlist and return
 * the changes needed. Admin rows are excluded from every bucket. Throws when
 * the sheet clearly failed to load meaningfully (no mapped tab, or not a single
 * email) so an unreadable sheet can never be applied as "delete everyone".
 */
export async function computeAccessDiff(sheet: SheetAccess): Promise<AccessDiff> {
  if (sheet.recognizedTabs.length === 0) {
    throw new Error(
      "No tab in the sheet matches a Galaxia view. Name the tabs after the tabs in Galaxia (Budget, Contacts, Gantt, Wiki, …) and try again."
    );
  }
  if (sheet.desired.size === 0) {
    throw new Error(
      "The sheet's view tabs contain no email addresses. Refusing to sync, since applying this would revoke everyone."
    );
  }

  const current = await listHudUsers();
  const byEmail = new Map<string, HudUser>(current.map((u) => [u.email.toLowerCase(), u]));
  const members = current.filter((u) => u.role !== "admin");

  const creates: AccessDiff["creates"] = [];
  const updates: AccessDiff["updates"] = [];
  const deletes: AccessDiff["deletes"] = [];
  const skippedAdmins: string[] = [];

  // Adds + updates, driven by the sheet.
  for (const [email, viewSet] of sheet.desired) {
    const to = sortViews(viewSet);
    const existing = byEmail.get(email);
    if (!existing) {
      creates.push({ email, views: to });
      continue;
    }
    if (existing.role === "admin") {
      skippedAdmins.push(email);
      continue;
    }
    if (!sameViews(existing.allowedViews, to)) {
      updates.push({ email, from: sortViews(existing.allowedViews), to });
    }
  }

  // Revokes: members with a row but no presence anywhere in the sheet.
  for (const m of members) {
    if (!sheet.desired.has(m.email.toLowerCase())) {
      deletes.push({ email: m.email, views: sortViews(m.allowedViews) });
    }
  }

  return {
    creates,
    updates,
    deletes,
    skippedAdmins,
    recognizedTabs: sheet.recognizedTabs,
    unknownTabs: sheet.unknownTabs,
    rejectedByDomain: sheet.rejectedByDomain,
    memberCount: members.length,
  };
}

/** Total number of mutating actions in a diff. */
export function diffChangeCount(d: AccessDiff): number {
  return d.creates.length + d.updates.length + d.deletes.length;
}

// ---------------------------------------------------------------------------
// Apply
// ---------------------------------------------------------------------------

export interface ApplyResult {
  created: number;
  updated: number;
  deleted: number;
  errors: { email: string; error: string }[];
}

/**
 * Apply a diff. Creates land view-only (editableViews: []). Updates set
 * allowedViews to the sheet's set and leave editableViews untouched, so
 * hand-granted edit rights survive (updateHudUser re-intersects them with the
 * new allowed set). A per-row failure is collected, not thrown, so one bad
 * address doesn't abort the rest of the run.
 */
export async function applyAccessDiff(diff: AccessDiff): Promise<ApplyResult> {
  const result: ApplyResult = { created: 0, updated: 0, deleted: 0, errors: [] };

  for (const c of diff.creates) {
    try {
      await addHudUser({
        email: c.email,
        role: "member",
        allowedViews: c.views,
        editableViews: [],
      });
      result.created++;
    } catch (e) {
      result.errors.push({ email: c.email, error: e instanceof Error ? e.message : "create failed" });
    }
  }

  for (const u of diff.updates) {
    try {
      await updateHudUser(u.email, { allowedViews: u.to });
      result.updated++;
    } catch (e) {
      result.errors.push({ email: u.email, error: e instanceof Error ? e.message : "update failed" });
    }
  }

  for (const d of diff.deletes) {
    try {
      await removeHudUser(d.email);
      result.deleted++;
    } catch (e) {
      result.errors.push({ email: d.email, error: e instanceof Error ? e.message : "delete failed" });
    }
  }

  return result;
}
