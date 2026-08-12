"use client";

import { X, Plus } from "lucide-react";
import {
  CheckSquare,
  CalendarDays,
  FileEdit,
  GitPullRequest,
  MessageSquare,
  ExternalLink,
  LayoutDashboard,
} from "lucide-react";
import type { WidgetId, WidgetDef } from "@/lib/widget-store";
import { WIDGET_REGISTRY } from "@/lib/widget-store";

const ICON_MAP: Record<string, React.ReactNode> = {
  CheckSquare: <CheckSquare className="h-5 w-5" />,
  CalendarDays: <CalendarDays className="h-5 w-5" />,
  FileEdit: <FileEdit className="h-5 w-5" />,
  GitPullRequest: <GitPullRequest className="h-5 w-5" />,
  MessageSquare: <MessageSquare className="h-5 w-5" />,
  ExternalLink: <ExternalLink className="h-5 w-5" />,
  LayoutDashboard: <LayoutDashboard className="h-5 w-5" />,
};

interface WidgetPickerProps {
  placedWidgetIds: WidgetId[];
  onAdd: (id: WidgetId) => void;
  onClose: () => void;
}

export default function WidgetPicker({
  placedWidgetIds,
  onAdd,
  onClose,
}: WidgetPickerProps) {
  const available = WIDGET_REGISTRY.filter(
    (w) => !placedWidgetIds.includes(w.id)
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-neutral-900/50 backdrop-blur-sm"
        onClick={onClose}
      />

      {/* Modal */}
      <div className="relative z-10 mx-4 w-full max-w-lg rounded-xl border-2 border-border-strong bg-surface shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
          <h2 className="text-sm font-bold text-foreground">Add Widget</h2>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-muted transition-colors hover:bg-surface-alt hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Widget list */}
        <div className="max-h-[60vh] overflow-y-auto p-3">
          {available.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted">
              All widgets have been added to your dashboard.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {available.map((w) => (
                <WidgetOption key={w.id} def={w} onAdd={onAdd} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function WidgetOption({
  def,
  onAdd,
}: {
  def: WidgetDef;
  onAdd: (id: WidgetId) => void;
}) {
  return (
    <button
      onClick={() => onAdd(def.id)}
      className="group flex items-start gap-3 rounded-lg border border-border-light p-3 text-left transition-all hover:border-hblue-300 hover:bg-hblue-50/50"
    >
      <div className="shrink-0 rounded-md bg-surface-alt p-2 text-muted transition-colors group-hover:bg-hblue-100 group-hover:text-hblue-600">
        {ICON_MAP[def.icon] ?? <LayoutDashboard className="h-5 w-5" />}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="text-sm font-semibold text-foreground">
            {def.label}
          </span>
          <Plus className="h-3 w-3 text-muted opacity-0 transition-opacity group-hover:opacity-100" />
        </div>
        <p className="mt-0.5 text-xs leading-relaxed text-muted">
          {def.description}
        </p>
      </div>
    </button>
  );
}
