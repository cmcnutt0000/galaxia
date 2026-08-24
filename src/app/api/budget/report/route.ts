/**
 * AI-generated budget report using Claude Haiku.
 *
 * POST /api/budget/report
 * Body: { buckets, transactions }
 *
 * Sends a condensed financial summary to Haiku and returns structured
 * spending insights, flags, and recommendations.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireView } from "@/lib/require-view";
import { env } from "@/lib/env";
import { MODELS } from "@/lib/model-config";
import { getSheetValues, getSheetNames } from "@/lib/google-sheets";
import { getOrgProfile } from "@/lib/financials/classify";

interface ReportSection {
  title: string;
  items: string[];
}

export interface BudgetReport {
  summary: string;
  sections: ReportSection[];
  alerts: string[];
  generatedAt: string;
}

export async function POST(req: NextRequest) {
  const gate = await requireView("budget");
  if (gate instanceof NextResponse) return gate;

  const { buckets, transactions } = await req.json();

  if (!transactions?.length) {
    return NextResponse.json(
      { error: "No transaction data to analyze" },
      { status: 400 }
    );
  }

  // Build a condensed financial summary for the prompt.
  // We summarize rather than dumping raw rows to keep token usage low.
  const expenses = transactions.filter(
    (t: { type: string }) => t.type === "expense"
  );
  const income = transactions.filter(
    (t: { type: string }) => t.type === "income"
  );

  const totalExpense = expenses.reduce(
    (s: number, t: { amount: number }) => s + Math.abs(t.amount),
    0
  );
  const totalIncome = income.reduce(
    (s: number, t: { amount: number }) => s + t.amount,
    0
  );

  // Category breakdown
  const expenseByCategory = new Map<string, number>();
  const expenseByBucket = new Map<string, number>();
  const incomeByCategory = new Map<string, number>();
  for (const t of expenses) {
    expenseByCategory.set(
      t.category,
      (expenseByCategory.get(t.category) || 0) + Math.abs(t.amount)
    );
    expenseByBucket.set(
      t.bucket,
      (expenseByBucket.get(t.bucket) || 0) + Math.abs(t.amount)
    );
  }
  for (const t of income) {
    incomeByCategory.set(
      t.category,
      (incomeByCategory.get(t.category) || 0) + t.amount
    );
  }

  // Monthly spending trend
  const monthlySpend = new Map<string, { income: number; expense: number }>();
  for (const t of transactions) {
    const mo = t.date?.slice(0, 7);
    if (!mo) continue;
    const entry = monthlySpend.get(mo) || { income: 0, expense: 0 };
    if (t.type === "income") entry.income += t.amount;
    else entry.expense += Math.abs(t.amount);
    monthlySpend.set(mo, entry);
  }
  const monthlyLines = [...monthlySpend.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(
      ([mo, d]) =>
        `${mo}: income ${fmt(d.income)}, expenses ${fmt(d.expense)}, net ${fmt(d.income - d.expense)}`
    )
    .join("\n");

  // Missing receipts
  const missingReceipts = expenses.filter(
    (t: { receipt?: boolean }) => !t.receipt
  );
  const missingReceiptTotal = missingReceipts.reduce(
    (s: number, t: { amount: number }) => s + Math.abs(t.amount),
    0
  );

  // Fetch confirmed projected general fund income
  let confirmedProjectedLines = "No confirmed projected data";
  let confirmedProjectedTotal = 0;
  try {
    const sheetId = env.GOOGLE_SHEETS_BUDGET_ID;
    if (sheetId) {
      const sheetNames = await getSheetNames(sheetId);
      const confirmSheet = sheetNames.find((n: string) => /confirm.*projected/i.test(n));
      if (confirmSheet) {
        const rows = await getSheetValues(sheetId, `'${confirmSheet}'!A:D`);
        const items: string[] = [];
        for (let i = 1; i < rows.length; i++) {
          const row = rows[i];
          if (!row || !row[0]) continue;
          const desc = String(row[0] || "").trim();
          const credit = Number(row[2]) || 0;
          const debit = Math.abs(Number(row[3]) || 0);
          if (credit > 0) {
            confirmedProjectedTotal += credit;
            items.push(`${desc}: +${fmt(credit)}`);
          }
          if (debit > 0) items.push(`${desc}: -${fmt(debit)}`);
        }
        if (items.length > 0) {
          confirmedProjectedLines = items.join("\n") + `\nTotal confirmed projected income: ${fmt(confirmedProjectedTotal)}`;
        }
      }
    }
  } catch {
    // Non-critical - continue without projected data
  }

  // Bucket summary
  const bucketSummary = (buckets || [])
    .map(
      (b: {
        label: string;
        allocated: number;
        spent: number;
        remaining: number;
      }) =>
        `${b.label}: allocated ${fmt(b.allocated)}, spent ${fmt(b.spent)}, remaining ${fmt(b.remaining)} (${b.allocated > 0 ? ((b.spent / b.allocated) * 100).toFixed(0) : 0}% used)`
    )
    .join("\n");

  // Largest single expenses (sanitize descriptions to avoid breaking JSON in the AI response)
  const sanitize = (s: string) => s.replace(/["\\\n\r\t]/g, " ").replace(/\s+/g, " ").trim();
  const topExpenses = [...expenses]
    .sort(
      (a: { amount: number }, b: { amount: number }) =>
        Math.abs(b.amount) - Math.abs(a.amount)
    )
    .slice(0, 10)
    .map(
      (t: {
        date: string;
        description: string;
        amount: number;
        bucket: string;
        category: string;
      }) =>
        `${t.date} | ${sanitize(t.description)} | ${fmt(Math.abs(t.amount))} | ${t.bucket} | ${t.category}`
    )
    .join("\n");

  const org = await getOrgProfile();
  const orgName = org.name || "this organization";

  const prompt = `You are a financial analyst for ${orgName}, a small organization. Analyze this spending data and produce a clear, actionable report.

## Organization Context
- Three fund buckets: Direct (grant program costs), Indirect (grant overhead), General (non-grant operations)
- A small team, with general operations funded alongside any grants

## Tone Guidelines
- Be practical and constructive, not alarmist. This organization is actively managing its finances.
- Grant draw/reimbursement mismatches are a normal part of grant administration - draws sometimes run ahead of documented expenses. When you see a discrepancy, frame it as a bookkeeping task to reconcile (match pending expenses, update documentation) rather than a compliance crisis or liability risk.
- The general fund may show a negative current balance because grant draw surpluses sit in the same bank account. This is a timing issue, not insolvency. Always reference confirmed projected income when assessing general fund health.
- Focus alerts on genuinely actionable items the team should address soon, not worst-case regulatory scenarios.

## Financial Data

### Fund Buckets
${bucketSummary || "No bucket data available"}

### Monthly Trend
${monthlyLines || "No monthly data"}

### Expense Breakdown by Category
${[...expenseByCategory.entries()].sort((a, b) => b[1] - a[1]).map(([cat, amt]) => `${cat}: ${fmt(amt)} (${((amt / totalExpense) * 100).toFixed(1)}%)`).join("\n")}

### Income Breakdown by Category
${[...incomeByCategory.entries()].sort((a, b) => b[1] - a[1]).map(([cat, amt]) => `${cat}: ${fmt(amt)} (${((amt / totalIncome) * 100).toFixed(1)}%)`).join("\n")}

### Spending by Bucket
${[...expenseByBucket.entries()].map(([b, amt]) => `${b}: ${fmt(amt)}`).join("\n")}

### Top 10 Largest Expenses
${topExpenses}

### Confirmed Projected General Fund Income
These are confirmed grants and contracts that WILL arrive - they are awarded/signed, not speculative:
${confirmedProjectedLines}

IMPORTANT: The general fund "remaining" figure is the CURRENT cash position (bank balance minus grant money held in the same account). It may be negative because grant draw discrepancies temporarily reduce available general cash. The confirmed projected income above is awarded money that will resolve this deficit. Factor this into your analysis - the org is NOT insolvent if confirmed projected income covers the gap.

### Receipt Audit
${missingReceipts.length} expenses (${fmt(missingReceiptTotal)}) missing documentation out of ${expenses.length} total expenses.

### Totals
- Total income: ${fmt(totalIncome)}
- Total expenses: ${fmt(totalExpense)}
- Net: ${fmt(totalIncome - totalExpense)}
- Transaction count: ${transactions.length}

---

Respond in this exact JSON format (no markdown fences, just raw JSON):
{
  "summary": "2-3 sentence executive overview of the org's financial position",
  "sections": [
    {
      "title": "Section Title",
      "items": ["bullet point 1", "bullet point 2"]
    }
  ],
  "alerts": ["urgent item 1", "urgent item 2"]
}

Include exactly these 4 sections (no more):
1. "Spending Overview" - where money is going across buckets. 2-3 bullets max.
2. "Grant Health" - grant draw/reimbursement matching status, burn rate against the grant end date. 2-3 bullets max.
3. "General Fund" - current position, confirmed projected income, runway. 2-3 bullets max.
4. "Action Items" - specific things to do next. 2-4 bullets max.

Keep the summary to 1-2 sentences. Keep each bullet to one short sentence with a number. No filler, no hedging, no preamble. Write for a busy director - if a bullet doesn't have a specific number or action, cut it.`;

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
    const text =
      aiData.content?.[0]?.type === "text" ? aiData.content[0].text : "";

    // Parse the JSON response - handle potential truncation from token limits
    let cleaned = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();

    // If the response was truncated, try to repair the JSON
    if (!cleaned.endsWith("}")) {
      // Close any open strings, arrays, and objects
      // Count unmatched brackets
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
      // If we're in a string, close it
      if (inString) cleaned += '"';
      // Close any trailing comma + open structures
      cleaned = cleaned.replace(/,\s*$/, "");
      // Close open brackets in reverse
      while (stack.length > 0) {
        const open = stack.pop();
        cleaned += open === "{" ? "}" : "]";
      }
    }

    const report: BudgetReport = JSON.parse(cleaned);
    report.generatedAt = new Date().toISOString();

    return NextResponse.json(report);
  } catch (e) {
    return NextResponse.json(
      {
        error:
          e instanceof Error ? e.message : "Failed to generate budget report",
      },
      { status: 500 }
    );
  }
}

function fmt(n: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(n);
}
