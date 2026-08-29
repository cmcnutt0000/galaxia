/**
 * Suggest a pull-request title using the configured fast model.
 *
 * POST /api/staging/suggest-title
 * Body: { files?: { path: string; action: string }[] }
 *   - If files are omitted, the current staging session is read from the droplet.
 * Returns: { title: string }
 */

import { NextResponse } from "next/server";
import { requireView } from "@/lib/require-view";
import { generateText, hasAiConfig } from "@/lib/ai";
import { MODEL_USAGE } from "@/lib/model-config";
import * as previewServer from "@/lib/tools/preview-server";

interface FileEntry {
  path: string;
  action: string;
}

export async function POST(req: Request) {
  const gate = await requireView("staging");
  if (gate instanceof NextResponse) return gate;

  if (!hasAiConfig()) {
    return NextResponse.json(
      { error: "AI provider is not configured" },
      { status: 500 }
    );
  }

  // Prefer the file list the client already has; fall back to the live session.
  let files: FileEntry[] = [];
  try {
    const body = await req.json().catch(() => ({}));
    if (Array.isArray(body.files) && body.files.length) {
      files = body.files;
    } else {
      const staging = await previewServer.getSession();
      files = staging.files || [];
    }
  } catch {
    // fall through with whatever we have
  }

  if (!files.length) {
    return NextResponse.json(
      { error: "No staged changes to summarize" },
      { status: 400 }
    );
  }

  const fileLines = files
    .map((f) => `- ${f.action}: ${f.path}`)
    .join("\n");

  const { profile, maxTokens } = MODEL_USAGE.suggest_pr_title;

  try {
    const raw = await generateText({
        profile,
        maxTokens,
        system:
          "You write concise, conventional git pull-request titles for an " +
          "organization's website repository. Given a list of changed " +
          "files and their actions (create/modify/delete), reply with ONE " +
          "title and nothing else. Rules: imperative mood (e.g. \"Add\", " +
          "\"Update\", \"Fix\"), under 70 characters, no trailing period, no " +
          "surrounding quotes, no markdown. Infer the topic from the file " +
          "paths and names. Group related files into one coherent summary.",
        messages: [
          {
            role: "user",
            content: `Changed files:\n${fileLines}\n\nPR title:`,
          },
        ],
    });

    // Sanitize: single line, strip wrapping quotes, drop trailing period.
    const title = raw
      .trim()
      .split("\n")[0]
      .replace(/^["'`]+|["'`]+$/g, "")
      .replace(/\.$/, "")
      .trim()
      .slice(0, 100);

    if (!title) {
      return NextResponse.json(
        { error: "Model returned an empty title" },
        { status: 502 }
      );
    }

    return NextResponse.json({ title });
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message },
      { status: 500 }
    );
  }
}
