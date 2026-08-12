/**
 * Extract actionable tasks from a note using Claude Haiku.
 *
 * POST /api/notes/extract-tasks
 * Body: { noteId, content, title }
 * Returns: { success: true, suggestions: [...] }
 */

import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { env } from "@/lib/env";
import { listProjects, listMembers } from "@/lib/pm-store";

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { content, title } = await req.json();

  if (!content?.trim()) {
    return NextResponse.json({ error: "content required" }, { status: 400 });
  }

  try {
    // Load current projects and members so Claude has accurate context
    const [projects, members] = await Promise.all([listProjects(), listMembers()]);
    const projectList = projects.map((p) => `${p.identifier} (${p.name})`).join(", ");
    const memberList = members.map((m) => m.name).join(", ");
    const today = new Date().toISOString().split("T")[0];

    const aiRes = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "claude-haiku-4-5-20251001",
        max_tokens: 2000,
        messages: [
          {
            role: "user",
            content: `You extract actionable tasks from meeting notes. Return ONLY a JSON array — no markdown fences, no explanation, no other text.

Team members: ${memberList}
Projects: ${projectList}
Valid priorities: urgent, high, medium, low, none
Today's date: ${today}

For each actionable task you find, return an object with these fields:
{ "name": "concise task title", "description": "one-line description", "assignee": "full member name or empty string if unclear", "project": "project identifier from the Projects list above, or empty string if unclear", "priority": "medium", "targetDate": "YYYY-MM-DD or null" }

Rules:
- Only extract concrete, actionable tasks — not vague ideas or discussion topics.
- Infer the assignee from context (who volunteered, who was asked, whose area it is).
- Infer the project from context (what initiative does this relate to).
- If timing clues exist ("by next Friday", "end of month", "before the conference"), calculate the date relative to today.
- Default priority to "medium" unless urgency is clear from context.
- Return an empty array [] if there are no actionable tasks.

Title: ${title || "Untitled"}

${content}`,
          },
        ],
      }),
    });

    if (!aiRes.ok) {
      const err = await aiRes.text();
      return NextResponse.json({ error: `Claude API: ${err.slice(0, 200)}` }, { status: 500 });
    }

    const aiData = await aiRes.json();
    const raw = aiData.content?.[0]?.text?.trim() || "[]";

    // Strip markdown fences if Claude wraps the response
    const cleaned = raw.replace(/^```(?:json)?\n?/, "").replace(/\n?```$/, "");

    let suggestions: unknown[];
    try {
      suggestions = JSON.parse(cleaned);
      if (!Array.isArray(suggestions)) suggestions = [];
    } catch {
      return NextResponse.json({ error: "Failed to parse AI response", raw: cleaned }, { status: 500 });
    }

    return NextResponse.json({ success: true, suggestions });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed" },
      { status: 500 }
    );
  }
}
