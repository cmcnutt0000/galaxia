/**
 * Agent Suggest API - fast Haiku-powered suggestions from Galaxia events.
 *
 * POST /api/agent-suggest
 * Body: { event: HUDEvent }
 *
 * Returns suggested follow-up actions based on what just happened.
 * Uses Haiku for speed (~300ms) and cost (~$0.001).
 */

import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { env } from "@/lib/env";
import { MODEL_USAGE } from "@/lib/model-config";
import * as store from "@/lib/pm-store";
import type { HUDEvent } from "@/lib/event-bus";

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { event } = (await req.json()) as { event: HUDEvent };
  if (!event?.type) {
    return NextResponse.json({ error: "Missing event" }, { status: 400 });
  }

  const apiKey = env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ suggestions: [] });
  }

  try {
    // Gather minimal context
    const newsletters = await store.listNewsletters();
    const draft = newsletters.find((n) => n.status === "draft");

    const contextLines: string[] = [];
    if (draft) {
      contextLines.push(`Newsletter draft: "${draft.subject}" (${draft.sections?.length || 0} sections, ID: ${draft.id})`);
    }

    let eventDescription = "";
    switch (event.type) {
      case "task_completed":
        eventDescription = `Task "${event.taskName}" was marked complete. Its output destinations are: [${event.outputs.join(", ")}].`;
        break;
      case "pr_merged":
        eventDescription = `PR #${event.prNumber} "${event.title}" was merged. Files changed: ${event.files.slice(0, 5).join(", ")}`;
        break;
      case "article_published":
        eventDescription = `Article "${event.title}" was published at ${event.path}.`;
        break;
      case "newsletter_section_added":
        eventDescription = `A newsletter section "${event.sectionTitle}" was added.`;
        break;
    }

    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: MODEL_USAGE.suggest_actions.model,
        max_tokens: MODEL_USAGE.suggest_actions.maxTokens,
        messages: [
          {
            role: "user",
            content: `You are a helpful assistant for a nonprofit operations team. Given this event and context, suggest 0-3 follow-up actions.

Event: ${eventDescription}
Context: ${contextLines.join(". ") || "No additional context."}

Return ONLY a JSON array of objects with: system (gantt|wiki|social|calendar), action, label (short button text), reason (one sentence).
Do NOT suggest newsletter actions - newsletter inclusion is handled separately.
If no follow-ups are relevant, return [].
Example: [{"system":"wiki","action":"create_page","label":"Document in wiki","reason":"Capture what changed for the team"}]`,
          },
        ],
      }),
    });

    if (!res.ok) {
      return NextResponse.json({ suggestions: [] });
    }

    const data = (await res.json()) as {
      content: Array<{ type: string; text?: string }>;
    };
    const text = data.content?.[0]?.text?.trim() || "[]";
    const jsonMatch = text.match(/\[[\s\S]*?\]/);
    let suggestions: Array<Record<string, unknown>> = [];
    try { if (jsonMatch) suggestions = JSON.parse(jsonMatch[0]); } catch { /* malformed AI response */ }

    // Newsletter inclusion is handled by the dedicated completion prompt, so
    // drop any newsletter suggestions here to avoid a duplicate ask.
    suggestions = suggestions.filter((s) => s.system !== "newsletter");

    return NextResponse.json({ suggestions });
  } catch {
    return NextResponse.json({ suggestions: [] });
  }
}
