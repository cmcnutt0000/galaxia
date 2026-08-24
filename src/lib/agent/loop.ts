/**
 * The agent loop, shared by the staging chat and the Create orchestrator.
 *
 * Both routes previously carried their own near-identical copy of this, which
 * is how one of them ended up with the multiple-tool_use fix and the other
 * didn't. One implementation, two callers.
 *
 * The loop is *resumable*, which is what makes human approval possible without
 * server-side session state. When a destructive tool comes up, the turn stops
 * before executing anything and hands the pending calls back. The client shows
 * them, the user approves or declines, and the same history is posted again
 * with the decision attached. The loop picks up exactly where it paused.
 */

import { env } from "@/lib/env";
import { MODEL_USAGE } from "@/lib/model-config";
import {
  executeTool,
  getTool,
  requiresApproval,
  type AgentAccess,
  type ToolContext,
} from "./registry";

/** Ceiling on tool round-trips in a single turn, to bound a runaway loop. */
export const MAX_ITERATIONS = 25;

export interface ContentBlock {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  content?: unknown;
  is_error?: boolean;
  source?: unknown;
}

export interface AgentMessage {
  role: "user" | "assistant";
  content: string | ContentBlock[];
}

/** A destructive call waiting on a human decision. */
export interface PendingApproval {
  id: string;
  name: string;
  input: Record<string, unknown>;
  /** The tab this tool writes to, for the confirmation UI. */
  view: string | null;
}

export type AgentEvent =
  | { type: "text"; content?: string }
  | { type: "tool_start"; id?: string; name?: string; input?: unknown }
  | { type: "tool_end"; id?: string; name?: string; result?: unknown; error?: string }
  | { type: "approval_required"; approvals: PendingApproval[] }
  | { type: "done" }
  | { type: "error"; error: string };

export interface RunAgentTurnOptions {
  messages: AgentMessage[];
  system: string;
  /** Model-facing tool array, from `toolSurfaceFor()`. */
  tools: unknown[];
  ctx: ToolContext;
  access: AgentAccess;
  /** tool_use ids the user has confirmed. */
  approved?: string[];
  /** tool_use ids the user has declined. */
  declined?: string[];
  onEvent: (event: AgentEvent) => void;
  model?: string;
  maxTokens?: number;
  /**
   * Tool round-trips allowed in one turn. The orchestrator runs several
   * personas at once and wants each kept short; the staging chat is a single
   * deep conversation and wants room to work.
   */
  maxIterations?: number;
  /** Aborts the in-flight model call when the client disconnects. */
  signal?: AbortSignal;
}

export interface AgentTurnResult {
  /**
   * `complete` - the model finished.
   * `awaiting_approval` - paused on a destructive call; re-invoke with the
   *   returned `messages` plus the user's decision.
   */
  status: "complete" | "awaiting_approval";
  messages: AgentMessage[];
  pending?: PendingApproval[];
}

// ---------------------------------------------------------------------------
// Model call
// ---------------------------------------------------------------------------

interface ClaudeResponse {
  content: ContentBlock[];
  stop_reason?: string;
}

async function callClaude(
  messages: AgentMessage[],
  tools: unknown[],
  system: string,
  model: string,
  maxTokens: number,
  signal?: AbortSignal,
): Promise<ClaudeResponse> {
  const body: Record<string, unknown> = {
    model,
    max_tokens: maxTokens,
    // Adaptive thinking lets the model decide how much to reason per step;
    // medium effort keeps token spend sane on a tool-heavy agentic loop.
    output_config: { effort: "medium" },
    thinking: { type: "adaptive" },
    system,
    messages,
  };
  // An empty `tools` array is not the same as no tools - send the key only
  // when there is something in it (the Suggestions persona has none).
  if (tools.length > 0) body.tools = tools;

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Claude API ${res.status}: ${body.slice(0, 500)}`);
  }
  return res.json();
}

// ---------------------------------------------------------------------------
// History helpers
// ---------------------------------------------------------------------------

const toolUsesIn = (content: string | ContentBlock[]): ContentBlock[] =>
  Array.isArray(content) ? content.filter((b) => b.type === "tool_use") : [];

/**
 * When the history ends on an assistant turn whose tool calls were never
 * answered, that's a paused turn coming back for approval. Resume from those
 * calls instead of asking the model to speak again - re-prompting here would
 * desync the tool_use / tool_result pairing the API requires.
 */
function trailingUnfulfilled(messages: AgentMessage[]): ContentBlock[] | null {
  const last = messages[messages.length - 1];
  if (!last || last.role !== "assistant") return null;
  const uses = toolUsesIn(last.content);
  return uses.length > 0 ? uses : null;
}

/**
 * Image reads come back as an `__imageResult` marker so the raw base64 never
 * rides the SSE wire to the browser - it goes to the model as a real image
 * block instead.
 */
function isImageResult(result: unknown): result is {
  __imageResult: true;
  path: string;
  mediaType: string;
  data: string;
  bytes: number;
} {
  return (
    !!result &&
    typeof result === "object" &&
    (result as { __imageResult?: boolean }).__imageResult === true
  );
}

// ---------------------------------------------------------------------------
// The loop
// ---------------------------------------------------------------------------

export async function runAgentTurn(
  options: RunAgentTurnOptions,
): Promise<AgentTurnResult> {
  const {
    system,
    tools,
    ctx,
    access,
    onEvent,
    model = MODEL_USAGE.chat_conversation.model,
    maxTokens = MODEL_USAGE.chat_conversation.maxTokens,
    maxIterations = MAX_ITERATIONS,
    signal,
  } = options;

  const approved = new Set(options.approved ?? []);
  const declined = new Set(options.declined ?? []);
  let messages = [...options.messages];

  let lastStopReason: string | undefined;
  let sawAnyText = false;
  let hitIterationCap = true;

  for (let i = 0; i < maxIterations; i++) {
    let assistantContent: ContentBlock[];
    let toolUses: ContentBlock[];

    const resuming = trailingUnfulfilled(messages);
    if (resuming) {
      // Paused turn coming back with a decision. Take the assistant message
      // back off the history; it gets re-appended with its results below.
      assistantContent = messages[messages.length - 1].content as ContentBlock[];
      toolUses = resuming;
      messages = messages.slice(0, -1);
    } else {
      const response = await callClaude(
        messages,
        tools,
        system,
        model,
        maxTokens,
        signal,
      );
      lastStopReason = response.stop_reason;
      assistantContent = response.content;

      for (const block of response.content) {
        if (block.type === "text") {
          if ((block.text || "").trim()) sawAnyText = true;
          onEvent({ type: "text", content: block.text });
        }
      }

      // Only client-side `tool_use` blocks are ours to run. Tool search is a
      // server tool: Anthropic runs it and keeps generating in the same
      // response, so its `server_tool_use` / `tool_search_tool_result` blocks
      // ride along in the history untouched.
      toolUses = response.content.filter((b) => b.type === "tool_use");

      if (toolUses.length === 0) {
        // `pause_turn` means the server hit its own iteration limit mid-turn
        // and wants the conversation sent back to resume. There's nothing for
        // us to execute, but the turn is not finished - echo the assistant
        // content back and go round again. Treating this as "done" would cut
        // the answer off silently right after a tool search.
        if (lastStopReason === "pause_turn") {
          messages = [
            ...messages,
            { role: "assistant", content: assistantContent },
          ];
          continue;
        }
        hitIterationCap = false;
        break;
      }
    }

    // --- Approval gate -----------------------------------------------------
    //
    // If anything in this turn needs sign-off, pause the whole turn rather
    // than running the safe calls now and the risky ones later. The API wants
    // one tool_result per tool_use in a single following message, so a
    // partially-executed turn can't be represented in the history at all.
    const needsApproval = toolUses.filter(
      (b) =>
        b.name &&
        requiresApproval(b.name) &&
        !approved.has(b.id ?? "") &&
        !declined.has(b.id ?? ""),
    );

    if (needsApproval.length > 0) {
      const pending: PendingApproval[] = needsApproval.map((b) => ({
        id: b.id ?? "",
        name: b.name ?? "",
        input: (b.input ?? {}) as Record<string, unknown>,
        view: getTool(b.name ?? "")?.view ?? null,
      }));
      onEvent({ type: "approval_required", approvals: pending });
      return {
        status: "awaiting_approval",
        messages: [...messages, { role: "assistant", content: assistantContent }],
        pending,
      };
    }

    // --- Execute -----------------------------------------------------------
    const toolResults: ContentBlock[] = [];

    for (const block of toolUses) {
      const name = block.name ?? "";
      const input = (block.input ?? {}) as Record<string, unknown>;
      onEvent({ type: "tool_start", id: block.id, name, input });

      let result: unknown;
      let error: string | undefined;

      if (declined.has(block.id ?? "")) {
        // Report the refusal as a tool error rather than dropping the call, so
        // the model can pick a different approach instead of assuming success.
        error = "The user declined this action. Do not retry it; ask what they would prefer.";
      } else {
        try {
          result = await executeTool(name, input, ctx, access);
        } catch (e) {
          error = e instanceof Error ? e.message : String(e);
        }
      }

      const image = isImageResult(result) ? result : null;
      onEvent({
        type: "tool_end",
        id: block.id,
        name,
        result: error
          ? undefined
          : image
            ? { path: image.path, mediaType: image.mediaType, bytes: image.bytes }
            : result,
        error,
      });

      let content: string | ContentBlock[];
      if (error) {
        content = `Error: ${error}`;
      } else if (image) {
        content = [
          {
            type: "image",
            source: {
              type: "base64",
              media_type: image.mediaType,
              data: image.data,
            },
          },
          { type: "text", text: `Loaded image ${image.path}` },
        ];
      } else {
        content = JSON.stringify(result);
      }

      toolResults.push({
        type: "tool_result",
        tool_use_id: block.id ?? "",
        content,
        is_error: !!error,
      });
    }

    // Append the assistant turn and its results together, exactly once per
    // iteration, so tool_use and tool_result counts stay balanced. Assigning
    // inside the execute loop used to drop earlier results when one response
    // held several tool calls, and the model went silent on the malformed
    // history that produced.
    messages = [
      ...messages,
      { role: "assistant", content: assistantContent },
      { role: "user", content: toolResults },
    ];

    if (lastStopReason === "end_turn") {
      hitIterationCap = false;
      break;
    }
  }

  // A turn that runs out of iterations has unsent tool results and therefore no
  // final answer. Say so rather than ending silently.
  if (hitIterationCap) {
    onEvent({
      type: "text",
      content: `\n\n_↳ I reached the maximum of ${maxIterations} tool steps for one turn and paused before finishing. Say "continue" and I'll pick up where I left off._`,
    });
  }

  if (lastStopReason && lastStopReason !== "end_turn" && lastStopReason !== "tool_use") {
    if (lastStopReason === "max_tokens") {
      onEvent({
        type: "text",
        content:
          '\n\n_↳ Response was cut off at the output token limit. Say "continue" and I\'ll pick up where I left off._',
      });
    } else if (!sawAnyText) {
      onEvent({
        type: "text",
        content: `_I finished my turn without producing a visible response (stop_reason: ${lastStopReason}). Ask me again or rephrase if this looks wrong._`,
      });
    } else {
      onEvent({
        type: "text",
        content: `\n\n_↳ Turn ended unexpectedly (stop_reason: ${lastStopReason}). Say "continue" if more was expected._`,
      });
    }
  }

  return { status: "complete", messages };
}
