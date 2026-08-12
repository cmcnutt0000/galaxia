/**
 * Suggest a pull-request title for the current staged changes using Claude Haiku.
 *
 * POST /api/staging/suggest-title
 * Body: { files?: { path: string; action: string }[] }
 *   - If files are omitted, the current staging session is read from the droplet.
 * Returns: { title: string }
 */

import { NextResponse } from "next/server";
import { requireView } from "@/lib/require-view";
import { env } from "@/lib/env";
import { MODEL_USAGE } from "@/lib/model-config";
import * as previewServer from "@/lib/tools/preview-server";

interface FileEntry {
  path: string;
  action: string;
}

export async function POST(req: Request) {
  const gate = await requireView("staging");
  if (gate instanceof NextResponse) return gate;

  if (!env.ANTHROPIC_API_KEY) {
    return NextResponse.json(
      { error: "ANTHROPIC_API_KEY is not set" },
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

  const { model, maxTokens } = MODEL_USAGE.suggest_pr_title;

  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        system:
          "You write concise, conventional git pull-request titles for an " +
          "educational nonprofit's website repo. Given a list of changed " +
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
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      return NextResponse.json(
        { error: `Anthropic ${res.status}: ${errText}` },
        { status: 502 }
      );
    }

    const data = await res.json();
    const raw: string =
      data.content?.find((b: { type: string }) => b.type === "text")?.text ?? "";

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
