/**
 * AI spending audit - flags oddities in indirect and general fund expenses.
 *
 * POST /api/budget/audit
 * Body: { transactions }
 *
 * Sends indirect + general expenses to Claude to identify:
 * - Unusual or unexpected purchases
 * - Potential duplicate or redundant subscriptions
 * - Services that may no longer be needed
 * - Anything that doesn't fit the org's mission
 */

import { NextRequest, NextResponse } from "next/server";
import { requireView } from "@/lib/require-view";
import { env } from "@/lib/env";
import { MODELS } from "@/lib/model-config";
import { getOrgProfile } from "@/lib/financials/classify";

export interface AuditItem {
  description: string;
  amount: string;
  date: string;
  flag: "odd" | "duplicate" | "review" | "unused";
  reason: string;
}

export interface SpendingAudit {
  items: AuditItem[];
  clean: string;
  generatedAt: string;
}

function fmt(n: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n);
}

function sanitize(s: string): string {
  return s.replace(/["\\\n\r\t]/g, " ").replace(/\s+/g, " ").trim();
}

export async function POST(req: NextRequest) {
  const gate = await requireView("budget");
  if (gate instanceof NextResponse) return gate;

  const { transactions } = await req.json();

  // Filter to only indirect and general expenses
  const expenses = (transactions || []).filter(
    (t: { type: string; bucket: string }) =>
      t.type === "expense" && (t.bucket === "indirect" || t.bucket === "general")
  );

  if (!expenses.length) {
    return NextResponse.json(
      { error: "No indirect/general expenses to audit" },
      { status: 400 }
    );
  }

  const lines = expenses
    .map(
      (t: { date: string; description: string; amount: number; bucket: string; category: string }) =>
        `${t.date} | ${sanitize(t.description)} | ${fmt(Math.abs(t.amount))} | ${t.bucket} | ${t.category}`
    )
    .join("\n");

  const org = await getOrgProfile();
  const orgName = org.name || "this organization";

  const prompt = `You are an expense auditor for ${orgName}, a small organization. Review these indirect and general fund expenses for anything unusual.

## Context
- Indirect = grant/overhead costs (admin, software, office supplies)
- General = non-grant operational costs (travel, misc, donations, tech)
- Treat common business software and recurring services (payroll processing, bank fees, insurance, cloud/SaaS subscriptions) as expected.

## Expenses to Review
Date | Description | Amount | Bucket | Category
${lines}

## Instructions
Flag ONLY items that are genuinely worth a second look. Categories:
- "odd" — purchase that seems out of place for this organization
- "duplicate" — appears to be a duplicate charge or redundant with another service
- "review" — subscription or service that may no longer be needed
- "unused" — looks like it could be an accidental or forgotten charge

Do NOT flag:
- Normal payroll, travel, or office expenses
- Known software listed above
- One-time purchases under $50
- Things that are clearly grant-related work

For "clean", write one sentence summarizing the overall health of the spending.

Respond in this exact JSON (no markdown fences):
{
  "items": [
    {
      "description": "vendor or charge name",
      "amount": "$XX.XX",
      "date": "YYYY-MM-DD",
      "flag": "odd",
      "reason": "Short explanation why this stands out"
    }
  ],
  "clean": "Summary sentence"
}

If nothing looks unusual, return an empty items array. Be conservative — only flag things that genuinely deserve attention.`;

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
        max_tokens: 2048,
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
    const text =
      aiData.content?.[0]?.type === "text" ? aiData.content[0].text : "";

    let cleaned = text
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();

    // Repair truncated JSON
    if (!cleaned.endsWith("}")) {
      let inString = false;
      let escape = false;
      const stack: string[] = [];
      for (const ch of cleaned) {
        if (escape) { escape = false; continue; }
        if (ch === "\\") { escape = true; continue; }
        if (ch === '"') { inString = !inString; continue; }
        if (inString) continue;
        if (ch === "{" || ch === "[") stack.push(ch);
        if (ch === "}") stack.pop();
        if (ch === "]") stack.pop();
      }
      if (inString) cleaned += '"';
      cleaned = cleaned.replace(/,\s*$/, "");
      while (stack.length > 0) {
        const open = stack.pop();
        cleaned += open === "{" ? "}" : "]";
      }
    }

    const audit: SpendingAudit = JSON.parse(cleaned);
    audit.generatedAt = new Date().toISOString();

    return NextResponse.json(audit);
  } catch (e) {
    return NextResponse.json(
      {
        error:
          e instanceof Error ? e.message : "Failed to run spending audit",
      },
      { status: 500 }
    );
  }
}
