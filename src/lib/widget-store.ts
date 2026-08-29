/**
 * Widget dashboard store - types, registry, localStorage persistence,
 * and layout algorithms for a freeform dot-grid dashboard.
 *
 * Grid: 12 columns, unlimited rows. Each cell is square (cellSize = containerWidth / 12).
 * Widgets are positioned with { x, y, w, h } in grid units.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type WidgetId =
  | "my-tasks"
  | "calendar"
  | "content-changes"
  | "pr-review"
  | "chat"
  | "quick-links"
  | "welcome"
  | "analytics"
  | "newsletter";

export const GRID_COLS = 12;

export interface WidgetPlacement {
  widgetId: WidgetId;
  x: number; // column (0-based)
  y: number; // row (0-based)
  w: number; // width in grid units
  h: number; // height in grid units
}

export interface DashboardLayout {
  version: number;
  widgets: WidgetPlacement[];
}

// ---------------------------------------------------------------------------
// Widget registry
// ---------------------------------------------------------------------------

export interface WidgetDef {
  id: WidgetId;
  label: string;
  description: string;
  defaultW: number;
  defaultH: number;
  minW: number;
  minH: number;
  maxW?: number;
  icon: string; // lucide icon name
}

export const WIDGET_REGISTRY: WidgetDef[] = [
  {
    id: "my-tasks",
    label: "My Tasks",
    description: "View and manage your assigned work items.",
    defaultW: 4,
    defaultH: 4,
    minW: 3,
    minH: 3,
    icon: "CheckSquare",
  },
  {
    id: "calendar",
    label: "Calendar",
    description: "Upcoming events and deadlines.",
    defaultW: 4,
    defaultH: 4,
    minW: 3,
    minH: 3,
    icon: "CalendarDays",
  },
  {
    id: "content-changes",
    label: "Content Changes",
    description: "Recent file changes on the staging server.",
    defaultW: 4,
    defaultH: 5,
    minW: 3,
    minH: 3,
    icon: "FileEdit",
  },
  {
    id: "pr-review",
    label: "PR Review",
    description: "Open pull requests that need review.",
    defaultW: 6,
    defaultH: 5,
    minW: 4,
    minH: 3,
    icon: "GitPullRequest",
  },
  {
    id: "chat",
    label: "Chat",
    description: "AI assistant for site editing and questions.",
    defaultW: 6,
    defaultH: 6,
    minW: 4,
    minH: 4,
    icon: "MessageSquare",
  },
  {
    id: "quick-links",
    label: "Quick Links",
    description: "Shortcuts to external tools and sites.",
    defaultW: 3,
    defaultH: 2,
    minW: 2,
    minH: 2,
    icon: "ExternalLink",
  },
  {
    id: "welcome",
    label: "Welcome",
    description: "Dashboard overview with feature cards and stats.",
    defaultW: 12,
    defaultH: 4,
    minW: 6,
    minH: 3,
    icon: "LayoutDashboard",
  },
  {
    id: "analytics",
    label: "Analytics",
    description: "Live visitors, pageviews, and top pages from PostHog.",
    defaultW: 4,
    defaultH: 4,
    minW: 3,
    minH: 3,
    icon: "BarChart3",
  },
  {
    id: "newsletter",
    label: "Newsletter Queue",
    description: "Recent newsletters and content ideas backlog.",
    defaultW: 4,
    defaultH: 4,
    minW: 3,
    minH: 3,
    icon: "Newspaper",
  },
];

const WIDGET_IDS = new Set<string>(WIDGET_REGISTRY.map((widget) => widget.id));

export function isWidgetId(value: unknown): value is WidgetId {
  return typeof value === "string" && WIDGET_IDS.has(value);
}

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * Validate persisted JSON before it reaches the dashboard. Old installations
 * can contain widget IDs that no longer exist, and browser storage can be
 * edited independently of the TypeScript types.
 */
export function normalizeLayout(value: unknown): DashboardLayout | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as { version?: unknown; widgets?: unknown };
  if (candidate.version !== CURRENT_VERSION || !Array.isArray(candidate.widgets)) {
    return null;
  }

  const seen = new Set<WidgetId>();
  const widgets: WidgetPlacement[] = [];
  for (const raw of candidate.widgets) {
    if (!raw || typeof raw !== "object") continue;
    const placement = raw as Record<string, unknown>;
    if (!isWidgetId(placement.widgetId) || seen.has(placement.widgetId)) continue;
    if (
      !finiteNumber(placement.x) ||
      !finiteNumber(placement.y) ||
      !finiteNumber(placement.w) ||
      !finiteNumber(placement.h)
    ) {
      continue;
    }

    const def = getWidgetDef(placement.widgetId);
    if (!def) continue;
    const w = Math.min(Math.max(Math.round(placement.w), def.minW), def.maxW ?? GRID_COLS);
    const h = Math.max(Math.round(placement.h), def.minH);
    const x = Math.min(Math.max(Math.round(placement.x), 0), GRID_COLS - Math.min(w, GRID_COLS));
    const y = Math.max(Math.round(placement.y), 0);
    widgets.push({ widgetId: placement.widgetId, x, y, w: Math.min(w, GRID_COLS), h });
    seen.add(placement.widgetId);
  }

  return { version: CURRENT_VERSION, widgets };
}

// ---------------------------------------------------------------------------
// Layout persistence (localStorage cache + API sync)
// ---------------------------------------------------------------------------

const STORAGE_KEY = "hud:dashboard-layout";
const CURRENT_VERSION = 2;

/** Load layout from localStorage (fast, synchronous). */
export function loadLayout(): DashboardLayout | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed.version === 1) return migrateV1(parsed);
    return normalizeLayout(parsed);
  } catch {
    return null;
  }
}

/** Save layout to localStorage (fast) AND sync to server (async). */
export function saveLayout(layout: DashboardLayout): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(layout));
  // Fire-and-forget save to server
  syncLayoutToServer(layout);
}

export function clearLayout(): void {
  if (typeof window === "undefined") return;
  localStorage.removeItem(STORAGE_KEY);
}

/** Fetch user's saved layout from the server and merge into localStorage. */
export async function loadLayoutFromServer(): Promise<DashboardLayout | null> {
  try {
    const res = await fetch("/api/user-settings");
    if (!res.ok) return null;
    const data = await res.json();
    if (data.dashboardLayout && data.dashboardLayout !== "{}") {
      const parsed = JSON.parse(data.dashboardLayout) as unknown;
      const layout = normalizeLayout(parsed);
      if (layout) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(layout));
        if (JSON.stringify(layout) !== JSON.stringify(parsed)) {
          syncLayoutToServer(layout);
        }
        return layout;
      }
    }
  } catch {}
  return null;
}

function syncLayoutToServer(layout: DashboardLayout): void {
  fetch("/api/user-settings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ dashboardLayout: JSON.stringify(layout) }),
  }).catch(() => {});
}

/** Load theme from server settings. */
export async function loadThemeFromServer(): Promise<string | null> {
  try {
    const res = await fetch("/api/user-settings");
    if (!res.ok) return null;
    const data = await res.json();
    return data.theme || null;
  } catch {
    return null;
  }
}

/** Save theme to server. */
export function syncThemeToServer(theme: string): void {
  fetch("/api/user-settings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ theme }),
  }).catch(() => {});
}

// ---------------------------------------------------------------------------
// V1 → V2 migration
// ---------------------------------------------------------------------------

interface V1Placement {
  widgetId: string;
  size: "sm" | "md" | "lg" | "xl";
  order: number;
}

function sizeToSpan(size: V1Placement["size"]): number {
  return { sm: 3, md: 4, lg: 6, xl: 12 }[size];
}

function migrateV1(v1: { version: number; widgets?: V1Placement[] }): DashboardLayout {
  const placements: WidgetPlacement[] = [];
  const sorted = Array.isArray(v1.widgets)
    ? [...v1.widgets].sort((a, b) => a.order - b.order)
    : [];

  // Flow them left-to-right, top-to-bottom in a 12-col grid
  let curX = 0;
  let curY = 0;
  let rowMaxH = 0;

  for (const old of sorted) {
    if (!isWidgetId(old.widgetId) || !(old.size in { sm: 1, md: 1, lg: 1, xl: 1 })) continue;
    const def = getWidgetDef(old.widgetId);
    if (!def) continue;
    const w = sizeToSpan(old.size);
    const h = def.defaultH;

    if (curX + w > GRID_COLS) {
      curX = 0;
      curY += rowMaxH;
      rowMaxH = 0;
    }

    placements.push({ widgetId: old.widgetId, x: curX, y: curY, w, h });
    curX += w;
    rowMaxH = Math.max(rowMaxH, h);
  }

  return { version: CURRENT_VERSION, widgets: placements };
}

// ---------------------------------------------------------------------------
// Default layout
// ---------------------------------------------------------------------------

export const DEFAULT_LAYOUT: DashboardLayout = {
  version: CURRENT_VERSION,
  widgets: [
    { widgetId: "welcome", x: 0, y: 0, w: 12, h: 4 },
    { widgetId: "my-tasks", x: 0, y: 4, w: 4, h: 4 },
    { widgetId: "calendar", x: 4, y: 4, w: 4, h: 4 },
    { widgetId: "quick-links", x: 8, y: 4, w: 4, h: 2 },
    { widgetId: "content-changes", x: 0, y: 8, w: 4, h: 5 },
    { widgetId: "pr-review", x: 4, y: 8, w: 4, h: 5 },
    { widgetId: "chat", x: 8, y: 6, w: 4, h: 7 },
  ],
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function getWidgetDef(id: string): WidgetDef | undefined {
  return WIDGET_REGISTRY.find((w) => w.id === id);
}

/** Check if two placements overlap. */
export function overlaps(a: WidgetPlacement, b: WidgetPlacement): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

/** Check if a placement overlaps any other placement (excluding itself by widgetId). */
export function hasCollision(
  target: WidgetPlacement,
  all: WidgetPlacement[]
): boolean {
  return all.some(
    (p) => p.widgetId !== target.widgetId && overlaps(target, p)
  );
}

/** Find the first available position for a widget of size w x h. */
export function findFirstAvailablePosition(
  placements: WidgetPlacement[],
  w: number,
  h: number
): { x: number; y: number } {
  for (let row = 0; row < 200; row++) {
    for (let col = 0; col <= GRID_COLS - w; col++) {
      const candidate: WidgetPlacement = {
        widgetId: "" as WidgetId,
        x: col,
        y: row,
        w,
        h,
      };
      if (!placements.some((p) => overlaps(candidate, p))) {
        return { x: col, y: row };
      }
    }
  }
  // Fallback: place at row 0
  return { x: 0, y: 0 };
}

/** Compact the layout by moving widgets up as far as possible without overlap. */
export function compactLayout(placements: WidgetPlacement[]): WidgetPlacement[] {
  // Sort by y then x so we process top widgets first
  const sorted = [...placements].sort((a, b) => a.y - b.y || a.x - b.x);
  const result: WidgetPlacement[] = [];

  for (const p of sorted) {
    let bestY = 0;
    // Try to move this widget up as far as possible
    for (let tryY = p.y; tryY >= 0; tryY--) {
      const candidate = { ...p, y: tryY };
      if (!result.some((r) => overlaps(candidate, r))) {
        bestY = tryY;
      } else {
        break;
      }
    }
    result.push({ ...p, y: bestY });
  }

  return result;
}

/** Get the maximum row extent of the layout. */
export function getLayoutHeight(placements: WidgetPlacement[]): number {
  if (placements.length === 0) return 0;
  return Math.max(...placements.map((p) => p.y + p.h));
}
