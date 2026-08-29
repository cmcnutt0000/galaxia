import { getAiConfig } from "./config";
import type {
  AiContentPart,
  AiMessage,
  AiRequest,
  AiResponse,
  AiStopReason,
  AiTool,
} from "./types";

function textParts(content: string | AiContentPart[]): string {
  if (typeof content === "string") return content;
  return content
    .filter((part): part is Extract<AiContentPart, { type: "text" }> => part.type === "text")
    .map((part) => part.text)
    .join("\n");
}

function anthropicContent(content: string | AiContentPart[]): unknown {
  if (typeof content === "string") return content;
  return content.map((part) => {
    switch (part.type) {
      case "text":
        return { type: "text", text: part.text };
      case "image":
        return {
          type: "image",
          source: { type: "base64", media_type: part.mediaType, data: part.data },
        };
      case "document":
        return {
          type: "document",
          source: { type: "base64", media_type: part.mediaType, data: part.data },
          ...(part.name ? { title: part.name } : {}),
        };
      case "tool_call":
        return { type: "tool_use", id: part.id, name: part.name, input: part.input };
      case "tool_result":
        return {
          type: "tool_result",
          tool_use_id: part.toolCallId,
          content: anthropicContent(part.output),
          is_error: part.isError || undefined,
        };
    }
  });
}

function anthropicTool(tool: AiTool) {
  return {
    name: tool.name,
    description: tool.description,
    input_schema: tool.inputSchema,
  };
}

function anthropicStop(reason?: string): AiStopReason {
  if (reason === "end_turn" || reason === "stop_sequence") return "stop";
  if (reason === "tool_use") return "tool_calls";
  if (reason === "max_tokens") return "length";
  if (reason === "pause_turn") return "pause";
  return "other";
}

async function callAnthropic(request: AiRequest): Promise<AiResponse> {
  const config = getAiConfig(request.profile);
  const body: Record<string, unknown> = {
    model: request.model || config.model,
    max_tokens: request.maxTokens ?? 4096,
    system: request.system,
    messages: request.messages.map((message) => ({
      role: message.role,
      content: anthropicContent(message.content),
    })),
  };
  if (request.tools?.length) body.tools = request.tools.map(anthropicTool);
  if (request.toolChoice) {
    body.tool_choice =
      typeof request.toolChoice === "object"
        ? { type: "tool", name: request.toolChoice.name }
        : { type: request.toolChoice === "required" ? "any" : "auto" };
  }

  const res = await fetch(`${config.baseUrl}/messages`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": config.apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify(body),
    signal: request.signal,
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`AI service ${res.status}: ${detail.slice(0, 500)}`);
  }

  const data = (await res.json()) as {
    content?: Array<{
      type: string;
      text?: string;
      id?: string;
      name?: string;
      input?: Record<string, unknown>;
    }>;
    stop_reason?: string;
  };
  const content: AiContentPart[] = [];
  for (const part of data.content ?? []) {
    if (part.type === "text") content.push({ type: "text", text: part.text ?? "" });
    if (part.type === "tool_use") {
      content.push({
        type: "tool_call",
        id: part.id ?? crypto.randomUUID(),
        name: part.name ?? "",
        input: part.input ?? {},
      });
    }
  }
  return {
    content,
    stopReason: anthropicStop(data.stop_reason),
    providerStopReason: data.stop_reason,
  };
}

type OpenAiMessage = Record<string, unknown>;

function openAiMessages(messages: AiMessage[], system?: string): OpenAiMessage[] {
  const output: OpenAiMessage[] = system ? [{ role: "developer", content: system }] : [];

  for (const message of messages) {
    if (typeof message.content === "string") {
      output.push({ role: message.role, content: message.content });
      continue;
    }

    if (message.role === "assistant") {
      const calls = message.content.filter(
        (part): part is Extract<AiContentPart, { type: "tool_call" }> => part.type === "tool_call",
      );
      output.push({
        role: "assistant",
        content: textParts(message.content) || null,
        ...(calls.length
          ? {
              tool_calls: calls.map((call) => ({
                id: call.id,
                type: "function",
                function: { name: call.name, arguments: JSON.stringify(call.input) },
              })),
            }
          : {}),
      });
      continue;
    }

    const results = message.content.filter(
      (part): part is Extract<AiContentPart, { type: "tool_result" }> => part.type === "tool_result",
    );
    if (results.length) {
      for (const result of results) {
        output.push({
          role: "tool",
          tool_call_id: result.toolCallId,
          content: textParts(result.output),
        });
      }
      const images = results.flatMap((result) =>
        Array.isArray(result.output)
          ? result.output.filter(
              (part): part is Extract<AiContentPart, { type: "image" }> => part.type === "image",
            )
          : [],
      );
      if (images.length) {
        output.push({
          role: "user",
          content: images.map((image) => ({
            type: "image_url",
            image_url: { url: `data:${image.mediaType};base64,${image.data}` },
          })),
        });
      }
      continue;
    }

    const content: Array<Record<string, unknown>> = [];
    for (const part of message.content) {
      if (part.type === "text") content.push({ type: "text", text: part.text });
      if (part.type === "image") {
        content.push({
          type: "image_url",
          image_url: { url: `data:${part.mediaType};base64,${part.data}` },
        });
      }
      if (part.type === "document") {
        content.push({
          type: "file",
          file: {
            filename: part.name || "document.pdf",
            file_data: `data:${part.mediaType};base64,${part.data}`,
          },
        });
      }
    }
    output.push({ role: "user", content });
  }
  return output;
}

function openAiTool(tool: AiTool) {
  return {
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.inputSchema,
    },
  };
}

function openAiStop(reason?: string): AiStopReason {
  if (reason === "stop") return "stop";
  if (reason === "tool_calls" || reason === "function_call") return "tool_calls";
  if (reason === "length") return "length";
  return "other";
}

async function callOpenAi(request: AiRequest): Promise<AiResponse> {
  const config = getAiConfig(request.profile);
  const body: Record<string, unknown> = {
    model: request.model || config.model,
    messages: openAiMessages(request.messages, request.system),
  };
  body.max_completion_tokens = request.maxTokens ?? 4096;
  if (request.tools?.length) body.tools = request.tools.map(openAiTool);
  if (request.toolChoice) {
    body.tool_choice =
      typeof request.toolChoice === "object"
        ? { type: "function", function: { name: request.toolChoice.name } }
        : request.toolChoice;
  }

  const res = await fetch(`${config.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify(body),
    signal: request.signal,
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`AI service ${res.status}: ${detail.slice(0, 500)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{
      finish_reason?: string;
      message?: {
        content?: string | null;
        tool_calls?: Array<{
          id?: string;
          function?: { name?: string; arguments?: string };
        }>;
      };
    }>;
  };
  const choice = data.choices?.[0];
  const content: AiContentPart[] = [];
  if (choice?.message?.content) {
    content.push({ type: "text", text: choice.message.content });
  }
  for (const call of choice?.message?.tool_calls ?? []) {
    let input: Record<string, unknown> = {};
    try {
      input = JSON.parse(call.function?.arguments || "{}");
    } catch {
      input = { _raw: call.function?.arguments || "" };
    }
    content.push({
      type: "tool_call",
      id: call.id ?? crypto.randomUUID(),
      name: call.function?.name ?? "",
      input,
    });
  }
  return {
    content,
    stopReason: openAiStop(choice?.finish_reason),
    providerStopReason: choice?.finish_reason,
  };
}

export async function completeAi(request: AiRequest): Promise<AiResponse> {
  const config = getAiConfig(request.profile);
  if (!config.apiKey) throw new Error("No AI API key is configured.");
  if (!config.baseUrl) throw new Error("No AI base URL is configured.");
  if (!request.model && !config.model) throw new Error("No AI model is configured.");
  return config.provider === "anthropic"
    ? callAnthropic(request)
    : callOpenAi(request);
}

export async function generateText(request: AiRequest): Promise<string> {
  const response = await completeAi(request);
  return response.content
    .filter((part): part is Extract<AiContentPart, { type: "text" }> => part.type === "text")
    .map((part) => part.text)
    .join("\n")
    .trim();
}

export async function generateToolInput(
  request: AiRequest & { tools: AiTool[]; toolChoice: { name: string } },
): Promise<Record<string, unknown>> {
  const response = await completeAi(request);
  const call = response.content.find(
    (part): part is Extract<AiContentPart, { type: "tool_call" }> => part.type === "tool_call",
  );
  if (!call) throw new Error(`AI service did not call ${request.toolChoice.name}.`);
  return call.input;
}
