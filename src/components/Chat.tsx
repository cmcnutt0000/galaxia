"use client";

import { useState, useRef, useEffect, useCallback, useImperativeHandle, forwardRef, type FormEvent } from "react";
import { Send, Loader2, Paperclip, X, FileText, FileType } from "lucide-react";
import type { ChatMessage, ChatAttachment, ToolCallResult } from "@/types";
import MessageBubble from "./MessageBubble";
import ActionPlanCard from "./ActionPlanCard";
import ToolApprovalCard, {
  type ApprovalDecision,
  type PendingApproval,
} from "./ToolApprovalCard";
import { parseActionPlan, type PlannedAction } from "@/lib/action-plan";

// Attachment limits - keep modest to fit in localStorage budget across a conversation.
const MAX_ATTACHMENTS_PER_MESSAGE = 3;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;     // 5 MB
const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_TEXT_BYTES = 100 * 1024;           // 100 KB

const TEXT_MIME_PREFIXES = ["text/"];
const TEXT_EXTENSIONS = [".md", ".txt", ".json", ".csv", ".tsv", ".log", ".yaml", ".yml", ".ts", ".tsx", ".js", ".jsx", ".astro", ".css", ".html", ".sh", ".py"];

function isTextFile(file: File): boolean {
  if (TEXT_MIME_PREFIXES.some((p) => file.type.startsWith(p))) return true;
  const lower = file.name.toLowerCase();
  return TEXT_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      // strip "data:...;base64," prefix
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function fileToText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

async function readAttachment(file: File): Promise<ChatAttachment | { error: string }> {
  if (file.type.startsWith("image/")) {
    if (file.size > MAX_IMAGE_BYTES) return { error: `Image "${file.name}" exceeds 5 MB.` };
    return { kind: "image", name: file.name, mediaType: file.type, size: file.size, data: await fileToBase64(file) };
  }
  if (file.type === "application/pdf") {
    if (file.size > MAX_DOCUMENT_BYTES) return { error: `PDF "${file.name}" exceeds 10 MB.` };
    return { kind: "document", name: file.name, mediaType: "application/pdf", size: file.size, data: await fileToBase64(file) };
  }
  if (isTextFile(file)) {
    if (file.size > MAX_TEXT_BYTES) return { error: `Text file "${file.name}" exceeds 100 KB.` };
    const mediaType = file.type || (file.name.toLowerCase().endsWith(".md") ? "text/markdown" : "text/plain");
    return { kind: "text", name: file.name, mediaType, size: file.size, data: await fileToText(file) };
  }
  return { error: `Unsupported file type: ${file.name || file.type}` };
}

let messageIdCounter = 0;
function nextId() {
  return `msg-${++messageIdCounter}-${Date.now()}`;
}

/**
 * An agent message exactly as the server handed it back. Opaque on purpose -
 * a paused turn is resumed by posting this array verbatim, so reshaping it
 * here would desync the tool call and result pairing the agent loop requires.
 */
interface WireMessage {
  role: "user" | "assistant";
  content: unknown;
}

/** A paused turn: the calls awaiting a decision plus the history to resume with. */
interface ApprovalRequest {
  pending: PendingApproval[];
  messages: WireMessage[];
  decision?: ApprovalDecision;
}

interface SSEEvent {
  type: "text" | "tool_start" | "tool_end" | "awaiting_approval" | "done" | "error";
  content?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  result?: unknown;
  error?: string;
  /** awaiting_approval only. */
  pending?: PendingApproval[];
  messages?: WireMessage[];
}

interface ChatProps {
  initialMessages?: ChatMessage[];
  onMessagesChange?: (messages: ChatMessage[]) => void;
  /** Called when file changes are detected from site_edit_files tool results */
  onFileChanged?: (info: { title: string; files?: { path: string; action: string }[] }, currentMessages: ChatMessage[]) => void;
  /** Navigate to a Galaxia view (e.g. after approving an action) */
  onNavigate?: (view: import("@/types/views").ViewMode) => void;
  /** Customize the empty-state shown before any messages exist */
  emptyState?: { title: string; description: string };
}

export interface ChatHandle {
  setInput: (text: string) => void;
}

const Chat = forwardRef<ChatHandle, ChatProps>(function Chat({ initialMessages, onMessagesChange, onFileChanged, onNavigate, emptyState }, ref) {
  const [messages, setMessages] = useState<ChatMessage[]>(initialMessages ?? []);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [actionPlans, setActionPlans] = useState<Record<string, PlannedAction[]>>({});
  // Paused turns, keyed by the assistant bubble the approval card hangs under.
  const [approvals, setApprovals] = useState<Record<string, ApprovalRequest>>({});
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Mirror of the latest messages so the streaming loop can compute the
  // next state synchronously without using setState updater functions
  // (calling parent callbacks like onFileChanged from inside an updater
  // triggers a cross-component-render warning under React 19/Next 16).
  const messagesRef = useRef<ChatMessage[]>(initialMessages ?? []);

  useImperativeHandle(ref, () => ({
    setInput: (text: string) => {
      setInput(text);
      // Focus the textarea after a tick so React has updated
      setTimeout(() => inputRef.current?.focus(), 0);
    },
  }));

  useEffect(() => {
    setMessages(initialMessages ?? []);
    messagesRef.current = initialMessages ?? [];
  }, [initialMessages]);

  // Keep the ref in sync if state is set by anything other than the
  // streaming loop (e.g. the imperative setInput handle below).
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  // Update both state and the ref in one place.
  const writeMessages = useCallback((next: ChatMessage[]) => {
    messagesRef.current = next;
    setMessages(next);
  }, []);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  const handleInputChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      setInput(e.target.value);
      e.target.style.height = "auto";
      e.target.style.height = `${Math.min(e.target.scrollHeight, 200)}px`;
    },
    []
  );

  const handleFilesPicked = useCallback(async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setAttachmentError(null);
    const slotsLeft = MAX_ATTACHMENTS_PER_MESSAGE - pendingAttachments.length;
    if (slotsLeft <= 0) {
      setAttachmentError(`Max ${MAX_ATTACHMENTS_PER_MESSAGE} attachments per message.`);
      return;
    }
    const next: ChatAttachment[] = [];
    for (const file of Array.from(files).slice(0, slotsLeft)) {
      const result = await readAttachment(file);
      if ("error" in result) {
        setAttachmentError(result.error);
        continue;
      }
      next.push(result);
    }
    if (next.length) setPendingAttachments((prev) => [...prev, ...next]);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, [pendingAttachments.length]);

  const removeAttachment = useCallback((index: number) => {
    setPendingAttachments((prev) => prev.filter((_, i) => i !== index));
    setAttachmentError(null);
  }, []);

  /**
   * Run one turn against /api/chat and fold the SSE stream into the transcript.
   *
   * Shared by a fresh message and by the resume that follows an approval
   * decision - the two differ only in the body, and a resumed turn streams back
   * exactly like any other.
   */
  const runTurn = useCallback(
    async (payload: Record<string, unknown>) => {
      setIsLoading(true);

      // currentAssistantId tracks the message the next streamed event writes into.
      // It is reassigned each time a text event arrives after a tool_end, which
      // splits each "text run" into its own bubble.
      let currentAssistantId = nextId();
      let startNewMessageOnNextText = false;
      const initialAssistant: ChatMessage = { id: currentAssistantId, role: "assistant", content: "", toolCalls: [], timestamp: Date.now() };
      writeMessages([...messagesRef.current, initialAssistant]);

      try {
        const response = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);

        const reader = response.body?.getReader();
        if (!reader) throw new Error("No response stream");
        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n\n");
          buffer = lines.pop() || "";

          for (const line of lines) {
            const dataLine = line.trim();
            if (!dataLine.startsWith("data: ")) continue;
            try {
              const event: SSEEvent = JSON.parse(dataLine.slice(6));

              // Compute the next messages array synchronously from the ref,
              // then call writeMessages and side effects outside any updater.
              const current = messagesRef.current;

              // The turn paused on a destructive call. No "done" follows, so
              // clear the spinner here and park the history on the bubble the
              // approval card will hang under.
              if (event.type === "awaiting_approval") {
                const req: ApprovalRequest = {
                  pending: event.pending ?? [],
                  messages: event.messages ?? [],
                };
                // When the model reached for the tool without saying anything
                // first, its bubble is empty - and an empty assistant bubble
                // renders as a spinner that would never resolve. Drop it and
                // hang the card off whatever precedes it.
                const idx = current.findIndex((m) => m.id === currentAssistantId);
                const bubble = idx === -1 ? null : current[idx];
                const isEmpty =
                  !!bubble && !bubble.content.trim() && !(bubble.toolCalls || []).length;
                const nextMessages = isEmpty
                  ? current.filter((m) => m.id !== currentAssistantId)
                  : current;
                const parkId =
                  (isEmpty ? nextMessages[nextMessages.length - 1]?.id : currentAssistantId) ??
                  currentAssistantId;
                if (isEmpty) writeMessages(nextMessages);
                setApprovals((prev) => ({ ...prev, [parkId]: req }));
                setIsLoading(false);
                onMessagesChange?.(nextMessages);
                continue;
              }

              // Text after a tool_end starts a fresh assistant bubble.
              if (event.type === "text" && startNewMessageOnNextText && (event.content || "").trim()) {
                const newId = nextId();
                const startContent = event.content || "";
                const newBubble: ChatMessage = { id: newId, role: "assistant", content: startContent, toolCalls: [], timestamp: Date.now() };
                writeMessages([...current, newBubble]);
                currentAssistantId = newId;
                startNewMessageOnNextText = false;
                continue;
              }

              const idx = current.findIndex((m) => m.id === currentAssistantId);
              if (idx === -1) continue;
              const msg: ChatMessage = { ...current[idx] };

              // Side effects to fire AFTER writeMessages (so the parent's
              // setState happens outside our render path, not inside it).
              let fireFileChanged: { info: { title: string; files?: { path: string; action: string }[] }; snapshot: ChatMessage[] } | null = null;
              let fireDoneActions: PlannedAction[] | null = null;
              let fireDoneOnMessagesChange = false;

              switch (event.type) {
                case "text":
                  msg.content += event.content || "";
                  break;
                case "tool_start": {
                  const tc: ToolCallResult = { id: event.id!, name: event.name!, input: event.input || {}, status: "running" };
                  msg.toolCalls = [...(msg.toolCalls || []), tc];
                  break;
                }
                case "tool_end": {
                  msg.toolCalls = (msg.toolCalls || []).map((tc) =>
                    tc.id === event.id ? { ...tc, result: event.result, error: event.error, status: event.error ? "error" as const : "success" as const } : tc
                  );
                  if (!event.error && event.result && typeof event.result === "object") {
                    const r = event.result as Record<string, unknown>;
                    if (r.filesChanged || r.pr_number) {
                      // snapshot is captured below after we build the new array
                      fireFileChanged = {
                        info: {
                          title: (r.pr_title as string) || (r.message as string) || "File changes",
                          files: Array.isArray(r.files) ? (r.files as { path: string; action: string }[]) : undefined,
                        },
                        snapshot: [],
                      };
                    }
                  }
                  break;
                }
                case "done": {
                  const { actions, cleanText } = parseActionPlan(msg.content);
                  if (actions.length > 0) {
                    msg.content = cleanText;
                    fireDoneActions = actions;
                  }
                  fireDoneOnMessagesChange = true;
                  break;
                }
                case "error":
                  msg.content += `\n\n**Error:** ${event.error || "Unknown error"}`;
                  break;
              }

              const nextMessages = [...current];
              nextMessages[idx] = msg;
              writeMessages(nextMessages);

              if (fireFileChanged) {
                fireFileChanged.snapshot = nextMessages;
                onFileChanged?.(fireFileChanged.info, nextMessages);
              }
              if (fireDoneActions) {
                const planActions = fireDoneActions;
                const planId = currentAssistantId;
                setActionPlans((prevPlans) => ({ ...prevPlans, [planId]: planActions }));
              }
              if (fireDoneOnMessagesChange) {
                onMessagesChange?.(nextMessages);
              }

              if (event.type === "tool_end") startNewMessageOnNextText = true;
            } catch { /* skip */ }
          }
        }
        onMessagesChange?.(messagesRef.current);
      } catch (err) {
        const current = messagesRef.current;
        const idx = current.findIndex((m) => m.id === currentAssistantId);
        if (idx !== -1) {
          const next = [...current];
          next[idx] = { ...current[idx], content: `**Error:** ${err instanceof Error ? err.message : "Failed to send message"}` };
          writeMessages(next);
        }
      } finally {
        setIsLoading(false);
      }
    },
    [writeMessages, onMessagesChange, onFileChanged]
  );

  const sendMessage = useCallback(
    async (e?: FormEvent) => {
      e?.preventDefault();
      const text = input.trim();
      const attachments = pendingAttachments;
      if ((!text && attachments.length === 0) || isLoading) return;

      const userMsg: ChatMessage = {
        id: nextId(),
        role: "user",
        content: text,
        attachments: attachments.length ? attachments : undefined,
        timestamp: Date.now(),
      };
      const updatedMessages = [...messages, userMsg];
      writeMessages(updatedMessages);
      setInput("");
      setPendingAttachments([]);
      setAttachmentError(null);
      if (inputRef.current) inputRef.current.style.height = "auto";

      await runTurn({
        messages: updatedMessages.map((m) => ({
          role: m.role,
          content: m.content,
          attachments: m.attachments,
        })),
      });
    },
    [input, pendingAttachments, isLoading, messages, writeMessages, runTurn]
  );

  /**
   * Resume a paused turn: the same endpoint, the same history verbatim, plus
   * the decision. The loop picks up where it stopped - approved calls run,
   * declined ones come back to the model as an error saying the user said no.
   */
  const resumeWithDecision = useCallback(
    async (messageId: string, approved: string[], declined: string[]) => {
      const req = approvals[messageId];
      if (!req || req.decision || isLoading) return;
      setApprovals((prev) => ({
        ...prev,
        [messageId]: { ...prev[messageId], decision: { approved, declined } },
      }));
      await runTurn({ messages: req.messages, approved, declined });
    },
    [approvals, isLoading, runTurn]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMessage(); }
    },
    [sendMessage]
  );

  return (
    <div className="flex h-full flex-col bg-background">
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-6">
        {messages.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <div className="text-center">
              <h2 className="text-xl font-semibold text-foreground">
                {emptyState?.title ?? "Galaxia"}
              </h2>
              <p className="mt-2 max-w-md text-sm text-muted">
                {emptyState?.description ?? "Ask me to manage tasks, write content for the website, check what needs review, schedule meetings, or anything else."}
              </p>
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-4">
            {messages.map((msg) => (
              <div key={msg.id}>
                <MessageBubble message={msg} onNavigate={onNavigate} />
                {approvals[msg.id] && (
                  <ToolApprovalCard
                    // A second pause can land on the same bubble; re-key so the
                    // new card starts undecided instead of inheriting the last
                    // one's submitted lock.
                    key={approvals[msg.id].pending.map((p) => p.id).join("-")}
                    pending={approvals[msg.id].pending}
                    decision={approvals[msg.id].decision}
                    onDecide={(approved, declined) =>
                      resumeWithDecision(msg.id, approved, declined)
                    }
                  />
                )}
                {actionPlans[msg.id] && (
                  <ActionPlanCard
                    actions={actionPlans[msg.id]}
                    onActionsChange={(updated) =>
                      setActionPlans((prev) => ({ ...prev, [msg.id]: updated }))
                    }
                    onNavigate={onNavigate}
                  />
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="border-t border-border bg-surface px-4 py-3">
        <div className="mx-auto max-w-3xl">
          {/* Attachment previews */}
          {pendingAttachments.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2">
              {pendingAttachments.map((att, i) => (
                <div key={`${att.name}-${i}`} className="group relative flex items-center gap-2 rounded-lg border border-border bg-surface-alt px-2 py-1.5 pr-7 text-xs text-foreground">
                  {att.kind === "image" ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={`data:${att.mediaType};base64,${att.data}`} alt={att.name} className="h-8 w-8 rounded object-cover" />
                  ) : att.kind === "document" ? (
                    <FileType className="h-4 w-4 text-muted" />
                  ) : (
                    <FileText className="h-4 w-4 text-muted" />
                  )}
                  <span className="max-w-[180px] truncate font-medium">{att.name}</span>
                  <button
                    type="button"
                    onClick={() => removeAttachment(i)}
                    className="absolute right-1 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted hover:bg-surface hover:text-foreground"
                    aria-label={`Remove ${att.name}`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
          {attachmentError && (
            <p className="mb-2 text-xs text-danger">{attachmentError}</p>
          )}
          <form onSubmit={sendMessage} className="flex items-end gap-2">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/*,application/pdf,text/*,.md,.txt,.json,.csv,.tsv,.log,.yaml,.yml,.ts,.tsx,.js,.jsx,.astro,.css,.html,.sh,.py"
              onChange={(e) => handleFilesPicked(e.target.files)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isLoading || pendingAttachments.length >= MAX_ATTACHMENTS_PER_MESSAGE}
              className="hud-btn hud-btn--secondary hud-btn--round flex h-10 w-10 shrink-0 items-center justify-center"
              title="Attach files (images, PDFs, text)"
            >
              <Paperclip className="h-4 w-4" />
            </button>
            <textarea
              ref={inputRef}
              value={input}
              onChange={handleInputChange}
              onKeyDown={handleKeyDown}
              placeholder="Ask anything - tasks, content, calendar, reviews..."
              rows={1}
              disabled={isLoading}
              className="flex-1 resize-none rounded-xl border border-border bg-surface-alt px-4 py-2.5 text-sm text-foreground placeholder-muted outline-none transition-colors focus:border-hblue-400 focus:ring-1 focus:ring-hblue-400 disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={isLoading || (!input.trim() && pendingAttachments.length === 0)}
              className="hud-btn hud-btn--primary flex h-10 w-10 items-center justify-center"
            >
              {isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
});

export default Chat;
