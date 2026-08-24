"use client";

import ReactMarkdown from "react-markdown";
import { User, Loader2, FileType, FileText } from "lucide-react";
import type { ChatMessage } from "@/types";
import type { ViewMode } from "@/types/views";
import ToolCallCard from "./ToolCallCard";

function avatarUrl(seed: string, size = 32): string {
  return `https://api.dicebear.com/9.x/thumbs/svg?seed=${encodeURIComponent(seed)}&size=${size}&radius=50`;
}

interface MessageBubbleProps {
  message: ChatMessage;
  onNavigate?: (view: ViewMode) => void;
  /** Persona ID for assistant avatar - uses DiceBear thumb */
  personaId?: string;
}

export default function MessageBubble({ message, onNavigate, personaId }: MessageBubbleProps) {
  const isUser = message.role === "user";

  const visibleTools = (message.toolCalls || []).filter((tool, idx, arr) => {
    if (tool.status !== "error") return true;
    const laterSuccess = arr.slice(idx + 1).some(
      (t) => t.name === tool.name && t.status === "success"
    );
    return !laterSuccess;
  });

  // Split assistant content into segments: text before tools, tools, text after tools
  // This makes it feel like separate messages
  const hasContent = !!message.content?.trim();
  const hasTools = visibleTools.length > 0;
  const isThinking = !hasContent && !hasTools && message.role === "assistant";

  return (
    <div className="space-y-2">
      {/* Thinking indicator */}
      {isThinking && (
        <div className="flex items-center gap-3">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full">
            {personaId ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={avatarUrl(personaId)} alt="" className="h-full w-full" />
            ) : (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-muted" />
            )}
          </div>
          <div className="flex items-center gap-1.5 px-1 py-1">
            <Loader2 className="h-3 w-3 animate-spin text-muted" />
            <span className="text-xs text-muted">Thinking...</span>
          </div>
        </div>
      )}

      {/* User message */}
      {isUser && (
        <div className="flex gap-3 flex-row-reverse">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-hblue-100 text-hblue-600">
            <User className="h-3.5 w-3.5" />
          </div>
          <div className="max-w-[80%] space-y-2">
            {message.attachments && message.attachments.length > 0 && (
              <div className="flex flex-wrap justify-end gap-2">
                {message.attachments.map((att, i) => (
                  att.kind === "image" ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      key={i}
                      src={`data:${att.mediaType};base64,${att.data}`}
                      alt={att.name}
                      className="max-h-48 max-w-[200px] rounded-lg border border-border object-cover"
                    />
                  ) : (
                    <div key={i} className="flex items-center gap-2 rounded-lg border border-border bg-surface-alt px-3 py-2 text-xs text-foreground">
                      {att.kind === "document" ? (
                        <FileType className="h-4 w-4 shrink-0 text-muted" />
                      ) : (
                        <FileText className="h-4 w-4 shrink-0 text-muted" />
                      )}
                      <span className="max-w-[180px] truncate font-medium">{att.name}</span>
                    </div>
                  )
                ))}
              </div>
            )}
            {message.content && (
              <div className="rounded-2xl bg-hblue-500 px-4 py-2.5 text-white">
                <div className="hud-prose-on-accent prose prose-sm max-w-none">
                  <ReactMarkdown>{message.content}</ReactMarkdown>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tool calls - shown as compact inline pills between text segments */}
      {!isUser && hasTools && (
        <div className="flex items-center gap-2 pl-10">
          <div className="flex flex-wrap gap-1">
            {visibleTools.map((tool) => (
              <ToolCallCard key={tool.id} tool={tool} onNavigate={onNavigate} />
            ))}
          </div>
        </div>
      )}

      {/* Assistant text content */}
      {!isUser && hasContent && (
        <div className="flex gap-3">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full">
            {personaId ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={avatarUrl(personaId)} alt="" className="h-full w-full" />
            ) : (
              <span className="text-[10px] font-bold text-neutral-400">AI</span>
            )}
          </div>
          <div className="max-w-[80%] px-1 py-1 text-foreground">
            <div className="prose prose-sm max-w-none">
              <ReactMarkdown>{message.content}</ReactMarkdown>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
