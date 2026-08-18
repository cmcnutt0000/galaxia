/**
 * Generate the access-sheet template into the linked spreadsheet.
 *
 * POST /api/admin/access-sync/template — admin only. Creates any missing tabs
 * (an instructions tab + one per Galaxia section) and seeds the new section tabs
 * with the members who currently have that section. Existing tabs are left as-is.
 *
 * Requires the service account to have EDIT access on the sheet (it writes tabs
 * and rows), unlike the read-only sync itself.
 */

import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/require-view";
import { buildAccessTemplate } from "@/lib/access-sheet-template";
import { env } from "@/lib/env";

export const runtime = "nodejs";

export async function POST() {
  const gate = await requireAdmin();
  if (gate instanceof NextResponse) return gate;

  const spreadsheetId = env.GOOGLE_SHEETS_ACCESS_ID;
  if (!spreadsheetId) {
    return NextResponse.json(
      {
        error:
          "GOOGLE_SHEETS_ACCESS_ID is not set. Create a blank Google Sheet, share it with the service account as Editor, then paste its id in Admin → Integrations → Access.",
      },
      { status: 400 }
    );
  }

  try {
    const result = await buildAccessTemplate(spreadsheetId);
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : "Failed to build template" },
      { status: 500 }
    );
  }
}
