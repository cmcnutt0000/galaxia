/**
 * How the ledger classifies the year's expenses, plus the organization profile.
 *
 * GET  /api/financials/classifications?year=2026
 *      Each Form 990 line in the year with its amount, the functions it lands
 *      in, and any rows the ledger can't classify. Derived, not stored — the
 *      sheet's own columns decide both the natural line and the function, so
 *      there is nothing here to edit.
 * POST /api/financials/classifications   body: { org: {...} }
 */

import { NextRequest, NextResponse } from "next/server";
import { requireView } from "@/lib/require-view";
import {
  getOrgProfile,
  saveOrgProfile,
  NATURAL_LINES,
  type OrgProfile,
} from "@/lib/financials/classify";
import { getPrograms, savePrograms, type ProgramConfig } from "@/lib/financials/programs";
import { budgetSheetForYear, fetchBudgetYear } from "@/lib/financials/source";
import { derive, allocateFunctional } from "@/lib/financials/statements";

export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const gate = await requireView("financials");
  if (gate instanceof NextResponse) return gate;

  const year = Number(req.nextUrl.searchParams.get("year")) || new Date().getFullYear();

  const org = await getOrgProfile();
  const programs = await getPrograms();

  const { id } = budgetSheetForYear(year);
  const raw = await fetchBudgetYear({ year, sheetId: id }).catch(() => null);
  const f = raw ? allocateFunctional(derive(raw)) : null;

  return NextResponse.json({
    year,
    lines: f?.rows ?? [],
    totals: f?.totals ?? null,
    gaps: f?.gaps ?? [],
    naturalLines: NATURAL_LINES,
    org,
    programs,
  });
}

export async function POST(req: NextRequest) {
  const gate = await requireView("financials", { write: true });
  if (gate instanceof NextResponse) return gate;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (body.org && typeof body.org === "object") {
    const org = await saveOrgProfile(body.org as Partial<OrgProfile>);
    return NextResponse.json({ org });
  }

  // The program taxonomy — which programs the book records and how each maps to
  // a 990 functional column — IS stored here. (The per-row natural line and
  // fund still come from the ledger's own columns and aren't editable.)
  if (Array.isArray(body.programs)) {
    const programs = await savePrograms(body.programs as ProgramConfig[]);
    return NextResponse.json({ programs });
  }

  return NextResponse.json(
    {
      error:
        "Nothing to save. The program taxonomy is editable here; per-row functional splits are read from the ledger's Grant Category and Program Category columns.",
    },
    { status: 400 }
  );
}
export async function DELETE() {
  return NextResponse.json(
    { error: "There is nothing stored to revert — the ledger decides the split." },
    { status: 400 }
  );
}
