"use client";

import { GripVertical, X } from "lucide-react";
import type { WidgetId } from "@/lib/widget-store";
import { getWidgetDef } from "@/lib/widget-store";
import type { ResizeEdges } from "@/lib/use-grid-drag";

interface WidgetCardProps {
  widgetId: WidgetId;
  style: React.CSSProperties;
  isActive: boolean;
  onMoveStart: (e: React.PointerEvent) => void;
  onResizeStart: (edges: ResizeEdges, e: React.PointerEvent) => void;
  onRemove: (widgetId: WidgetId) => void;
  children: React.ReactNode;
}

export default function WidgetCard({
  widgetId,
  style,
  isActive,
  onMoveStart,
  onResizeStart,
  onRemove,
  children,
}: WidgetCardProps) {
  const def = getWidgetDef(widgetId);
  if (!def) return null;

  return (
    <div
      className={`absolute flex flex-col overflow-hidden rounded-xl border-2 bg-surface shadow-sm transition-shadow ${
        isActive
          ? "z-30 border-hblue-400 shadow-lg ring-2 ring-hblue-200/50"
          : "z-10 border-border-strong hover:shadow-md"
      }`}
      style={style}
    >
      {/* Header bar */}
      <div className="flex items-center gap-1 border-b border-border-light bg-surface-alt/50 px-2 py-1">
        <button
          className="cursor-grab touch-none p-0.5 text-muted/60 transition-colors hover:text-muted active:cursor-grabbing"
          title="Drag to move"
          onPointerDown={onMoveStart}
        >
          <GripVertical className="h-3.5 w-3.5" />
        </button>

        <span className="flex-1 truncate text-[11px] font-semibold text-muted/70">
          {def.label}
        </span>

        <button
          onClick={() => onRemove(widgetId)}
          className="p-0.5 text-muted/60 transition-colors hover:text-danger"
          title="Remove widget"
        >
          <X className="h-3 w-3" />
        </button>
      </div>

      {/* Widget content */}
      <div className="min-h-0 flex-1 overflow-auto">{children}</div>

      {/* ── Resize handles (z-40 to sit above content) ──── */}

      {/* Edges */}
      <div
        className="absolute inset-x-2 top-0 z-40 h-2 cursor-ns-resize touch-none"
        onPointerDown={(e) => onResizeStart({ top: true }, e)}
      />
      <div
        className="absolute inset-x-2 bottom-0 z-40 h-2 cursor-ns-resize touch-none"
        onPointerDown={(e) => onResizeStart({ bottom: true }, e)}
      />
      <div
        className="absolute inset-y-2 left-0 z-40 w-2 cursor-ew-resize touch-none"
        onPointerDown={(e) => onResizeStart({ left: true }, e)}
      />
      <div
        className="absolute inset-y-2 right-0 z-40 w-2 cursor-ew-resize touch-none"
        onPointerDown={(e) => onResizeStart({ right: true }, e)}
      />

      {/* Corners */}
      <div
        className="absolute left-0 top-0 z-50 h-4 w-4 cursor-nwse-resize touch-none"
        onPointerDown={(e) => onResizeStart({ top: true, left: true }, e)}
      />
      <div
        className="absolute right-0 top-0 z-50 h-4 w-4 cursor-nesw-resize touch-none"
        onPointerDown={(e) => onResizeStart({ top: true, right: true }, e)}
      />
      <div
        className="absolute bottom-0 left-0 z-50 h-4 w-4 cursor-nesw-resize touch-none"
        onPointerDown={(e) => onResizeStart({ bottom: true, left: true }, e)}
      />
      <div
        className="absolute bottom-0 right-0 z-50 h-4 w-4 cursor-nwse-resize touch-none"
        onPointerDown={(e) => onResizeStart({ bottom: true, right: true }, e)}
      />

      {/* Visible resize grip - bottom right corner */}
      <div className="pointer-events-none absolute bottom-1 right-1 z-50 text-muted/30">
        <svg width="10" height="10" viewBox="0 0 10 10">
          <line x1="9" y1="1" x2="1" y2="9" stroke="currentColor" strokeWidth="1.5" />
          <line x1="9" y1="5" x2="5" y2="9" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </div>
    </div>
  );
}
