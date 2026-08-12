/**
 * Registry assembly — the one place that knows every tool the agent has.
 *
 * Import this module (not `./registry`) from routes: importing it is what
 * populates the registry, and a route that pulled from `./registry` directly
 * would see an empty map depending on module load order.
 *
 * Adding a capability is one object in one defs/ module plus one line here.
 */

import { register } from "./registry";

import { analyticsTools } from "./defs/analytics";
import { calendarTools } from "./defs/calendar";
import { contactTools } from "./defs/contacts";
import { financeTools } from "./defs/finance";
import { financialsTools } from "./defs/financials";
import { githubTools } from "./defs/github";
import { mailTools } from "./defs/mail";
import { newsletterTools } from "./defs/newsletter";
import { noteTools } from "./defs/notes";
import { siteTools } from "./defs/site";
import { taskTools } from "./defs/tasks";
import { whiteboardTools } from "./defs/whiteboards";
import { wikiTools } from "./defs/wiki";

let registered = false;

/**
 * Idempotent because Next.js re-evaluates modules across route bundles and
 * `register()` throws on duplicate names — without this guard the second
 * bundle to import would crash on every tool at once.
 */
function ensureRegistered(): void {
  if (registered) return;
  registered = true;

  register(taskTools);
  register(wikiTools);
  register(noteTools);
  register(whiteboardTools);
  register(contactTools);
  register(newsletterTools);
  register(siteTools);
  register(githubTools);
  register(calendarTools);
  register(mailTools);
  register(financeTools);
  register(financialsTools);
  register(analyticsTools);
}

ensureRegistered();

export {
  allTools,
  canUseTool,
  executeTool,
  getTool,
  requiresApproval,
  toolSurfaceFor,
  toolsFor,
  TOOL_SEARCH_THRESHOLD,
  type AgentAccess,
  type ToolContext,
  type ToolDef,
  type ToolRisk,
  type ToolSurfaceOptions,
} from "./registry";

export {
  runAgentTurn,
  MAX_ITERATIONS,
  type AgentEvent,
  type AgentMessage,
  type AgentTurnResult,
  type ContentBlock,
  type PendingApproval,
  type RunAgentTurnOptions,
} from "./loop";
