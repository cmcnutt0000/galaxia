/**
 * Generate the access-sheet template into a spreadsheet the org already owns.
 *
 * Rather than ship a hosted template (which every fork would have to re-own),
 * an admin creates a blank Google Sheet, shares it with the service account as
 * an editor, links its id, and Galaxia fills it in: an instructions tab plus one
 * tab per Galaxia section, seeded with whoever currently has that section so the
 * sheet starts as a faithful mirror of live access and shows the format by
 * example.
 *
 * Only MISSING tabs are created and seeded - an existing tab is never
 * overwritten, so re-running this to pick up a new Galaxia section is safe and
 * won't clobber a team's edits.
 */

import { listHudUsers } from "./access";
import { MANAGEABLE_VIEWS } from "@/types/views";
import { createSheetTabs, writeSheetRows } from "./google-sheets";

/** The instructions tab. Named so it doesn't collide with any section view. */
const README_TAB = "Read me first";

const README_ROWS: string[][] = [
  ["Galaxia access — how this sheet works"],
  [""],
  ["Each tab named after a Galaxia section (Budget, Contacts, Gantt, Wiki, …)"],
  ["lists who can open that section. Put one email per row under Email to grant"],
  ["access; delete a row to revoke it."],
  [""],
  ["• Someone removed from every section tab is removed from Galaxia entirely."],
  ["• Admins are managed inside Galaxia, not here — this sheet never changes them."],
  ["• New people are added view-only; edit rights are set in Galaxia."],
  ["• An admin reviews and applies changes under Admin → Users. It also syncs"],
  ["  automatically once a day."],
  [""],
  ["This tab is ignored by the sync."],
];

export interface TemplateResult {
  createdTabs: string[];
  /** Section tab → how many current members were seeded into it. */
  seeded: { tab: string; count: number }[];
  /** True when the sheet already had every tab (nothing to do). */
  alreadyComplete: boolean;
}

const quoteRange = (title: string, a1: string) => `'${title.replace(/'/g, "''")}'!${a1}`;

export async function buildAccessTemplate(spreadsheetId: string): Promise<TemplateResult> {
  const wanted = [README_TAB, ...MANAGEABLE_VIEWS.map((v) => v.label)];
  const created = await createSheetTabs(spreadsheetId, wanted);
  const createdLower = new Set(created.map((t) => t.toLowerCase()));

  // Seed only the tabs we just created, so we never overwrite existing content.
  const seeded: { tab: string; count: number }[] = [];

  if (createdLower.has(README_TAB.toLowerCase())) {
    await writeSheetRows(spreadsheetId, quoteRange(README_TAB, "A1"), README_ROWS);
  }

  const members = (await listHudUsers()).filter((u) => u.role !== "admin");
  for (const view of MANAGEABLE_VIEWS) {
    if (!createdLower.has(view.label.toLowerCase())) continue;
    const rows: string[][] = [["Email", "Name (optional)"]];
    for (const m of members) {
      if (m.allowedViews.includes(view.id)) rows.push([m.email, m.name || ""]);
    }
    await writeSheetRows(spreadsheetId, quoteRange(view.label, "A1"), rows);
    seeded.push({ tab: view.label, count: rows.length - 1 });
  }

  return {
    createdTabs: created,
    seeded,
    alreadyComplete: created.length === 0,
  };
}
