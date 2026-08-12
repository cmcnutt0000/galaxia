"use client";

/**
 * Content Calendar — one year of a project's dated work, one row per stream.
 *
 * Rows are the project's user-defined streams (e.g. Instagram / Newsletter /
 * Blog), the year is a plain calendar year, and terms are four even quarters.
 * Geometry lives in `lib/content-calendar.ts`;
 * this component is the layout + editing surface over it.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, ChevronLeft, ChevronRight, Settings2, Trash2, CalendarRange } from "lucide-react";
import { toast } from "sonner";
import * as store from "@/lib/pm-client";
import {
  yearBounds,
  yearLabel,
  yearForDate,
  quarterBands,
  monthBands,
  pctFor,
  parseDay,
  today,
  streamStyle,
  textureImage,
  textureSize,
} from "@/lib/content-calendar";
import { STREAM_TEXTURES, type CalendarEvent, type CalendarStream, type StreamTexture } from "@/types/pm";
import CalendarEventModal, { type CalendarEventFormData } from "./CalendarEventModal";

const RAIL_W = 150; // px, the stream-name rail
const LANE_H = 26; // px per sub-lane
const MIN_MARKER_PCT = 7; // packing footprint of a single-date marker

const STREAM_PALETTE = ["#0ea5e9", "#22c55e", "#a855f7", "#f59e0b", "#ef4444", "#14b8a6", "#ec4899", "#6366f1"];

interface Placed {
  event: CalendarEvent;
  left: number;
  width: number; // 0 for a single date
  lane: number;
}

/** Greedy first-fit lane packing so overlapping markers stack instead of collide. */
function packLanes(items: { left: number; width: number; event: CalendarEvent }[]): Placed[] {
  const laneRight: number[] = [];
  const sorted = [...items].sort((a, b) => a.left - b.left);
  const out: Placed[] = [];
  for (const it of sorted) {
    const footprint = Math.max(it.width, MIN_MARKER_PCT);
    let lane = laneRight.findIndex((r) => it.left >= r - 0.01);
    if (lane === -1) {
      lane = laneRight.length;
      laneRight.push(0);
    }
    laneRight[lane] = it.left + footprint;
    out.push({ event: it.event, left: it.left, width: it.width, lane });
  }
  return out;
}

export default function ContentCalendarView({
  projectId,
  projectName,
}: {
  projectId: string;
  projectName: string;
}) {
  const [streams, setStreams] = useState<CalendarStream[]>([]);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [year, setYear] = useState(() => yearForDate(today(), 0));
  const [loading, setLoading] = useState(true);
  const [managing, setManaging] = useState(false);

  // Event modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editEvent, setEditEvent] = useState<CalendarEvent | null>(null);
  const [modalDefaults, setModalDefaults] = useState<{ streamId?: string; date?: string }>({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [s, e] = await Promise.all([
        store.listStreams(projectId),
        store.listCalendarEvents(projectId),
      ]);
      setStreams(s);
      setEvents(e);
    } catch {
      toast.error("Failed to load the calendar");
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    load();
  }, [load]);

  const bounds = useMemo(() => yearBounds(year, 0), [year]);
  const quarters = useMemo(() => quarterBands(bounds), [bounds]);
  const months = useMemo(() => monthBands(bounds), [bounds]);
  const currentYear = yearForDate(today(), 0);
  const todayPct = useMemo(() => {
    const t = today();
    return t >= bounds.start && t <= bounds.end ? pctFor(t, bounds) : null;
  }, [bounds]);

  // Events with no stream fall into a trailing "Unassigned" row so nothing is lost.
  const hasUnassigned = events.some((e) => !e.streamId || !streams.find((s) => s.id === e.streamId));
  const rows = useMemo(() => {
    const r: { id: string; name: string; style: ReturnType<typeof streamStyle> }[] = streams.map((s) => ({
      id: s.id,
      name: s.name,
      style: streamStyle(s),
    }));
    if (hasUnassigned) r.push({ id: "", name: "Unassigned", style: streamStyle(null) });
    return r;
  }, [streams, hasUnassigned]);

  const placedByRow = useMemo(() => {
    const map = new Map<string, Placed[]>();
    for (const row of rows) {
      const rowEvents = events.filter((e) => {
        const sid = streams.find((s) => s.id === e.streamId) ? e.streamId : "";
        return sid === row.id;
      });
      const items = rowEvents
        .map((event) => {
          const start = parseDay(event.date);
          if (!start) return null;
          const left = pctFor(start, bounds);
          const end = event.endDate ? parseDay(event.endDate) : null;
          const width = end ? Math.max(0, pctFor(end, bounds) - left) : 0;
          // Drop events fully outside this year.
          if ((end ?? start) < bounds.start || start > bounds.end) return null;
          return { left, width, event };
        })
        .filter((x): x is { left: number; width: number; event: CalendarEvent } => x !== null);
      map.set(row.id, packLanes(items));
    }
    return map;
  }, [rows, events, streams, bounds]);

  // ---- Mutations ----------------------------------------------------------

  const saveEvent = useCallback(
    async (data: CalendarEventFormData) => {
      try {
        if (data.id) {
          await store.updateCalendarEvent(data.id, {
            streamId: data.streamId,
            title: data.title,
            kind: data.kind,
            date: data.date,
            endDate: data.endDate,
            startTime: data.startTime,
            endTime: data.endTime,
            location: data.location,
            notes: data.notes,
          });
        } else {
          const { id: _omit, ...rest } = data;
          void _omit;
          await store.createCalendarEvent({ ...rest, createdBy: "" });
        }
        setModalOpen(false);
        setEditEvent(null);
        await load();
      } catch {
        toast.error("Couldn't save the date");
      }
    },
    [load]
  );

  const deleteEvent = useCallback(
    async (id: string) => {
      try {
        await store.deleteCalendarEvent(id);
        setModalOpen(false);
        setEditEvent(null);
        await load();
      } catch {
        toast.error("Couldn't delete the date");
      }
    },
    [load]
  );

  const addStream = useCallback(
    async (name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      const color = STREAM_PALETTE[streams.length % STREAM_PALETTE.length];
      const texture = STREAM_TEXTURES[streams.length % STREAM_TEXTURES.length];
      try {
        await store.createStream({ projectId, name: trimmed, color, texture });
        await load();
      } catch {
        toast.error("Couldn't add the stream");
      }
    },
    [projectId, streams.length, load]
  );

  const patchStream = useCallback(
    async (id: string, patch: Partial<Pick<CalendarStream, "name" | "color" | "texture">>) => {
      // Optimistic; reload on failure.
      setStreams((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
      try {
        await store.updateStream(id, patch);
      } catch {
        toast.error("Couldn't update the stream");
        load();
      }
    },
    [load]
  );

  const removeStream = useCallback(
    async (id: string, name: string) => {
      if (!confirm(`Delete the "${name}" stream? Its dates stay on the calendar as Unassigned.`)) return;
      try {
        await store.deleteStream(id);
        await load();
      } catch {
        toast.error("Couldn't delete the stream");
      }
    },
    [load]
  );

  const openNew = (streamId?: string) => {
    setEditEvent(null);
    setModalDefaults({ streamId, date: undefined });
    setModalOpen(true);
  };

  // ---- Render -------------------------------------------------------------

  return (
    <div className="flex h-full flex-col">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-surface px-3 py-2">
        <div className="flex items-center gap-1">
          <button onClick={() => setYear((y) => y - 1)} className="rounded-lg p-1.5 text-muted hover:bg-surface-alt hover:text-foreground" title="Previous year">
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="min-w-16 text-center text-sm font-semibold text-foreground">{yearLabel(year, 0)}</span>
          <button onClick={() => setYear((y) => y + 1)} className="rounded-lg p-1.5 text-muted hover:bg-surface-alt hover:text-foreground" title="Next year">
            <ChevronRight className="h-4 w-4" />
          </button>
          {year !== currentYear && (
            <button onClick={() => setYear(currentYear)} className="ml-1 rounded px-1.5 py-0.5 text-xs text-hblue-600 hover:bg-hblue-50">
              This year
            </button>
          )}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <button onClick={() => setManaging((m) => !m)} className={`flex items-center gap-1.5 rounded-lg border border-border-light px-2.5 py-1.5 text-xs font-medium transition-colors ${managing ? "bg-hblue-50 text-hblue-600" : "text-muted hover:bg-surface-alt hover:text-foreground"}`}>
            <Settings2 className="h-3.5 w-3.5" /> Streams
          </button>
          <button onClick={() => openNew(streams[0]?.id)} className="hud-btn hud-btn--primary flex items-center gap-1.5 px-3 py-1.5 text-sm">
            <Plus className="h-4 w-4" /> Add date
          </button>
        </div>
      </div>

      {/* Streams manager */}
      {managing && (
        <div className="border-b border-border bg-surface-alt/40 px-3 py-3">
          <div className="mb-2 text-xs font-semibold text-muted">Streams for {projectName}</div>
          <div className="space-y-2">
            {streams.map((s) => (
              <div key={s.id} className="flex flex-wrap items-center gap-2">
                <input
                  defaultValue={s.name}
                  onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== s.name) patchStream(s.id, { name: v }); }}
                  className="w-40 rounded-md border border-border bg-surface px-2 py-1 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-hblue-300"
                />
                <div className="flex items-center gap-1">
                  {STREAM_PALETTE.map((c) => (
                    <button key={c} onClick={() => patchStream(s.id, { color: c })} style={{ backgroundColor: c }} title="Colour" className={`h-4 w-4 rounded-full ${s.color === c ? "ring-2 ring-offset-1 ring-foreground/40" : ""}`} />
                  ))}
                </div>
                <select value={s.texture} onChange={(e) => patchStream(s.id, { texture: e.target.value as StreamTexture })} className="rounded-md border border-border bg-surface px-2 py-1 text-xs text-foreground focus:outline-none">
                  {STREAM_TEXTURES.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
                <button onClick={() => removeStream(s.id, s.name)} className="rounded p-1 text-muted hover:bg-danger-light hover:text-danger" title="Delete stream">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
            <NewStreamInput onAdd={addStream} />
          </div>
        </div>
      )}

      {/* Board */}
      <div className="min-h-0 flex-1 overflow-auto">
        {loading ? (
          <div className="p-8 text-center text-sm text-muted">Loading…</div>
        ) : streams.length === 0 && !hasUnassigned ? (
          <div className="flex h-full flex-col items-center justify-center p-8 text-center">
            <CalendarRange className="mb-3 h-10 w-10 text-muted/30" />
            <p className="text-sm font-medium text-foreground">No streams yet</p>
            <p className="mt-1 max-w-xs text-xs text-muted">
              Streams are the rows of this calendar — e.g. Instagram, Newsletter, Blog. Add a few, then start placing dates.
            </p>
            <button onClick={() => setManaging(true)} className="hud-btn hud-btn--primary mt-4 px-3 py-2 text-sm">
              Add streams
            </button>
          </div>
        ) : (
          <div className="min-w-[720px]">
            {/* Timeline header */}
            <div className="sticky top-0 z-10 bg-surface" style={{ paddingLeft: RAIL_W }}>
              <div className="relative h-6 border-b border-border">
                {quarters.map((q) => (
                  <div key={q.id} className="absolute top-0 flex h-full items-center border-l border-border-light pl-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted/70" style={{ left: `${q.left}%`, width: `${q.width}%` }}>
                    {q.label}
                  </div>
                ))}
              </div>
              <div className="relative h-5 border-b border-border">
                {months.map((m) => (
                  <div key={m.id} className="absolute top-0 h-full border-l border-border-light/60 pl-1 text-[9px] text-muted/60" style={{ left: `${m.left}%`, width: `${m.width}%` }}>
                    {m.label}
                  </div>
                ))}
              </div>
            </div>

            {/* Rows */}
            <div className="relative">
              {todayPct !== null && (
                <div className="pointer-events-none absolute bottom-0 top-0 z-20 w-px bg-hblue-400" style={{ left: `calc(${RAIL_W}px + ${todayPct}% - ${(RAIL_W * todayPct) / 100}px)` }} title="Today" />
              )}
              {rows.map((row) => {
                const placed = placedByRow.get(row.id) ?? [];
                const lanes = Math.max(1, ...placed.map((p) => p.lane + 1));
                const rowH = lanes * LANE_H + 12;
                return (
                  <div key={row.id || "unassigned"} className="flex border-b border-border-light">
                    {/* Rail */}
                    <div className="flex shrink-0 items-center gap-2 border-r border-border px-3" style={{ width: RAIL_W }}>
                      <span
                        className="h-3.5 w-3.5 shrink-0 rounded-sm border border-black/10"
                        style={{
                          backgroundColor: row.style.color,
                          backgroundImage: textureImage(row.style.texture, "rgba(0,0,0,0.45)"),
                          backgroundSize: textureSize(row.style.texture),
                        }}
                      />
                      <span className="truncate text-xs font-medium text-foreground">{row.name}</span>
                    </div>
                    {/* Track */}
                    <div className="relative flex-1" style={{ height: rowH }}>
                      {placed.map((p) => {
                        const start = parseDay(p.event.date)!;
                        const label = `${start.getMonth() + 1}/${start.getDate()} ${p.event.title}`;
                        const top = p.lane * LANE_H + 6;
                        if (p.width > 0.5) {
                          return (
                            <button
                              key={p.event.id}
                              onClick={() => { setEditEvent(p.event); setModalOpen(true); }}
                              className="absolute flex items-center overflow-hidden rounded px-1.5 text-[11px] font-medium text-white"
                              style={{ left: `${p.left}%`, width: `${Math.max(p.width, 2)}%`, top, height: LANE_H - 8, backgroundColor: row.style.color }}
                              title={`${p.event.title} (${p.event.date} → ${p.event.endDate})`}
                            >
                              <span className="truncate">{p.event.title}</span>
                            </button>
                          );
                        }
                        return (
                          <button
                            key={p.event.id}
                            onClick={() => { setEditEvent(p.event); setModalOpen(true); }}
                            className="absolute flex max-w-[150px] items-center gap-1 whitespace-nowrap rounded-full border px-1.5 text-[11px] font-medium text-foreground"
                            style={{ left: `${p.left}%`, top, height: LANE_H - 8, borderColor: row.style.color, backgroundColor: "var(--surface, #fff)" }}
                            title={p.event.title}
                          >
                            <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: row.style.color }} />
                            <span className="truncate">{label}</span>
                          </button>
                        );
                      })}
                      {/* Click empty track to add a date on this stream */}
                      {placed.length === 0 && row.id && (
                        <button onClick={() => openNew(row.id)} className="absolute inset-0 flex items-center pl-2 text-[11px] text-muted/40 hover:text-muted">
                          + add a date
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {modalOpen && (
        <CalendarEventModal
          event={editEvent}
          projectId={projectId}
          streams={streams}
          defaultStreamId={editEvent ? undefined : modalDefaults.streamId}
          defaultDate={editEvent ? undefined : modalDefaults.date}
          onSave={saveEvent}
          onDelete={deleteEvent}
          onClose={() => { setModalOpen(false); setEditEvent(null); }}
        />
      )}
    </div>
  );
}

function NewStreamInput({ onAdd }: { onAdd: (name: string) => void }) {
  const [value, setValue] = useState("");
  return (
    <input
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && value.trim()) {
          onAdd(value);
          setValue("");
        }
      }}
      placeholder="New stream, Enter to add"
      className="w-56 rounded-md border border-dashed border-border bg-surface px-2 py-1 text-sm text-foreground placeholder:text-muted focus:outline-none focus:ring-1 focus:ring-hblue-300"
    />
  );
}
