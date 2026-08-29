export interface JsonSchema {
  type?: string | string[];
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean | JsonSchema;
  items?: JsonSchema;
  enum?: unknown[];
  [key: string]: unknown;
}

export interface AiTool {
  name: string;
  description: string;
  inputSchema: JsonSchema;
}

export type AiContentPart =
  | { type: "text"; text: string }
  | { type: "image"; mediaType: string; data: string }
  | { type: "document"; mediaType: string; data: string; name?: string }
  | { type: "tool_call"; id: string; name: string; input: Record<string, unknown> }
  | {
      type: "tool_result";
      toolCallId: string;
      output: string | AiContentPart[];
      isError?: boolean;
    };

export interface AiMessage {
  role: "user" | "assistant";
  content: string | AiContentPart[];
}

export type AiStopReason = "stop" | "tool_calls" | "length" | "pause" | "other";

export interface AiResponse {
  content: AiContentPart[];
  stopReason: AiStopReason;
  providerStopReason?: string;
}

export interface AiRequest {
  messages: AiMessage[];
  system?: string;
  tools?: AiTool[];
  toolChoice?: "auto" | "required" | { name: string };
  profile?: "primary" | "fast";
  model?: string;
  maxTokens?: number;
  signal?: AbortSignal;
}
