/**
 * Generate a summary for a note using Claude Haiku.
 *
 * POST /api/notes/summarize
 * Body: { noteId, content, title }
 */

import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { env } from "@/lib/env";
import { updateNote } from "@/lib/pm-store";

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { noteId, content, title } = await req.json();

  if (!noteId || !content?.trim()) {
    return NextResponse.json({ error: "noteId and content required" }, { status: 400 });
  }

  try {
    const aiRes = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "claude-haiku-4-5-20251001",
        max_tokens: 400,
        messages: [
          {
            role: "user",
            content: `Summarize these meeting/session notes into 3-5 bullet points capturing the key decisions, action items, and important information. Be concise and actionable.\n\nTitle: ${title || "Untitled"}\n\nNotes:\n${content}`,
          },
        ],
      }),
    });

    if (!aiRes.ok) {
      const err = await aiRes.text();
      return NextResponse.json({ error: `Claude API: ${err.slice(0, 200)}` }, { status: 500 });
    }

    const aiData = await aiRes.json();
    const summary = aiData.content?.[0]?.text?.trim() || "";

    await updateNote(noteId, { summary });

    return NextResponse.json({ success: true, summary });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed" },
      { status: 500 }
    );
  }
}
