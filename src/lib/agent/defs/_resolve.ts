/**
 * Name → ID resolution shared across tool handlers.
 *
 * The model reasons in the vocabulary the team uses (a project identifier, a
 * person's name), not in
 * database ids. These translate, and fail loudly with the valid options when
 * they can't - a tool error is recoverable, since the agent loop feeds it back
 * and lets the model retry. Silently resolving to "" is not: it produces an
 * orphaned row nobody notices.
 */

import * as store from "@/lib/pm-store";

/**
 * Resolve a project identifier ("ops") to its id.
 *
 * Throws when there's no match. The previous behavior returned "" - which made
 * `pm_create_task` with a typo'd identifier create a task attached to no
 * project, invisible in every project view.
 */
export async function resolveProjectId(identifier: string): Promise<string> {
  const projects = await store.listProjects();
  const match = projects.find(
    (p) => p.identifier.toLowerCase() === identifier.toLowerCase(),
  );
  if (!match) {
    throw new Error(
      `Unknown project: ${identifier}. Valid identifiers: ${projects
        .map((p) => p.identifier)
        .join(", ")}`,
    );
  }
  return match.id;
}

/** Same, but an absent identifier means "all projects" rather than an error. */
export async function resolveOptionalProjectId(
  identifier?: string,
): Promise<string | undefined> {
  if (!identifier) return undefined;
  return resolveProjectId(identifier);
}

/**
 * Resolve member names to ids, tolerating how people actually refer to each
 * other: full name, first name, then prefix. Unmatched names are dropped
 * rather than thrown - assigning to a departed teammate shouldn't fail the
 * whole task creation.
 */
export async function resolveAssignees(names?: string[]): Promise<string[]> {
  if (!names || names.length === 0) return [];
  const members = await store.listMembers();
  const ids: string[] = [];
  for (const name of names) {
    const q = name.toLowerCase().trim();
    const match =
      members.find((m) => m.name.toLowerCase() === q) ??
      members.find((m) => m.name.toLowerCase().split(" ")[0] === q) ??
      members.find((m) => m.name.toLowerCase().startsWith(q));
    if (match && !ids.includes(match.id)) ids.push(match.id);
  }
  return ids;
}

/** Map the display state names the model uses onto stored state groups. */
const STATE_GROUPS: Record<string, string> = {
  Backlog: "backlog",
  Todo: "unstarted",
  "In Progress": "started",
  Done: "completed",
  Cancelled: "cancelled",
};

/**
 * Derive `stateGroup` from a display `state`.
 *
 * These must move together: the Gantt board groups by `stateGroup`, so a task
 * set to "Done" while still grouped `unstarted` shows as complete on its card
 * and open in every roll-up. The old update path wrote only `stateName`.
 */
export function stateGroupFor(state: string | undefined): string | undefined {
  if (!state) return undefined;
  return STATE_GROUPS[state];
}
