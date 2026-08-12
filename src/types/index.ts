// ---------------------------------------------------------------------------
// Chat types
// ---------------------------------------------------------------------------

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolCalls?: ToolCallResult[];
  attachments?: ChatAttachment[];
  timestamp: number;
}

export interface ChatAttachment {
  /**
   * "image"   → rendered as <img>, sent to Claude as an image block.
   * "document" → PDF; sent to Claude as a document block.
   * "text"    → plain-text file inlined into the prompt as a code block.
   */
  kind: "image" | "document" | "text";
  name: string;
  mediaType: string;
  size: number;
  /** base64 for image/document, raw UTF-8 for text. */
  data: string;
}

export interface ToolCallResult {
  id: string;
  name: string;
  input: Record<string, unknown>;
  result?: unknown;
  error?: string;
  status: "running" | "success" | "error";
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: ChatMessage[];
}
