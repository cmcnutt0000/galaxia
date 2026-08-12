/**
 * Content Calendar geometry + stream identity.
 *
 * Client-safe: pure functions and style helpers, no database or React imports.
 * The year can start in any month (calendar year by default), terms are four
 * even quarters, and row identity comes from user-defined streams.
 *
 * Everything positional is a percentage across a `DateWindow`, so zooming into
 * a quarter is just handing the same code a narrower window.
 */

import type { StreamTexture, CalendarStream } from "@/types/pm";

// ---------------------------------------------------------------------------
// Dates (day-granular, local — YYYY-MM-DD parsed as local midnight)
// ---------------------------------------------------------------------------

const MS_PER_DAY = 86_400_000;

export function parseDay(value: string | null | undefined): Date | null {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

export function today(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

function daysBetween(a: Date, b: Date): number {
  return Math.round((b.getTime() - a.getTime()) / MS_PER_DAY);
}

// ---------------------------------------------------------------------------
// Year + window
// ---------------------------------------------------------------------------

export interface YearBounds {
  /** Calendar year the window starts in. */
  startYear: number;
  /** Month index (0-11) the year opens on. 0 = plain calendar year. */
  startMonth: number;
  start: Date;
  end: Date;
  /** Inclusive day count — the denominator for every position. */
  totalDays: number;
}

/** The year a date falls in, as its starting calendar year, given a start month. */
export function yearForDate(date: Date, startMonth = 0): number {
  return date.getMonth() >= startMonth ? date.getFullYear() : date.getFullYear() - 1;
}

/** Bounds of one year that opens on `startMonth` of `startYear`. */
export function yearBounds(startYear: number, startMonth = 0): YearBounds {
  const start = new Date(startYear, startMonth, 1);
  // Day 0 of the same month next year = the last day of the year-long span.
  const end = new Date(startYear + 1, startMonth, 0);
  return { startYear, startMonth, start, end, totalDays: daysBetween(start, end) + 1 };
}

/**
 * "2026" for a calendar year; "2026–27" (en dash) when it straddles two years
 * because it doesn't start in January.
 */
export function yearLabel(startYear: number, startMonth = 0): string {
  if (startMonth === 0) return String(startYear);
  return `${startYear}–${String((startYear + 1) % 100).padStart(2, "0")}`;
}

export interface DateWindow {
  start: Date;
  end: Date;
  totalDays: number;
}

export function dateWindow(start: Date, end: Date): DateWindow {
  return { start, end, totalDays: daysBetween(start, end) + 1 };
}

/** Horizontal % of a date across the window, clamped to [0, 100]. */
export function pctFor(date: Date, view: DateWindow): number {
  const raw = (daysBetween(view.start, date) / view.totalDays) * 100;
  return Math.min(100, Math.max(0, raw));
}

// ---------------------------------------------------------------------------
// Quarters + months
// ---------------------------------------------------------------------------

export interface Band {
  id: string;
  label: string;
  left: number;
  width: number;
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Calendar span of quarter `index` (0-3), three months each from the start month. */
export function quarterWindow(bounds: YearBounds, index: number): DateWindow {
  const absMonth = bounds.startMonth + index * 3;
  const year = bounds.startYear + Math.floor(absMonth / 12);
  const month = ((absMonth % 12) + 12) % 12;
  const start = new Date(year, month, 1);
  const end = new Date(year, month + 3, 0); // day 0 = last of prior month
  return dateWindow(start, end);
}

/** Label for quarter `index`, its three-month span e.g. "Jan–Mar". */
export function quarterLabel(bounds: YearBounds, index: number): string {
  const absMonth = bounds.startMonth + index * 3;
  const first = ((absMonth % 12) + 12) % 12;
  const last = ((absMonth + 2) % 12 + 12) % 12;
  return `${MONTH_NAMES[first]}–${MONTH_NAMES[last]}`;
}

/** The four quarter bands positioned across `view`; off-window quarters drop out. */
export function quarterBands(bounds: YearBounds, view: DateWindow = bounds): Band[] {
  const bands: Band[] = [];
  for (let i = 0; i < 4; i++) {
    const q = quarterWindow(bounds, i);
    if (q.end < view.start || q.start > view.end) continue;
    const left = pctFor(q.start, view);
    const after = new Date(q.end.getFullYear(), q.end.getMonth(), q.end.getDate() + 1);
    const width = pctFor(after, view) - left;
    if (width <= 0.01) continue;
    bands.push({ id: `q${i}`, label: quarterLabel(bounds, i), left, width });
  }
  return bands;
}

/** A band per calendar month the window touches, edge-clipped. */
export function monthBands(view: DateWindow): Band[] {
  const bands: Band[] = [];
  const cursor = new Date(view.start.getFullYear(), view.start.getMonth(), 1);
  for (let i = 0; cursor <= view.end && i < 24; i++) {
    const next = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
    const left = pctFor(cursor, view);
    bands.push({ id: `m${i}`, label: MONTH_NAMES[cursor.getMonth()], left, width: pctFor(next, view) - left });
    cursor.setMonth(cursor.getMonth() + 1);
  }
  return bands;
}

// ---------------------------------------------------------------------------
// Stream identity (colour + texture)
// ---------------------------------------------------------------------------

export interface StreamStyle {
  color: string;
  texture: StreamTexture;
}

const FALLBACK_STYLE: StreamStyle = { color: "#64748b", texture: "solid" };

/** A stream's colour + texture, with a neutral fallback for an unknown/absent one. */
export function streamStyle(stream: Pick<CalendarStream, "color" | "texture"> | null | undefined): StreamStyle {
  if (!stream) return FALLBACK_STYLE;
  return { color: stream.color || FALLBACK_STYLE.color, texture: stream.texture || "solid" };
}

/** A `background-image` drawing a texture in `ink`; "" for solid. */
export function textureImage(texture: StreamTexture, ink: string): string {
  switch (texture) {
    case "diagonal":
      return `repeating-linear-gradient(45deg, ${ink} 0 2px, transparent 2px 6px)`;
    case "vertical":
      return `repeating-linear-gradient(90deg, ${ink} 0 2px, transparent 2px 6px)`;
    case "crosshatch":
      return `repeating-linear-gradient(45deg, ${ink} 0 1.5px, transparent 1.5px 6px), repeating-linear-gradient(-45deg, ${ink} 0 1.5px, transparent 1.5px 6px)`;
    case "dots":
      return `radial-gradient(${ink} 1.2px, transparent 1.3px)`;
    case "grid":
      return `repeating-linear-gradient(0deg, ${ink} 0 1px, transparent 1px 7px), repeating-linear-gradient(90deg, ${ink} 0 1px, transparent 1px 7px)`;
    case "solid":
    default:
      return "";
  }
}

/** Background size the dot texture needs; others tile on their own. */
export function textureSize(texture: StreamTexture): string | undefined {
  return texture === "dots" ? "7px 7px" : undefined;
}
