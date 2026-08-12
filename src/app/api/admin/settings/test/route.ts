/**
 * POST /api/admin/settings/test — admin-only. Runs a lightweight authenticated
 * call against one integration using the currently-saved settings and reports
 * whether it works. Body: { test: "anthropic" | "deepgram" | "posthog" |
 * "google" | "github" | "preview" }.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/require-view";
import { env } from "@/lib/env";
import { MODELS } from "@/lib/model-config";
import { getSheetNames } from "@/lib/google-sheets";

type Result = { ok: boolean; message: string };

async function testAnthropic(): Promise<Result> {
  if (!env.ANTHROPIC_API_KEY) return { ok: false, message: "No API key set." };
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: MODELS.fast,
      max_tokens: 1,
      messages: [{ role: "user", content: "hi" }],
    }),
  });
  if (res.ok) return { ok: true, message: "Anthropic key works." };
  if (res.status === 401) return { ok: false, message: "Invalid API key (401)." };
  return { ok: false, message: `Anthropic returned ${res.status}.` };
}

async function testDeepgram(): Promise<Result> {
  if (!env.DEEPGRAM_API_KEY) return { ok: false, message: "No API key set." };
  const res = await fetch("https://api.deepgram.com/v1/projects", {
    headers: { Authorization: `Token ${env.DEEPGRAM_API_KEY}` },
  });
  if (res.ok) return { ok: true, message: "Deepgram key works." };
  if (res.status === 401) return { ok: false, message: "Invalid API key (401)." };
  return { ok: false, message: `Deepgram returned ${res.status}.` };
}

async function testPosthog(): Promise<Result> {
  if (!env.POSTHOG_PERSONAL_API_KEY) return { ok: false, message: "No personal API key set." };
  if (!env.POSTHOG_PROJECT_ID) return { ok: false, message: "No project ID set." };
  const host = env.POSTHOG_HOST.replace(/\/$/, "");
  const res = await fetch(`${host}/api/projects/${env.POSTHOG_PROJECT_ID}/`, {
    headers: { Authorization: `Bearer ${env.POSTHOG_PERSONAL_API_KEY}` },
  });
  if (res.ok) return { ok: true, message: "PostHog project reachable." };
  if (res.status === 401) return { ok: false, message: "Invalid personal API key (401)." };
  if (res.status === 404) return { ok: false, message: "Project not found (check the ID)." };
  return { ok: false, message: `PostHog returned ${res.status}.` };
}

async function testGoogle(): Promise<Result> {
  if (!env.GOOGLE_SERVICE_ACCOUNT_KEY || !env.GOOGLE_SERVICE_ACCOUNT_EMAIL) {
    return { ok: false, message: "Service account email and key are both required." };
  }
  if (!env.GOOGLE_SHEETS_BUDGET_ID) {
    return { ok: false, message: "Set a budget spreadsheet ID to test access." };
  }
  const names = await getSheetNames(env.GOOGLE_SHEETS_BUDGET_ID);
  return { ok: true, message: `Read the budget sheet (${names.length} tabs).` };
}

async function testGithub(): Promise<Result> {
  if (!env.GITHUB_TOKEN) return { ok: false, message: "No token set." };
  const headers = {
    Authorization: `Bearer ${env.GITHUB_TOKEN}`,
    Accept: "application/vnd.github+json",
  };
  if (env.GITHUB_OWNER && env.GITHUB_REPO) {
    const res = await fetch(
      `https://api.github.com/repos/${env.GITHUB_OWNER}/${env.GITHUB_REPO}`,
      { headers }
    );
    if (res.ok) return { ok: true, message: `Repo ${env.GITHUB_OWNER}/${env.GITHUB_REPO} reachable.` };
    if (res.status === 401) return { ok: false, message: "Invalid token (401)." };
    if (res.status === 404) return { ok: false, message: "Repo not found (check owner/repo or token scope)." };
    return { ok: false, message: `GitHub returned ${res.status}.` };
  }
  const res = await fetch("https://api.github.com/user", { headers });
  if (res.ok) return { ok: true, message: "Token works (set owner/repo to test repo access)." };
  return { ok: false, message: `GitHub returned ${res.status}.` };
}

async function testPreview(): Promise<Result> {
  if (!env.PREVIEW_SERVER_URL) return { ok: false, message: "No preview server URL set." };
  const url = env.PREVIEW_SERVER_URL.replace(/\/$/, "");
  const res = await fetch(url, {
    headers: env.PREVIEW_SERVER_SECRET
      ? { Authorization: `Bearer ${env.PREVIEW_SERVER_SECRET}` }
      : undefined,
  });
  if (res.status === 401 || res.status === 403) {
    return { ok: false, message: `Reachable but rejected the secret (${res.status}).` };
  }
  return { ok: true, message: `Preview server reachable (${res.status}).` };
}

const TESTS: Record<string, () => Promise<Result>> = {
  anthropic: testAnthropic,
  deepgram: testDeepgram,
  posthog: testPosthog,
  google: testGoogle,
  github: testGithub,
  preview: testPreview,
};

export async function POST(req: NextRequest) {
  const gate = await requireAdmin();
  if (gate instanceof NextResponse) return gate;

  try {
    const { test } = (await req.json()) as { test?: string };
    const run = test ? TESTS[test] : undefined;
    if (!run) return NextResponse.json({ error: "Unknown test" }, { status: 400 });
    const result = await run();
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json(
      { ok: false, message: e instanceof Error ? e.message : "Test failed" },
      { status: 200 }
    );
  }
}
