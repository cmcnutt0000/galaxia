/**
 * Action Plan types and parser.
 *
 * The assistant embeds follow-up recommendations in an HTML comment block at the end
 * of its response. This module extracts, types, and manages those actions.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ActionSystem =
  | "gantt"
  | "wiki"
  | "newsletter"
  | "calendar";

export interface PlannedAction {
  id: string;
  system: ActionSystem;
  action: string;
  params: Record<string, unknown>;
  reason: string;
  status: "pending" | "approved" | "rejected" | "executing" | "done" | "error";
  result?: unknown;
  error?: string;
}

// ---------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------

const ACTION_PLAN_RE = /<!--\s*ACTION_PLAN\s*([\s\S]*?)-->/;

let actionIdCounter = 0;

/**
 * Extract an ACTION_PLAN from the assistant's response text.
 * Returns the parsed actions and the cleaned text (with the comment removed).
 */
export function parseActionPlan(text: string): {
  actions: PlannedAction[];
  cleanText: string;
} {
  const match = text.match(ACTION_PLAN_RE);
  if (!match) return { actions: [], cleanText: text };

  const cleanText = text.replace(ACTION_PLAN_RE, "").trimEnd();

  try {
    const raw = JSON.parse(match[1].trim()) as Array<{
      system: ActionSystem;
      action: string;
      params: Record<string, unknown>;
      reason: string;
    }>;

    const actions: PlannedAction[] = raw.map((a) => ({
      id: `ap-${++actionIdCounter}-${Date.now()}`,
      system: a.system,
      action: a.action,
      params: a.params || {},
      reason: a.reason || "",
      status: "pending",
    }));

    return { actions, cleanText };
  } catch {
    // If JSON parsing fails, return original text with no actions
    return { actions: [], cleanText: text };
  }
}

