/**
 * Funding sources from Google Sheets + Haiku enrichment.
 *
 * GET  /api/budget/funding       — Read raw funding sources from spreadsheet
 * POST /api/budget/funding       — Enrich with Haiku (geocode, categorize, analyze)
 *
 * Looks for a sheet tab matching "funding" in the budget spreadsheet.
 * Columns: Name | Location | Amount | Description | Year(s)
 */

import { NextRequest, NextResponse } from "next/server";
import { requireView } from "@/lib/require-view";
import { env } from "@/lib/env";
import { getSheetValues, getSheetNames } from "@/lib/google-sheets";
import { getOrgProfile } from "@/lib/financials/classify";
import { MODELS } from "@/lib/model-config";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface FundingSource {
  id: string;
  name: string;
  location: string;
  amount: number;
  description: string;
  years: string;
  rawStatus: string; // from the spreadsheet Status column
}

export interface EnrichedFunding extends FundingSource {
  state: string; // two-letter code
  city: string;
  type: "federal" | "foundation" | "individual" | "district" | "international" | "other";
  status: "confirmed" | "likely" | "exploratory";
  summary: string;
}

export interface FundingAnalysis {
  sources: EnrichedFunding[];
  insights: {
    totalProjected: number;
    byType: { type: string; total: number; count: number }[];
    byYear: { year: string; total: number }[];
    recommendations: string[];
  };
  generatedAt: string;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function parseAmount(val: unknown): number {
  if (typeof val === "number") return val;
  if (!val) return 0;
  const s = String(val).replace(/[$,\s]/g, "").replace(/\(([^)]+)\)/, "-$1");
  const n = parseFloat(s);
  return isNaN(n) ? 0 : n;
}

// ---------------------------------------------------------------------------
// Cache
// ---------------------------------------------------------------------------

let cache: { data: FundingSource[]; ts: number } | null = null;
const CACHE_TTL = 5 * 60 * 1000;

// ---------------------------------------------------------------------------
// GET — raw sheet data
// ---------------------------------------------------------------------------

export async function GET(req: NextRequest) {
  const gate = await requireView("budget");
  if (gate instanceof NextResponse) return gate;

  const refresh = req.nextUrl.searchParams.get("refresh") === "1";

  if (!refresh && cache && Date.now() - cache.ts < CACHE_TTL) {
    return NextResponse.json({ sources: cache.data });
  }

  const sheetId = env.GOOGLE_SHEETS_BUDGET_ID;
  if (!sheetId || !env.GOOGLE_SERVICE_ACCOUNT_EMAIL || !env.GOOGLE_SERVICE_ACCOUNT_KEY) {
    return NextResponse.json({ error: "Google Sheets not configured" }, { status: 500 });
  }

  try {
    const sheetNames = await getSheetNames(sheetId);
    const fundingSheet = sheetNames.find((n) => /funding/i.test(n));

    if (!fundingSheet) {
      return NextResponse.json(
        { error: `No "Funding" tab found. Available sheets: ${sheetNames.join(", ")}` },
        { status: 404 }
      );
    }

    const rows = await getSheetValues(sheetId, `'${fundingSheet}'!A:F`);
    if (rows.length < 2) {
      return NextResponse.json({ sources: [] });
    }

    const sources: FundingSource[] = [];
    // Skip header row(s) — Columns: Name | Location | Amount | Description | Year(s) | Status
    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];
      if (!row || !row[0]) continue;

      const name = String(row[0] || "").trim();
      if (!name) continue;

      sources.push({
        id: String(i),
        name,
        location: String(row[1] || "").trim(),
        amount: parseAmount(row[2]),
        description: String(row[3] || "").trim(),
        years: String(row[4] || "").trim(),
        rawStatus: String(row[5] || "").trim().toLowerCase(),
      });
    }

    cache = { data: sources, ts: Date.now() };
    return NextResponse.json({ sources });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to fetch funding data" },
      { status: 500 }
    );
  }
}

// ---------------------------------------------------------------------------
// POST — Haiku enrichment
// ---------------------------------------------------------------------------

export async function POST(req: NextRequest) {
  // Read-only AI analysis of funding sources — no mutation, so view access is
  // enough (not gated as a write).
  const gate = await requireView("budget");
  if (gate instanceof NextResponse) return gate;

  const { sources } = (await req.json()) as { sources: FundingSource[] };

  if (!sources?.length) {
    return NextResponse.json({ error: "No funding sources to analyze" }, { status: 400 });
  }

  const sourceList = sources
    .map((s, i) => `${i + 1}. "${s.name}" | Location: ${s.location || "unknown"} | Amount: $${s.amount.toLocaleString()} | Description: ${s.description || "none"} | Years: ${s.years || "unknown"} | Status: ${s.rawStatus || "unknown"}`)
    .join("\n");

  const org = await getOrgProfile();
  const orgName = org.name || "this organization";

  const prompt = `You are a funding analyst for ${orgName}, a small organization. Analyze these funding sources and return structured data.

## Funding Sources
${sourceList}

## Instructions

For each source, determine:
1. **state** — Two-letter US state code where the funder is based (e.g., "OH", "DC", "NY"). Use "DC" for federal. If truly unknown, leave "".
2. **city** — City name if identifiable, otherwise leave as the location string or "".
3. **type** — One of: federal, foundation, individual, district, international, other
4. **status** — Use the Status value from the data above. Map it to one of: confirmed, likely, exploratory. If the value says "confirmed" use "confirmed", if "likely" use "likely", if "exploratory" use "exploratory". For unknown/empty, infer from context.
5. **summary** — One sentence describing this funding source's relevance to ${orgName}.

Then provide an overall analysis:
- **totalProjected** — Sum of all amounts
- **byType** — Totals grouped by funding type
- **byYear** — Totals grouped by year (extract years from the "Years" field; if a range like "2025-2027", split evenly across years)
- **recommendations** — 2-4 actionable next steps for funding diversification

Respond in this exact JSON format (no markdown fences, raw JSON only):
{
  "sources": [
    {
      "id": "1",
      "name": "...",
      "location": "...",
      "amount": 0,
      "description": "...",
      "years": "...",
      "rawStatus": "...",
      "state": "XX",
      "city": "...",
      "type": "foundation",
      "status": "confirmed",
      "summary": "..."
    }
  ],
  "insights": {
    "totalProjected": 0,
    "byType": [{"type": "foundation", "total": 0, "count": 0}],
    "byYear": [{"year": "2026", "total": 0}],
    "recommendations": ["..."]
  }
}`;

  try {
    const aiRes = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: MODELS.fast,
        max_tokens: 4096,
        messages: [{ role: "user", content: prompt }],
      }),
    });

    if (!aiRes.ok) {
      const err = await aiRes.text();
      return NextResponse.json(
        { error: `Claude API: ${err.slice(0, 200)}` },
        { status: 500 }
      );
    }

    const aiData = await aiRes.json();
    const text = aiData.content?.[0]?.type === "text" ? aiData.content[0].text : "";

    const cleaned = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
    const analysis: FundingAnalysis = JSON.parse(cleaned);
    analysis.generatedAt = new Date().toISOString();

    return NextResponse.json(analysis);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to analyze funding" },
      { status: 500 }
    );
  }
}
