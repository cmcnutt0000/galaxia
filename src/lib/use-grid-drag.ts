/**
 * useGridDrag - custom hook for pointer-based drag-to-move and resize
 * on a freeform dot-grid widget dashboard.
 */

import { useState, useCallback, useRef, useEffect } from "react";
import type { WidgetId, WidgetPlacement } from "./widget-store";
import { getWidgetDef, GRID_COLS, hasCollision } from "./widget-store";

// Which edges are being resized
export interface ResizeEdges {
  top?: boolean;
  right?: boolean;
  bottom?: boolean;
  left?: boolean;
}

export interface GhostRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface DragState {
  type: "move" | "resize";
  widgetId: WidgetId;
  // Starting pointer position in page pixels
  startPageX: number;
  startPageY: number;
  // Original placement at drag start
  original: WidgetPlacement;
  // For resize: which edges
  edges?: ResizeEdges;
}

interface UseGridDragOptions {
  placements: WidgetPlacement[];
  cellSize: number;
  gap: number;
  /** Optional separate row height for rectangular cells (defaults to cellSize) */
  rowHeight?: number;
  onPlacementsChange: (placements: WidgetPlacement[]) => void;
}

interface UseGridDragReturn {
  activeWidgetId: WidgetId | null;
  isDragging: boolean;
  isResizing: boolean;
  ghostRect: GhostRect | null;
  /** Pixel offset to apply to the dragged widget (transform: translate) */
  dragOffset: { x: number; y: number } | null;
  handleMoveStart: (widgetId: WidgetId, e: React.PointerEvent) => void;
  handleResizeStart: (
    widgetId: WidgetId,
    edges: ResizeEdges,
    e: React.PointerEvent
  ) => void;
}

export function useGridDrag({
  placements,
  cellSize,
  gap,
  rowHeight,
  onPlacementsChange,
}: UseGridDragOptions): UseGridDragReturn {
  const [activeWidgetId, setActiveWidgetId] = useState<WidgetId | null>(null);
  const [interactionType, setInteractionType] = useState<"move" | "resize" | null>(null);
  const [ghostRect, setGhostRect] = useState<GhostRect | null>(null);
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number } | null>(
    null
  );

  const dragState = useRef<DragState | null>(null);
  const rafId = useRef<number>(0);
  // Keep a ref to the latest placements so event handlers always see current data
  const placementsRef = useRef(placements);
  placementsRef.current = placements;

  const cellUnitX = cellSize + gap;
  const cellUnitY = (rowHeight ?? cellSize) + gap;

  // --- Move ---

  const handleMoveStart = useCallback(
    (widgetId: WidgetId, e: React.PointerEvent) => {
      e.preventDefault();
      const el = e.currentTarget as HTMLElement;
      el.setPointerCapture(e.pointerId);

      const original = placementsRef.current.find(
        (p) => p.widgetId === widgetId
      );
      if (!original) return;

      dragState.current = {
        type: "move",
        widgetId,
        startPageX: e.pageX,
        startPageY: e.pageY,
        original: { ...original },
      };
      setActiveWidgetId(widgetId);
      setInteractionType("move");
      setDragOffset({ x: 0, y: 0 });
      setGhostRect({ ...original });
    },
    []
  );

  const handleResizeStart = useCallback(
    (widgetId: WidgetId, edges: ResizeEdges, e: React.PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const el = e.currentTarget as HTMLElement;
      el.setPointerCapture(e.pointerId);

      const original = placementsRef.current.find(
        (p) => p.widgetId === widgetId
      );
      if (!original) return;

      dragState.current = {
        type: "resize",
        widgetId,
        startPageX: e.pageX,
        startPageY: e.pageY,
        original: { ...original },
        edges,
      };
      setActiveWidgetId(widgetId);
      setInteractionType("resize");
      setDragOffset(null);
      setGhostRect({ ...original });
    },
    []
  );

  // --- Pointer move / up handlers (on document) ---

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const state = dragState.current;
      if (!state) return;

      cancelAnimationFrame(rafId.current);
      rafId.current = requestAnimationFrame(() => {
        const dx = e.pageX - state.startPageX;
        const dy = e.pageY - state.startPageY;

        if (state.type === "move") {
          setDragOffset({ x: dx, y: dy });

          // Snap delta to grid units (separate X/Y scaling)
          const gridDx = Math.round(dx / cellUnitX);
          const gridDy = Math.round(dy / cellUnitY);

          let newX = state.original.x + gridDx;
          let newY = state.original.y + gridDy;

          // Clamp
          newX = Math.max(0, Math.min(GRID_COLS - state.original.w, newX));
          newY = Math.max(0, newY);

          const candidate: WidgetPlacement = {
            ...state.original,
            x: newX,
            y: newY,
          };

          if (!hasCollision(candidate, placementsRef.current)) {
            setGhostRect({
              x: newX,
              y: newY,
              w: state.original.w,
              h: state.original.h,
            });
          }
        } else if (state.type === "resize") {
          const edges = state.edges!;
          const gridDx = Math.round(dx / cellUnitX);
          const gridDy = Math.round(dy / cellUnitY);
          const def = getWidgetDef(state.widgetId);
          const maxW = def.maxW ?? GRID_COLS;

          let { x, y, w, h } = state.original;

          if (edges.right) {
            w = Math.max(def.minW, Math.min(maxW, w + gridDx));
            // Don't exceed grid boundary
            if (x + w > GRID_COLS) w = GRID_COLS - x;
          }
          if (edges.bottom) {
            h = Math.max(def.minH, h + gridDy);
          }
          if (edges.left) {
            const newX = Math.max(0, x + gridDx);
            const newW = w - (newX - x);
            if (newW >= def.minW) {
              x = newX;
              w = newW;
            }
          }
          if (edges.top) {
            const newY = Math.max(0, y + gridDy);
            const newH = h - (newY - y);
            if (newH >= def.minH) {
              y = newY;
              h = newH;
            }
          }

          const candidate: WidgetPlacement = {
            widgetId: state.widgetId,
            x,
            y,
            w,
            h,
          };

          if (!hasCollision(candidate, placementsRef.current)) {
            setGhostRect({ x, y, w, h });
          }
        }
      });
    };

    const onPointerUp = () => {
      const state = dragState.current;
      if (!state) return;

      cancelAnimationFrame(rafId.current);

      // Commit the ghost rect as the final position
      const ghost = ghostRect;
      if (ghost) {
        const updated = placementsRef.current.map((p) =>
          p.widgetId === state.widgetId
            ? { ...p, x: ghost.x, y: ghost.y, w: ghost.w, h: ghost.h }
            : p
        );
        onPlacementsChange(updated);
      }

      dragState.current = null;
      setActiveWidgetId(null);
      setInteractionType(null);
      setDragOffset(null);
      setGhostRect(null);
    };

    document.addEventListener("pointermove", onPointerMove);
    document.addEventListener("pointerup", onPointerUp);
    return () => {
      document.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("pointerup", onPointerUp);
      cancelAnimationFrame(rafId.current);
    };
    // ghostRect is used in onPointerUp - we need it fresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cellUnitX, cellUnitY, onPlacementsChange, ghostRect]);

  return {
    activeWidgetId,
    isDragging: interactionType === "move",
    isResizing: interactionType === "resize",
    ghostRect,
    dragOffset,
    handleMoveStart,
    handleResizeStart,
  };
}
