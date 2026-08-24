/**
 * The agent tool registry.
 *
 * A tool used to live in four places at once: a schema in the TOOLS array, a
 * handler in the tool-executor switch, a name in each persona's toolNames list,
 * and (for approvals) a case in the ACTION_PLAN dispatcher. Those drifted.
 *
 * Here a tool is one object. Everything else is derived from it:
 *
 *   - the `Anthropic.Tool[]` sent to the model  → `toolSurfaceFor()`
 *   - which tools a given user may call         → `ToolDef.view` + hud_users
 *   - whether a call needs confirmation first   → `ToolDef.risk`
 *   - execution dispatch                        → `executeTool()`
 */

import type Anthropic from "@anthropic-ai/sdk";
import { ALL_MANAGEABLE_VIEW_IDS, type ViewMode } from "@/types/views";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * How much damage a tool can do.
 *
 * - `read`        - no writes. Always safe to run unattended.
 * - `write`       - creates or edits something recoverable (a task, a draft,
 *                   a wiki page). Runs without confirmation; wrong output is
 *                   editable after the fact.
 * - `destructive` - deletes data, merges code, spends money, or sends something
 *                   outside the org. Pauses for explicit approval.
 *
 * When unsure, pick the more cautious level. A needless confirmation prompt is
 * cheap; an unrecoverable action is not.
 */
export type ToolRisk = "read" | "write" | "destructive";

/** Per-request state a handler may need. Assembled once per agent turn. */
export interface ToolContext {
  /** Google OAuth token. Required by calendar/gmail/drive tools; absent otherwise. */
  accessToken?: string;
  /** Caller's display name, stamped into createdBy / updatedBy fields. */
  userName: string;
  /** Caller's email - the hud_users primary key. */
  userEmail: string;
  /** Images attached to this conversation, keyed by short id ("img1", "img2"). */
  images?: Array<{ id: string; name: string; mediaType: string; data: string }>;
}

export interface ToolDef<I = Record<string, unknown>> {
  /** Wire name the model calls. Unique across the whole registry. */
  name: string;
  /**
   * What the tool does AND when to reach for it. Tool search ranks on this
   * text, and the model decides from it alone whether a tool fits - so state
   * the trigger condition, not just the capability.
   */
  description: string;
  input_schema: Anthropic.Tool["input_schema"];
  /**
   * Galaxia tab this tool acts on. A user without that tab enabled in
   * hud_users never sees the tool, so tab permissions govern the agent too.
   *
   * `null` means the tool has no tab of its own (calendar, which is gated by
   * the Google token instead) and is offered to any approved Galaxia user.
   */
  view: ViewMode | null;
  risk: ToolRisk;
  handler: (input: I, ctx: ToolContext) => Promise<unknown>;
}

/** Access shape from hud_users - same one HUDLayout already threads through. */
export interface AgentAccess {
  role: "admin" | "member";
  allowedViews: ViewMode[];
  /** subset of allowedViews the user may write; gates write/destructive tools. */
  editableViews: ViewMode[];
}

// ---------------------------------------------------------------------------
// Authoring helper
// ---------------------------------------------------------------------------

/**
 * Declare a group of tools. Exists purely so each def gets checked against
 * ToolDef at its definition site rather than at registry assembly, where the
 * error would point at the wrong file.
 */
export function defineTools(defs: ToolDef[]): ToolDef[] {
  return defs;
}

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

const BY_NAME = new Map<string, ToolDef>();

const VALID_RISKS: ToolRisk[] = ["read", "write", "destructive"];

/**
 * Structural checks that TypeScript can't make.
 *
 * These are authoring mistakes, not runtime conditions, so they throw at
 * import time - a tool with a bad `view` would otherwise be silently
 * unreachable for every non-admin, and nobody would notice until someone
 * asked why the agent "doesn't know how to" do something.
 */
function validate(def: ToolDef): void {
  const bad = (why: string) =>
    new Error(`Invalid tool "${def.name}": ${why}`);

  if (!/^[a-z][a-z0-9_]*$/.test(def.name)) {
    throw bad("name must be lower_snake_case");
  }
  // Tool search ranks on description text and the model picks from it alone,
  // so a stub description makes a tool effectively undiscoverable.
  if (!def.description || def.description.trim().length < 20) {
    throw bad("description must be a real sentence (>= 20 chars)");
  }
  if (def.input_schema?.type !== "object") {
    throw bad("input_schema.type must be 'object'");
  }
  if (!VALID_RISKS.includes(def.risk)) {
    throw bad(`risk must be one of ${VALID_RISKS.join(", ")}`);
  }
  if (def.view !== null && !ALL_MANAGEABLE_VIEW_IDS.includes(def.view)) {
    throw bad(
      `view "${def.view}" is not a manageable view. Use null for tools with no tab, ` +
        `or add the view to MANAGEABLE_VIEWS so admins can grant it.`,
    );
  }
}

/**
 * Register a group of tools. Throws on duplicate names - two tools answering
 * to one name would make dispatch depend on module import order.
 */
export function register(defs: ToolDef[]): void {
  for (const def of defs) {
    const existing = BY_NAME.get(def.name);
    if (existing) {
      throw new Error(`Duplicate tool name "${def.name}" in the agent registry.`);
    }
    validate(def);
    BY_NAME.set(def.name, def);
  }
}

export function getTool(name: string): ToolDef | undefined {
  return BY_NAME.get(name);
}

export function allTools(): ToolDef[] {
  return [...BY_NAME.values()];
}

// ---------------------------------------------------------------------------
// Permissions
// ---------------------------------------------------------------------------

/**
 * Whether `access` may call `def`. Mirrors `canAccessView` in lib/access.ts:
 * admins pass everything, and a null view means no tab gate.
 */
export function canUseTool(access: AgentAccess, def: ToolDef): boolean {
  if (access.role === "admin") return true;
  if (def.view === null) return true;
  if (!access.allowedViews.includes(def.view)) return false;
  // A write/destructive tool needs edit rights on its view, not just access -
  // otherwise a view-only member could mutate through the agent what the UI and
  // the write-gated routes won't let them touch directly.
  if (def.risk !== "read" && !access.editableViews.includes(def.view)) return false;
  return true;
}

/** Every tool this user is allowed to call. */
export function toolsFor(access: AgentAccess): ToolDef[] {
  return allTools().filter((def) => canUseTool(access, def));
}

// ---------------------------------------------------------------------------
// Model-facing surface
// ---------------------------------------------------------------------------

export interface ToolSurfaceOptions {
  /**
   * Restrict to the tools belonging to these tabs - how an orchestrator
   * persona narrows to its own domain without maintaining a list of tool
   * names that drifts every time a tool is added.
   *
   * `null` selects tools that have no tab of their own (today: calendar).
   * Include it explicitly for a persona that should reach them.
   */
  views?: (ViewMode | null)[];
  /**
   * Restrict to these exact tool names. Unioned with `views` when both are
   * given. Use for one-off additions that don't line up with a whole tab.
   */
  only?: string[];
  /**
   * Defer schema loading and prepend the BM25 tool-search tool, so the model
   * looks up what it needs instead of carrying every schema in context.
   *
   * Worth it past roughly 20 tools. Below that the search round-trip costs
   * more than the schemas it saves.
   */
  search?: boolean;
}

/** Threshold past which deferring beats sending every schema up front. */
export const TOOL_SEARCH_THRESHOLD = 20;

/**
 * Tool-search wire shapes, hand-declared because @anthropic-ai/sdk 0.74.0
 * predates them. The API accepts both (verified against claude-sonnet-4-6);
 * only the TypeScript types lag. Drop these once the SDK is upgraded.
 *
 * Nothing here reaches the SDK at runtime anyway - the routes call
 * /v1/messages with raw fetch and import the SDK purely for types.
 */
type DeferredTool = Anthropic.Tool & { defer_loading?: boolean };
type ToolSearchTool = { type: "tool_search_tool_bm25_20251119"; name: string };
type AgentTool = DeferredTool | ToolSearchTool;

/**
 * Build the `tools` array for a Messages API request.
 *
 * With `search`, tool definitions are *appended* to the prompt as the model
 * discovers them rather than swapped in, so the cached prefix survives.
 */
export function toolSurfaceFor(
  access: AgentAccess,
  options: ToolSurfaceOptions = {},
): AgentTool[] {
  const { only, views, search } = options;

  let defs = toolsFor(access);

  // Scope before permission filtering has already happened above, so a persona
  // can never widen a user's reach - it only ever narrows it further.
  if (only || views) {
    const wantedNames = new Set(only ?? []);
    const wantedViews = new Set<ViewMode | null>(views ?? []);
    defs = defs.filter(
      (d) => wantedNames.has(d.name) || wantedViews.has(d.view),
    );
  }

  // Sort by name so the rendered prefix is byte-stable across requests -
  // Map iteration order would otherwise follow import order and silently
  // invalidate the prompt cache on an unrelated refactor.
  defs.sort((a, b) => a.name.localeCompare(b.name));

  const useSearch = search ?? defs.length > TOOL_SEARCH_THRESHOLD;

  const tools: AgentTool[] = defs.map((def) => ({
    name: def.name,
    description: def.description,
    input_schema: def.input_schema,
    ...(useSearch ? { defer_loading: true } : {}),
  }));

  if (useSearch) {
    // The search tool itself must never be deferred, or nothing can be found.
    tools.unshift({
      type: "tool_search_tool_bm25_20251119",
      name: "tool_search_tool_bm25",
    });
  }

  return tools;
}

// ---------------------------------------------------------------------------
// Execution
// ---------------------------------------------------------------------------

/** True when this tool must be confirmed by a human before it runs. */
export function requiresApproval(name: string): boolean {
  return getTool(name)?.risk === "destructive";
}

/**
 * Run a tool on behalf of `access`.
 *
 * Permission is re-checked here rather than trusted from the surface the model
 * was given. The tool list is a hint to the model; this is the boundary.
 */
export async function executeTool(
  name: string,
  input: Record<string, unknown>,
  ctx: ToolContext,
  access: AgentAccess,
): Promise<unknown> {
  const def = getTool(name);
  if (!def) {
    throw new Error(`Unknown tool: ${name}`);
  }
  if (!canUseTool(access, def)) {
    throw new Error(
      `You do not have access to "${def.view}", so ${name} is unavailable.`,
    );
  }
  return def.handler(input, ctx);
}
