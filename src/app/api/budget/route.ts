/**
 * Budget data from Google Sheets.
 *
 * GET /api/budget
 * Returns: { buckets, transactions, confirmedProjections, balanceHistory, generalFund }
 *
 * The parsing lives in lib/financials/source.ts so the Financials tab can read
 * any year with the same code. This route keeps its long-standing quirk on
 * purpose: it always reads GOOGLE_SHEETS_BUDGET_ID (not the per-year id), which
 * is what BudgetView has always shown.
 *
 * Cached for 5 minutes; pass ?refresh=1 to bust cache.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireView } from "@/lib/require-view";
import { env } from "@/lib/env";
import { fetchBudgetYear } from "@/lib/financials/source";

let cache: { data: unknown; ts: number } | null = null;
const CACHE_TTL = 5 * 60 * 1000; // 5 minutes

export async function GET(req: NextRequest) {
  const gate = await requireView("budget");
  if (gate instanceof NextResponse) return gate;

  const refresh = req.nextUrl.searchParams.get("refresh") === "1";

  if (!refresh && cache && Date.now() - cache.ts < CACHE_TTL) {
    return NextResponse.json(cache.data);
  }

  if (!env.GOOGLE_SHEETS_BUDGET_ID || !env.GOOGLE_SERVICE_ACCOUNT_EMAIL || !env.GOOGLE_SERVICE_ACCOUNT_KEY) {
    return NextResponse.json({ error: "Google Sheets not configured" }, { status: 500 });
  }

  try {
    const data = await fetchBudgetYear({
      year: new Date().getFullYear(),
      sheetId: env.GOOGLE_SHEETS_BUDGET_ID,
    });
    if (!data) {
      return NextResponse.json({ error: "Google Sheets not configured" }, { status: 500 });
    }
    // Include the configured sheet id so the client can offer an "Open Sheet"
    // link without hardcoding it.
    const payload = { ...data, sheetId: env.GOOGLE_SHEETS_BUDGET_ID };
    cache = { data: payload, ts: Date.now() };
    return NextResponse.json(payload);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to fetch budget data" },
      { status: 500 }
    );
  }
}
