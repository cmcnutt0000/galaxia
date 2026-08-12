"use client";

import { useState } from "react";
import {
  Kanban,
  FileText,
  Newspaper,
  Share2,
  Calendar,
  Check,
  X,
  Loader2,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
} from "lucide-react";
import type { PlannedAction, ActionSystem } from "@/lib/action-plan";
import type { ViewMode } from "@/types/views";

const SYSTEM_ICONS: Record<ActionSystem, typeof Kanban> = {
  gantt: Kanban,
  wiki: FileText,
  newsletter: Newspaper,
  calendar: Calendar,
};

const SYSTEM_COLORS: Record<ActionSystem, string> = {
  gantt: "text-hblue-600",
  wiki: "text-amber-600",
  newsletter: "text-purple-600",
  calendar: "text-rose-600",
};

/** Map action systems to Galaxia views for navigation */
const SYSTEM_VIEW: Record<ActionSystem, ViewMode> = {
  gantt: "workspace",
  wiki: "wiki",
  newsletter: "newsletter",
  calendar: "dashboard",
};

interface ActionPlanCardProps {
  actions: PlannedAction[];
  onActionsChange: (actions: PlannedAction[]) => void;
  onNavigate?: (view: ViewMode) => void;
}

export default function ActionPlanCard({
  actions,
  onActionsChange,
  onNavigate,
}: ActionPlanCardProps) {
  const [executing, setExecuting] = useState<Set<string>>(new Set());

  if (actions.length === 0) return null;

  const pendingCount = actions.filter((a) => a.status === "pending").length;

  async function executeAction(action: PlannedAction) {
    setExecuting((prev) => new Set(prev).add(action.id));
    updateAction(action.id, { status: "executing" });

    try {
      const res = await fetch("/api/agent-actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          system: action.system,
          action: action.action,
          params: action.params,
        }),
      });

      const data = await res.json();
      if (data.success) {
        updateAction(action.id, { status: "done", result: data.result });
      } else {
        updateAction(action.id, {
          status: "error",
          error: data.error || "Unknown error",
        });
      }
    } catch (e) {
      updateAction(action.id, {
        status: "error",
        error: e instanceof Error ? e.message : "Network error",
      });
    } finally {
      setExecuting((prev) => {
        const next = new Set(prev);
        next.delete(action.id);
        return next;
      });
    }
  }

  function updateAction(id: string, updates: Partial<PlannedAction>) {
    onActionsChange(
      actions.map((a) => (a.id === id ? { ...a, ...updates } : a))
    );
  }

  function approveAll() {
    for (const action of actions) {
      if (action.status === "pending") {
        executeAction(action);
      }
    }
  }

  function skipAll() {
    onActionsChange(
      actions.map((a) =>
        a.status === "pending" ? { ...a, status: "rejected" } : a
      )
    );
  }

  return (
    <div className="mt-3 rounded-lg border border-border bg-surface p-3">
      <p className="mb-2 text-[11px] font-bold  text-muted">
        Recommended follow-ups
      </p>

      <div className="flex flex-col gap-2">
        {actions.map((action) => {
          const Icon = SYSTEM_ICONS[action.system] || FileText;
          const color = SYSTEM_COLORS[action.system] || "text-muted";
          const isExecuting = executing.has(action.id);

          return (
            <div
              key={action.id}
              className={`flex items-start gap-2 rounded-md px-2 py-1.5 text-xs transition-colors ${
                action.status === "done"
                  ? "bg-success-light/30"
                  : action.status === "error"
                    ? "bg-danger-light/30"
                    : action.status === "rejected"
                      ? "opacity-40"
                      : "bg-surface-alt/50"
              }`}
            >
              <Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${color}`} />

              <div className="flex-1 min-w-0">
                <p className="font-medium text-foreground">{action.reason}</p>
                <p className="mt-0.5 text-[10px] text-muted">
                  {action.system} / {action.action}
                </p>
              </div>

              {action.status === "pending" && (
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    onClick={() => executeAction(action)}
                    disabled={isExecuting}
                    className="rounded bg-hblue-600 px-2 py-0.5 text-[10px] font-medium text-white transition-colors hover:bg-hblue-700 disabled:opacity-50"
                  >
                    Approve
                  </button>
                  <button
                    onClick={() =>
                      updateAction(action.id, { status: "rejected" })
                    }
                    className="rounded px-1.5 py-0.5 text-[10px] text-muted transition-colors hover:text-foreground"
                  >
                    Skip
                  </button>
                </div>
              )}

              {action.status === "executing" && (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-hblue-500" />
              )}

              {action.status === "done" && (
                <div className="flex shrink-0 items-center gap-1">
                  {onNavigate && (
                    <button
                      onClick={() => onNavigate(SYSTEM_VIEW[action.system])}
                      className="flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium text-hblue-600 transition-colors hover:bg-hblue-50"
                    >
                      Go to
                      <ExternalLink className="h-2.5 w-2.5" />
                    </button>
                  )}
                  <CheckCircle2 className="h-3.5 w-3.5 text-success" />
                </div>
              )}

              {action.status === "error" && (
                <div className="flex shrink-0 items-center gap-1" title={action.error}>
                  <AlertCircle className="h-3.5 w-3.5 text-danger" />
                </div>
              )}

              {action.status === "rejected" && (
                <X className="h-3.5 w-3.5 shrink-0 text-muted" />
              )}
            </div>
          );
        })}
      </div>

      {pendingCount > 1 && (
        <div className="mt-2 flex items-center justify-end gap-2 border-t border-border pt-2">
          <button
            onClick={approveAll}
            className="flex items-center gap-1 rounded bg-hblue-600 px-2.5 py-1 text-[10px] font-medium text-white transition-colors hover:bg-hblue-700"
          >
            <Check className="h-3 w-3" />
            Approve All
          </button>
          <button
            onClick={skipAll}
            className="rounded px-2 py-1 text-[10px] text-muted transition-colors hover:text-foreground"
          >
            Skip All
          </button>
        </div>
      )}
    </div>
  );
}
