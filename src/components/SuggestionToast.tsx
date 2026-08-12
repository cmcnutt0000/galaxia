"use client";

import { useState, useEffect, useCallback } from "react";
import { X, Loader2, Check, Newspaper } from "lucide-react";
import { onHUDEvent, type HUDEvent } from "@/lib/event-bus";
import { bumpRealtimeTable } from "@/lib/use-realtime";

interface Suggestion {
  system: string;
  action: string;
  label: string;
  reason: string;
  /** Pre-resolved parameters for the action. */
  params?: Record<string, unknown>;
}

type Toast =
  | {
      id: string;
      kind: "suggestions";
      event: HUDEvent;
      suggestions: Suggestion[];
      executing: Set<number>;
      done: Set<number>;
    }
  | {
      id: string;
      kind: "newsletter";
      taskName: string;
      link: string | null;
      status: "idle" | "adding" | "added";
    };

export default function SuggestionToast() {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const handleEvent = useCallback(async (event: HUDEvent) => {
    // Deterministic prompt: every task completion asks about the newsletter.
    if (event.type === "newsletter_prompt") {
      const toast: Toast = {
        id: `nl-${event.taskId}-${Date.now()}`,
        kind: "newsletter",
        taskName: event.taskName,
        link: event.link,
        status: "idle",
      };
      setToasts((prev) => [...prev.slice(-2), toast]);
      return;
    }

    // AI-suggested follow-ups for other events.
    try {
      const res = await fetch("/api/agent-suggest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ event }),
      });
      const { suggestions } = await res.json();
      if (!suggestions || suggestions.length === 0) return;

      const toast: Toast = {
        id: `toast-${Date.now()}`,
        kind: "suggestions",
        event,
        suggestions,
        executing: new Set(),
        done: new Set(),
      };
      setToasts((prev) => [...prev.slice(-2), toast]); // Keep max 3
    } catch {
      // Silently fail — suggestions are non-critical
    }
  }, []);

  useEffect(() => {
    return onHUDEvent(handleEvent);
  }, [handleEvent]);

  const dismiss = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  const executeAction = async (toastId: string, idx: number, suggestion: Suggestion) => {
    setToasts((prev) =>
      prev.map((t) =>
        t.id === toastId && t.kind === "suggestions"
          ? { ...t, executing: new Set(t.executing).add(idx) }
          : t
      )
    );

    try {
      await fetch("/api/agent-actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          system: suggestion.system,
          action: suggestion.action,
          params: suggestion.params || {},
        }),
      });
      if (suggestion.system === "newsletter") bumpRealtimeTable("newsletter_ideas");
    } catch {
      // Non-critical
    }

    setToasts((prev) =>
      prev.map((t) => {
        if (t.id !== toastId || t.kind !== "suggestions") return t;
        const executing = new Set(t.executing);
        executing.delete(idx);
        const done = new Set(t.done);
        done.add(idx);
        return { ...t, executing, done };
      })
    );
  };

  const addToNewsletter = async (toastId: string, taskName: string, link: string | null) => {
    setToasts((prev) =>
      prev.map((t) => (t.id === toastId && t.kind === "newsletter" ? { ...t, status: "adding" } : t))
    );
    try {
      await fetch("/api/agent-actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          system: "newsletter",
          action: "add_to_queue",
          params: { text: taskName, link, source: "Task" },
        }),
      });
      bumpRealtimeTable("newsletter_ideas");
    } catch {
      // Non-critical
    }
    setToasts((prev) =>
      prev.map((t) => (t.id === toastId && t.kind === "newsletter" ? { ...t, status: "added" } : t))
    );
  };

  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2" style={{ maxWidth: 360 }}>
      {toasts.map((toast) =>
        toast.kind === "newsletter" ? (
          <div
            key={toast.id}
            className="animate-[fadeSlideIn_200ms_ease-out] rounded-xl border-2 border-border-strong bg-surface p-3 shadow-lg"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Newspaper className="h-3.5 w-3.5 text-hblue-500" />
                <p className="text-xs font-bold text-foreground">Task completed</p>
              </div>
              <button
                onClick={() => dismiss(toast.id)}
                className="shrink-0 rounded p-0.5 text-muted transition-colors hover:text-foreground"
              >
                <X className="h-3 w-3" />
              </button>
            </div>

            <p className="mt-1.5 text-[11px] leading-snug text-muted">
              Include <span className="font-medium text-foreground">&ldquo;{toast.taskName}&rdquo;</span> in
              the next newsletter?
            </p>

            {toast.status === "added" ? (
              <div className="mt-2 flex items-center gap-1 text-[11px] font-medium text-success">
                <Check className="h-3.5 w-3.5" />
                Added to the queue
              </div>
            ) : (
              <div className="mt-2 flex gap-1.5">
                <button
                  onClick={() => addToNewsletter(toast.id, toast.taskName, toast.link)}
                  disabled={toast.status === "adding"}
                  className="hud-btn hud-btn--primary flex items-center gap-1 px-2.5 py-1 text-[11px]"
                >
                  {toast.status === "adding" && <Loader2 className="h-3 w-3 animate-spin" />}
                  Add to newsletter
                </button>
                <button
                  onClick={() => dismiss(toast.id)}
                  className="rounded-lg border border-border-light bg-surface-alt px-2.5 py-1 text-[11px] font-medium text-muted transition-colors hover:text-foreground"
                >
                  No thanks
                </button>
              </div>
            )}
          </div>
        ) : (
          <SuggestionCard
            key={toast.id}
            toast={toast}
            onDismiss={() => dismiss(toast.id)}
            onExecute={(idx, s) => executeAction(toast.id, idx, s)}
          />
        )
      )}
    </div>
  );
}

function SuggestionCard({
  toast,
  onDismiss,
  onExecute,
}: {
  toast: Extract<Toast, { kind: "suggestions" }>;
  onDismiss: () => void;
  onExecute: (idx: number, suggestion: Suggestion) => void;
}) {
  const title =
    toast.event.type === "task_completed"
      ? `Task completed: ${toast.event.taskName}`
      : toast.event.type === "pr_merged"
        ? `PR merged: ${toast.event.title}`
        : toast.event.type === "article_published"
          ? `Published: ${toast.event.title}`
          : "Update";

  return (
    <div className="animate-[fadeSlideIn_200ms_ease-out] rounded-xl border-2 border-border-strong bg-surface p-3 shadow-lg">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-bold text-foreground">{title}</p>
        <button
          onClick={onDismiss}
          className="shrink-0 rounded p-0.5 text-muted transition-colors hover:text-foreground"
        >
          <X className="h-3 w-3" />
        </button>
      </div>

      <div className="mt-2 flex flex-wrap gap-1.5">
        {toast.suggestions.map((s, i) => {
          const isExecuting = toast.executing.has(i);
          const isDone = toast.done.has(i);
          return (
            <button
              key={i}
              onClick={() => !isDone && !isExecuting && onExecute(i, s)}
              disabled={isDone || isExecuting}
              title={s.reason}
              className={`flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                isDone
                  ? "border-success/30 bg-success-light/30 text-success"
                  : "border-border-light bg-surface-alt text-foreground hover:bg-surface-hover"
              } disabled:opacity-60`}
            >
              {isExecuting && <Loader2 className="h-3 w-3 animate-spin" />}
              {isDone ? "Done" : s.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
