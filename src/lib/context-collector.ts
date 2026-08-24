/**
 * Context Collector - gathers cross-system state before each Claude call.
 *
 * 1. Haiku classifies the user's intent into system domains
 * 2. Relevant state is fetched from Turso (tasks, newsletters, etc.)
 * 3. A concise text block is returned to append to the system prompt
 *
 * This is server-side only - imported by the chat API route.
 */

import { env } from "@/lib/env";
import { MODEL_USAGE } from "@/lib/model-config";
import * as store from "@/lib/pm-store";
import type { TaskOutput } from "@/types/pm";

// ---------------------------------------------------------------------------
// Intent Classification (Haiku - fast, cheap)
// ---------------------------------------------------------------------------

const VALID_DOMAINS: TaskOutput[] = [
  "wiki",
  "website",
  "pd-site",
  "social",
  "email",
  "document",
  "event",
  "code",
  "newsletter",
];

/**
 * Classify a user message into relevant system domains using Haiku.
 * Returns an array of TaskOutput domains (e.g. ["website", "newsletter"]).
 */
async function classifyIntent(userMessage: string): Promise<TaskOutput[]> {
  const apiKey = env.ANTHROPIC_API_KEY;
  if (!apiKey) return [];

  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: MODEL_USAGE.classify_intent.model,
        max_tokens: MODEL_USAGE.classify_intent.maxTokens,
        messages: [
          {
            role: "user",
            content: `Classify this user request into one or more of these domains: ${VALID_DOMAINS.join(", ")}.

User message: "${userMessage}"

Return ONLY a JSON array of matching domain strings. If none match clearly, return []. Examples:
- "Write a blog post about grading" → ["website"]
- "Draft a social post and add it to the newsletter" → ["social", "newsletter"]
- "Create a wiki page about our new policy" → ["wiki"]
- "What's on my calendar?" → ["event"]
- "Update the task status" → []`,
          },
        ],
      }),
    });

    if (!res.ok) return [];

    const data = (await res.json()) as {
      content: Array<{ type: string; text?: string }>;
    };
    const text = data.content?.[0]?.text?.trim() || "[]";

    // Extract JSON array from response (handle markdown code blocks)
    const jsonMatch = text.match(/\[[\s\S]*?\]/);
    if (!jsonMatch) return [];

    const parsed = JSON.parse(jsonMatch[0]) as string[];
    return parsed.filter((d): d is TaskOutput =>
      VALID_DOMAINS.includes(d as TaskOutput)
    );
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Context Gathering (Turso queries)
// ---------------------------------------------------------------------------

interface HUDContext {
  domains: TaskOutput[];
  matchingTasks: Array<{
    id: string;
    projectId: string;
    name: string;
    stateGroup: string;
    stateName: string;
    output: TaskOutput[];
  }>;
  newsletterDraft: { id: string; subject: string; sectionCount: number } | null;
  openPRCount: number;
}

/**
 * Fetch relevant Galaxia state based on classified domains.
 * Keeps queries light - only names, states, and output fields.
 */
async function fetchContext(domains: TaskOutput[]): Promise<HUDContext> {
  const context: HUDContext = {
    domains,
    matchingTasks: [],
    newsletterDraft: null,
    openPRCount: 0,
  };

  try {
    // Always fetch tasks that match any of the classified domains
    if (domains.length > 0) {
      const allTasks = await store.listTasks();
      context.matchingTasks = allTasks
        .filter(
          (t) =>
            t.stateGroup !== "completed" &&
            t.stateGroup !== "cancelled" &&
            t.output.some((o) => domains.includes(o))
        )
        .map((t) => ({
          id: t.id,
          projectId: t.projectId,
          name: t.name,
          stateGroup: t.stateGroup,
          stateName: t.stateName,
          output: t.output,
        }));
    }

    // If newsletter is relevant, fetch the latest draft
    if (
      domains.includes("newsletter") ||
      domains.includes("website") ||
      domains.includes("social")
    ) {
      const newsletters = await store.listNewsletters();
      const draft = newsletters.find((n) => n.status === "draft");
      if (draft) {
        context.newsletterDraft = {
          id: draft.id,
          subject: draft.subject || "(untitled)",
          sectionCount: draft.sections?.length || 0,
        };
      }
    }

    // Fetch open PR count (lightweight)
    if (domains.includes("website") || domains.includes("pd-site")) {
      try {
        const res = await fetch(
          `https://api.github.com/repos/${env.GITHUB_OWNER}/${env.GITHUB_REPO}/pulls?state=open&per_page=100`,
          {
            headers: {
              Authorization: `Bearer ${env.GITHUB_TOKEN}`,
              Accept: "application/vnd.github+json",
            },
          }
        );
        if (res.ok) {
          const data = await res.json();
          context.openPRCount = Array.isArray(data) ? data.length : 0;
        }
      } catch {
        // Non-critical - just skip PR count
      }
    }
  } catch {
    // If context gathering fails, return empty context - chat still works
  }

  return context;
}

// ---------------------------------------------------------------------------
// Format Context Block
// ---------------------------------------------------------------------------

function formatContextBlock(context: HUDContext): string {
  const lines: string[] = ["\n\n## Current Galaxia State (auto-populated)"];

  if (context.matchingTasks.length > 0) {
    lines.push("### Relevant Active Tasks");
    for (const t of context.matchingTasks.slice(0, 10)) {
      lines.push(
        `- "${t.name}" - ${t.stateName} - outputs: [${t.output.join(", ")}]`
      );
    }
    if (context.matchingTasks.length > 10) {
      lines.push(
        `  _(${context.matchingTasks.length - 10} more tasks not shown)_`
      );
    }
  }

  if (context.newsletterDraft) {
    lines.push("### Newsletter Pipeline");
    lines.push(
      `- "${context.newsletterDraft.subject}" - draft, ${context.newsletterDraft.sectionCount} sections (ID: ${context.newsletterDraft.id})`
    );
  }

  if (context.openPRCount > 0) {
    lines.push(`### Open PRs: ${context.openPRCount}`);
  }

  // Only return if we actually have useful context
  if (lines.length <= 1) return "";
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Gather cross-system context for a chat turn.
 * Returns a text block to append to the system prompt (empty string if nothing relevant).
 */
export async function gatherContext(userMessage: string): Promise<string> {
  const domains = await classifyIntent(userMessage);
  if (domains.length === 0) return "";

  const context = await fetchContext(domains);
  return formatContextBlock(context);
}
