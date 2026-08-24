/**
 * Chat API route - streaming endpoint that calls Claude with tool_use.
 *
 * POST /api/chat
 * Body: { messages: ChatMessage[] }
 *
 * Uses direct fetch instead of the Anthropic SDK for compatibility.
 *
 * Returns a streaming response with server-sent events:
 *   - type: "text"       → assistant text chunk
 *   - type: "tool_start" → tool call initiated
 *   - type: "tool_end"   → tool call result
 *   - type: "done"       → conversation turn complete
 *   - type: "error"      → error occurred
 */

import { NextRequest, NextResponse } from "next/server";
import { requireHudUser } from "@/lib/require-view";
import { SYSTEM_PROMPT } from "@/lib/claude";
import { gatherContext } from "@/lib/context-collector";
import {
  runAgentTurn,
  toolSurfaceFor,
  type AgentAccess,
  type AgentMessage,
  type ToolContext,
} from "@/lib/agent";

// Tool-heavy exploration turns (read many files, list many dirs) can run a
// dozen+ sequential Claude rounds. 120s was too tight and Vercel would kill the
// function mid-stream - the chat appeared to "just stop". 300s is the Vercel Pro
// ceiling; pair it with the MAX_ITERATIONS cap + the exhaustion message below.
export const maxDuration = 300;

interface IncomingAttachment {
  kind: "image" | "document" | "text";
  name: string;
  mediaType: string;
  data: string;
}

interface IncomingMessage {
  role: "user" | "assistant";
  content: string;
  attachments?: IncomingAttachment[];
}

interface AnthropicMessage {
  role: "user" | "assistant";
  content: string | ContentBlock[];
}

interface ContentBlock {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  content?: string | ContentBlock[];
  is_error?: boolean;
  // For multimodal user input (images, PDFs)
  source?: { type: "base64"; media_type: string; data: string };
  title?: string;
}


export async function POST(req: NextRequest) {
  // Auth check
  const gate = await requireHudUser();
  if (gate instanceof NextResponse) return gate;
  const { session, hudUser } = gate;

  const body = await req.json();
  const incomingMessages: IncomingMessage[] = body.messages || [];
  // tool_use ids the user confirmed / declined after an approval pause.
  const approved: string[] = body.approved || [];
  const declined: string[] = body.declined || [];

  if (!incomingMessages.length) {
    return NextResponse.json(
      { error: "No messages provided" },
      { status: 400 }
    );
  }

  // Registry of images the user uploaded across the conversation, each with a
  // short stable id. The model sees these ids (via the system prompt) and can
  // pass one to site_save_image to persist the exact uploaded bytes into the
  // repo. The bytes never round-trip through the model.
  //
  // Two shapes reach this loop and both must produce the same ids in the same
  // order, because a tool call made before an approval pause refers to "img1"
  // and has to still resolve to the same bytes when the turn resumes:
  //
  //   - a fresh turn, where a user message carries `attachments`
  //   - an approval resume, where the client posts the history back verbatim
  //     and those attachments have already been expanded into image blocks
  //
  // Expansion below preserves attachment order within a message, so scanning
  // either shape in message order yields the same sequence.
  const uploadedImages: Array<{ id: string; name: string; mediaType: string; data: string }> = [];
  for (const m of incomingMessages) {
    if (m.role !== "user") continue;

    if (m.attachments?.length) {
      for (const att of m.attachments) {
        if (att.kind !== "image") continue;
        uploadedImages.push({
          id: `img${uploadedImages.length + 1}`,
          name: att.name,
          mediaType: att.mediaType,
          data: att.data,
        });
      }
      continue;
    }

    // Resumed history: recover the bytes from the expanded image blocks. The
    // original filename isn't carried on the block, so synthesize one - only
    // the id is load-bearing for site_save_image / receipts_approve.
    if (Array.isArray(m.content)) {
      for (const block of m.content as ContentBlock[]) {
        if (block.type !== "image" || block.source?.type !== "base64") continue;
        const id = `img${uploadedImages.length + 1}`;
        uploadedImages.push({
          id,
          name: `${id}.${block.source.media_type.split("/")[1] || "png"}`,
          mediaType: block.source.media_type,
          data: block.source.data,
        });
      }
    }
  }

  // Convert to Anthropic message format. If a user message has attachments,
  // expand it into a multimodal content array: text + image/document blocks
  // for binaries, plus inlined code blocks for text files.
  const anthropicMessages: AnthropicMessage[] = incomingMessages.map((m) => {
    if (m.role !== "user" || !m.attachments?.length) {
      return { role: m.role, content: m.content };
    }

    const blocks: ContentBlock[] = [];
    let textBody = m.content || "";

    for (const att of m.attachments) {
      if (att.kind === "text") {
        const fence = att.mediaType === "text/markdown" ? "markdown" : "";
        textBody += `\n\n### Attached file: ${att.name}\n\`\`\`${fence}\n${att.data}\n\`\`\``;
      } else if (att.kind === "image") {
        blocks.push({
          type: "image",
          source: { type: "base64", media_type: att.mediaType, data: att.data },
        });
      } else if (att.kind === "document") {
        blocks.push({
          type: "document",
          source: { type: "base64", media_type: att.mediaType, data: att.data },
          title: att.name,
        });
      }
    }

    if (textBody) blocks.unshift({ type: "text", text: textBody });
    return { role: m.role, content: blocks };
  });

  // Stream response with tool_use loop
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      function send(event: Record<string, unknown>) {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(event)}\n\n`)
        );
      }

      try {
        const messages: AgentMessage[] = [...anthropicMessages];

        // Inject current user identity and date into system prompt
        const userName = session.user.name || session.user.email;
        const today = new Date().toISOString().split("T")[0];
        const userBlock = `\n\n## Current User\nName: ${userName}\nEmail: ${session.user.email}\nToday's date: ${today}\nWhen creating tasks, default the assignee to "${userName}" unless told otherwise.`;

        // Gather cross-system context based on the latest user message.
        //
        // Skip block-array content: on an approval resume the trailing user
        // message is a set of tool_result blocks, not prose, and there's no
        // keyword in it worth pre-fetching against.
        const lastUserText = incomingMessages
          .filter((m) => m.role === "user" && typeof m.content === "string")
          .at(-1)?.content;
        const contextBlock = lastUserText
          ? await gatherContext(lastUserText)
          : "";
        // Tell the model which uploaded images it can persist with site_save_image.
        const imagesBlock = uploadedImages.length
          ? `\n\n## Uploaded Images\nThe user has attached these image(s) in this conversation. To save one into the repo, call site_save_image with its image_id and a destination path:\n${uploadedImages
              .map((im) => {
                const kb = Math.round((im.data.length * 0.75) / 1024);
                return `- image_id "${im.id}": ${im.name} (${im.mediaType}, ~${kb} KB)`;
              })
              .join("\n")}`
          : "";
        const enrichedPrompt = SYSTEM_PROMPT + userBlock + contextBlock + imagesBlock;

        // The staging chat gets the caller's whole permitted surface - it's the
        // general-purpose agent, unlike the orchestrator's scoped personas. Well
        // past the tool-search threshold, so schemas load on demand rather than
        // all sixty-odd riding every request.
        const access: AgentAccess = {
          role: hudUser.role,
          allowedViews: hudUser.allowedViews,
          editableViews: hudUser.editableViews,
        };
        const tools = toolSurfaceFor(access);
        const ctx: ToolContext = {
          accessToken: session.accessToken,
          userName,
          userEmail: session.user.email,
          images: uploadedImages,
        };

        const result = await runAgentTurn({
          messages,
          system: enrichedPrompt,
          tools,
          ctx,
          access,
          approved,
          declined,
          signal: req.signal,
          onEvent: (event) => send(event),
        });

        // A destructive tool is waiting on the user. Hand the history back so
        // the client can resend it with the decision attached, and stop here
        // rather than emitting "done" - the turn isn't finished.
        if (result.status === "awaiting_approval") {
          send({
            type: "awaiting_approval",
            messages: result.messages,
            pending: result.pending,
          });
          controller.close();
          return;
        }

        send({ type: "done" });
      } catch (e) {
        send({
          type: "error",
          error: e instanceof Error ? e.message : "Unknown error",
        });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
