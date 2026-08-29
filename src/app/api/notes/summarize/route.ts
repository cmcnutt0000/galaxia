/**
 * Generate a summary for a note using the configured fast model.
 *
 * POST /api/notes/summarize
 * Body: { noteId, content, title }
 */

import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { generateText } from "@/lib/ai";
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
    const summary = await generateText({
        profile: "fast",
        maxTokens: 400,
        messages: [
          {
            role: "user",
            content: `Summarize these meeting/session notes into 3-5 bullet points capturing the key decisions, action items, and important information. Be concise and actionable.\n\nTitle: ${title || "Untitled"}\n\nNotes:\n${content}`,
          },
        ],
    });

    await updateNote(noteId, { summary });

    return NextResponse.json({ success: true, summary });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed" },
      { status: 500 }
    );
  }
}
