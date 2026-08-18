/**
 * Generate the Budget spreadsheet template into the linked budget sheet.
 *
 * POST /api/budget/template — admin only. Creates the `Ledger` register tab (if
 * missing) with the documented layout and example rows. Existing tabs are left
 * alone. Requires the service account to have EDIT access on the sheet.
 */

import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/require-view";
import { buildBudgetTemplate } from "@/lib/budget-template";
import { env } from "@/lib/env";

export const runtime = "nodejs";

export async function POST() {
  const gate = await requireAdmin();
  if (gate instanceof NextResponse) return gate;

  const spreadsheetId = env.GOOGLE_SHEETS_BUDGET_ID;
  if (!spreadsheetId) {
    return NextResponse.json(
      {
        error:
          "GOOGLE_SHEETS_BUDGET_ID is not set. Create a blank Google Sheet, share it with the service account as Editor, then paste its id in Admin → Integrations → Google & Finance.",
      },
      { status: 400 }
    );
  }

  try {
    const result = await buildBudgetTemplate(spreadsheetId);
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : "Failed to build budget template" },
      { status: 500 }
    );
  }
}
