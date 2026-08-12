"use client";

/**
 * Create or edit a Content Calendar event (the dated stream on a project's
 * calendar). Thinner than a task: no assignee, no done state.
 */

import { useState } from "react";
import { X, Trash2 } from "lucide-react";
import {
  CALENDAR_EVENT_KINDS,
  CALENDAR_EVENT_KIND_LABELS,
  type CalendarEvent,
  type CalendarStream,
} from "@/types/pm";

export type CalendarEventFormData = Omit<
  CalendarEvent,
  "id" | "createdAt" | "updatedAt" | "createdBy"
> & { id?: string };

export default function CalendarEventModal({
  event,
  projectId,
  streams,
  defaultStreamId,
  defaultDate,
  onSave,
  onDelete,
  onClose,
}: {
  event: CalendarEvent | null;
  projectId: string;
  streams: CalendarStream[];
  defaultStreamId?: string;
  defaultDate?: string;
  onSave: (data: CalendarEventFormData) => void;
  onDelete?: (id: string) => void;
  onClose: () => void;
}) {
  const [streamId, setStreamId] = useState(event?.streamId ?? defaultStreamId ?? "");
  const [title, setTitle] = useState(event?.title ?? "");
  const [kind, setKind] = useState<CalendarEvent["kind"]>(event?.kind ?? "post");
  const [date, setDate] = useState(event?.date ?? defaultDate ?? "");
  const [endDate, setEndDate] = useState(event?.endDate ?? "");
  const [startTime, setStartTime] = useState(event?.startTime ?? "");
  const [endTime, setEndTime] = useState(event?.endTime ?? "");
  const [location, setLocation] = useState(event?.location ?? "");
  const [notes, setNotes] = useState(event?.notes ?? "");

  const canSave = title.trim() !== "" && date !== "";

  const submit = () => {
    if (!canSave) return;
    // A window that ends on or before it starts is a single date.
    const end = endDate && endDate > date ? endDate : null;
    onSave({
      id: event?.id,
      projectId,
      streamId,
      title: title.trim(),
      kind,
      date,
      endDate: end,
      startTime,
      endTime,
      location: location.trim(),
      notes: notes.trim(),
    });
  };

  const field =
    "w-full rounded-lg border border-border bg-surface-alt px-3 py-2 text-sm text-foreground placeholder:text-muted focus:outline-none focus:ring-1 focus:ring-hblue-300";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/40 p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="hud-card w-full max-w-lg p-5" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-bold text-foreground">
            {event ? "Edit date" : "New date"}
          </h2>
          <button onClick={onClose} className="rounded-lg p-1 text-muted hover:bg-surface-alt hover:text-foreground">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-muted">Stream</span>
              <select value={streamId} onChange={(e) => setStreamId(e.target.value)} className={field}>
                <option value="">— none —</option>
                {streams.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-muted">Kind</span>
              <select value={kind} onChange={(e) => setKind(e.target.value as CalendarEvent["kind"])} className={field}>
                {CALENDAR_EVENT_KINDS.map((k) => (
                  <option key={k} value={k}>{CALENDAR_EVENT_KIND_LABELS[k]}</option>
                ))}
              </select>
            </label>
          </div>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-muted">Title</span>
            <input value={title} autoFocus onChange={(e) => setTitle(e.target.value)} placeholder="What happens" className={field} />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-muted">Date</span>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={field} />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-muted">End date (window)</span>
              <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className={field} />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-muted">Start time</span>
              <input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} className={field} />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-muted">End time</span>
              <input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} className={field} />
            </label>
          </div>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-muted">Location</span>
            <input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Optional" className={field} />
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-muted">Notes</span>
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className={field} />
          </label>
        </div>

        <div className="mt-5 flex items-center justify-between">
          {event && onDelete ? (
            <button
              onClick={() => onDelete(event.id)}
              className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm text-danger hover:bg-danger-light"
            >
              <Trash2 className="h-4 w-4" /> Delete
            </button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <button onClick={onClose} className="hud-btn hud-btn--secondary px-3 py-2 text-sm">Cancel</button>
            <button onClick={submit} disabled={!canSave} className="hud-btn hud-btn--primary px-4 py-2 text-sm">
              {event ? "Save" : "Add"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
