"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import { Plus, LayoutGrid } from "lucide-react";
import type {
  WidgetId,
  DashboardLayout,
  WidgetPlacement,
} from "@/lib/widget-store";
import {
  loadLayout,
  loadLayoutFromServer,
  saveLayout,
  DEFAULT_LAYOUT,
  getWidgetDef,
  findFirstAvailablePosition,
  compactLayout,
  getLayoutHeight,
  GRID_COLS,
} from "@/lib/widget-store";
import { useGridDrag } from "@/lib/use-grid-drag";
import WidgetCard from "./WidgetCard";
import WidgetPicker from "./WidgetPicker";

import MyTasks from "@/components/MyTasks";
import UpcomingEvents from "@/components/UpcomingEvents";
import ContentChanges from "@/components/ContentChanges";
import NeedsReview from "@/components/NeedsReview";
import Chat from "@/components/Chat";
import DashboardHome from "@/components/DashboardHome";
import QuickLinks from "./QuickLinks";
import AnalyticsWidget from "./AnalyticsWidget";
import NewsletterWidget from "./NewsletterWidget";

import type { ChatMessage } from "@/types";

import type { ViewMode } from "@/types/views";

export interface WidgetGridContext {
  onNavigate: (view: ViewMode) => void;
  /** Email of the signed-in user - lets widgets scope to "me" (e.g. My Tasks) */
  userEmail?: string;
  activeConversation?: { messages: ChatMessage[] } | null;
  onMessagesChange: (messages: ChatMessage[]) => void;
  onFileChanged: (
    info: { title: string; files?: { path: string; action: string }[] },
    currentMessages: ChatMessage[]
  ) => void;
  activeId: string | null;
}

interface WidgetGridProps {
  context: WidgetGridContext;
  pickerOpen: boolean;
  setPickerOpen: (open: boolean) => void;
}

const GAP = 8;
const PADDING = 24;
const EXTRA_ROWS = 1;
/** Row height as a fraction of column width - makes cells rectangular (wider than tall) */
const ROW_HEIGHT_RATIO = 0.7;

export default function WidgetGrid({ context, pickerOpen, setPickerOpen }: WidgetGridProps) {
  const [layout, setLayout] = useState<DashboardLayout | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [cellSize, setCellSize] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);

  // Load layout: localStorage first (instant), then server (authoritative)
  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(async () => {
      if (cancelled) return;
      setLayout(loadLayout());
      setLoaded(true);
      const serverLayout = await loadLayoutFromServer();
      if (!cancelled && serverLayout) setLayout(serverLayout);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Measure container width → compute cell size.
  // Use a callback ref pattern so we re-attach whenever the element mounts.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const measure = () => {
      const w = el.clientWidth - PADDING * 2;
      if (w > 0) {
        const cs = (w - (GRID_COLS - 1) * GAP) / GRID_COLS;
        setCellSize(Math.max(cs, 40));
      }
    };

    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [loaded]); // re-run after loaded flips so the ref is attached

  const cellUnitX = cellSize + GAP;
  const cellUnitY = Math.round(cellSize * ROW_HEIGHT_RATIO) + GAP;

  // Persist layout changes
  const persistLayout = useCallback((next: DashboardLayout) => {
    setLayout(next);
    saveLayout(next);
  }, []);

  const handlePlacementsChange = useCallback(
    (widgets: WidgetPlacement[]) => {
      persistLayout({ version: 2, widgets });
    },
    [persistLayout]
  );

  const rowHeight = Math.round(cellSize * ROW_HEIGHT_RATIO);

  // Drag hook
  const {
    activeWidgetId,
    isResizing,
    ghostRect,
    dragOffset,
    handleMoveStart,
    handleResizeStart,
  } = useGridDrag({
    placements: layout?.widgets ?? [],
    cellSize,
    gap: GAP,
    rowHeight,
    onPlacementsChange: handlePlacementsChange,
  });

  // --- Widget actions ---

  const addWidget = useCallback(
    (id: WidgetId) => {
      const def = getWidgetDef(id);
      if (!def) return;
      const widgets = layout?.widgets ?? [];
      const pos = findFirstAvailablePosition(
        widgets,
        def.defaultW,
        def.defaultH
      );
      const next: DashboardLayout = {
        version: 2,
        widgets: [
          ...widgets,
          {
            widgetId: id,
            x: pos.x,
            y: pos.y,
            w: def.defaultW,
            h: def.defaultH,
          },
        ],
      };
      persistLayout(next);
      setPickerOpen(false);
    },
    [layout, persistLayout, setPickerOpen]
  );

  const removeWidget = useCallback(
    (id: WidgetId) => {
      if (!layout) return;
      const filtered = layout.widgets.filter((w) => w.widgetId !== id);
      persistLayout({ version: 2, widgets: compactLayout(filtered) });
    },
    [layout, persistLayout]
  );

  const useDefaultLayout = useCallback(() => {
    persistLayout({ ...DEFAULT_LAYOUT });
  }, [persistLayout]);

  // --- Render widget content ---

  const renderWidget = (widgetId: WidgetId) => {
    switch (widgetId) {
      case "my-tasks":
        return (
          <MyTasks
            onNavigateToProjects={() => context.onNavigate("workspace")}
            userEmail={context.userEmail}
          />
        );
      case "calendar":
        return <UpcomingEvents />;
      case "content-changes":
        return <ContentChanges />;
      case "pr-review":
        return <NeedsReview />;
      case "chat":
        return (
          <Chat
            key={context.activeId || "new"}
            initialMessages={context.activeConversation?.messages}
            onMessagesChange={context.onMessagesChange}
            onFileChanged={context.onFileChanged}
          />
        );
      case "quick-links":
        return <QuickLinks />;
      case "welcome":
        return <DashboardHome onNavigate={context.onNavigate} />;
      case "analytics":
        return (
          <AnalyticsWidget
            onNavigate={() => context.onNavigate("analytics")}
          />
        );
      case "newsletter":
        return (
          <NewsletterWidget
            onNavigate={() => context.onNavigate("newsletter")}
          />
        );
      default:
        return null;
    }
  };

  // --- Positioning helper ---

  const getWidgetStyle = (p: WidgetPlacement): React.CSSProperties => {
    const isActive = activeWidgetId === p.widgetId;
    const isBeingDragged = isActive && dragOffset;
    const isBeingResized = isActive && isResizing && ghostRect;

    // During resize, use the ghost rect so the card visually follows the edge
    const rect = isBeingResized ? ghostRect : p;

    return {
      left: PADDING + rect.x * cellUnitX,
      top: PADDING + rect.y * cellUnitY,
      width: rect.w * cellUnitX - GAP,
      height: rect.h * cellUnitY - GAP,
      ...(isBeingDragged
        ? {
            transform: `translate(${dragOffset.x}px, ${dragOffset.y}px)`,
            opacity: 0.7,
            zIndex: 50,
            transition: "none",
          }
        : isBeingResized
          ? {
              zIndex: 50,
              transition: "none",
            }
          : {
              transition:
                "left 0.2s ease, top 0.2s ease, width 0.2s ease, height 0.2s ease",
            }),
    };
  };

  // --- Derived state ---

  const hasWidgets = layout && layout.widgets.length > 0;
  const layoutHeight = hasWidgets ? getLayoutHeight(layout.widgets) : 0;
  const gridPixelHeight =
    hasWidgets && cellSize > 0
      ? (layoutHeight + EXTRA_ROWS) * cellUnitY + PADDING * 2
      : 0;
  const placedIds = hasWidgets
    ? layout.widgets.map((w) => w.widgetId)
    : [];

  // --- Render ---
  // Always render the same root div so containerRef stays attached.

  return (
    <div className="h-full overflow-y-auto" ref={containerRef}>
      {!loaded ? null : !hasWidgets ? (
        /* ── Empty state ───────────────────────────────────── */
        <div className="flex h-full flex-col items-center justify-center gap-4 p-8">
          <div className="rounded-2xl bg-surface-alt p-6 text-muted">
            <LayoutGrid className="h-12 w-12" />
          </div>
          <h2 className="text-lg font-bold text-foreground">
            Your dashboard is empty
          </h2>
          <p className="max-w-sm text-center text-sm text-muted">
            Add widgets to customize your dashboard with the tools and information you
            use most.
          </p>
          <button
            onClick={() => setPickerOpen(true)}
            className="hud-btn hud-btn--primary mt-2 flex items-center gap-2 px-5 py-2.5 text-sm"
          >
            <Plus className="h-4 w-4" />
            Add Widgets
          </button>
          <button
            onClick={useDefaultLayout}
            className="text-xs text-muted transition-colors hover:text-foreground"
          >
            or use default layout
          </button>

          {pickerOpen && (
            <WidgetPicker
              placedWidgetIds={[]}
              onAdd={addWidget}
              onClose={() => setPickerOpen(false)}
            />
          )}
        </div>
      ) : (
        /* ── Grid ──────────────────────────────────────────── */
        <>
          {/* Dot grid canvas */}
          <div
            className="relative select-none"
            style={{
              minHeight: gridPixelHeight,
              backgroundImage: `radial-gradient(circle, var(--border-light) 1px, transparent 1px)`,
              backgroundSize: `${cellUnitX}px ${cellUnitY}px`,
              backgroundPosition: `${PADDING}px ${PADDING}px`,
            }}
          >
            {/* Ghost rectangle during drag/resize */}
            {ghostRect && cellSize > 0 && (
              <div
                className="pointer-events-none absolute z-20 rounded-xl border-2 border-dashed border-hblue-400 bg-hblue-100/40"
                style={{
                  left: PADDING + ghostRect.x * cellUnitX,
                  top: PADDING + ghostRect.y * cellUnitY,
                  width: ghostRect.w * cellUnitX - GAP,
                  height: ghostRect.h * cellUnitY - GAP,
                  transition:
                    "left 0.1s ease, top 0.1s ease, width 0.1s ease, height 0.1s ease",
                }}
              />
            )}

            {/* Widgets */}
            {cellSize > 0 &&
              layout.widgets.map((p) => (
                <WidgetCard
                  key={p.widgetId}
                  widgetId={p.widgetId}
                  style={getWidgetStyle(p)}
                  isActive={activeWidgetId === p.widgetId}
                  onMoveStart={(e) => handleMoveStart(p.widgetId, e)}
                  onResizeStart={(edges, e) =>
                    handleResizeStart(p.widgetId, edges, e)
                  }
                  onRemove={removeWidget}
                >
                  {renderWidget(p.widgetId)}
                </WidgetCard>
              ))}
          </div>

          {/* Picker modal */}
          {pickerOpen && (
            <WidgetPicker
              placedWidgetIds={placedIds}
              onAdd={addWidget}
              onClose={() => setPickerOpen(false)}
            />
          )}
        </>
      )}
    </div>
  );
}
