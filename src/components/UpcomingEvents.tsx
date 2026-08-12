"use client";

import { useState, useEffect } from "react";
import { Calendar, Clock, MapPin, RefreshCw, ExternalLink } from "lucide-react";
import type { CalendarEvent } from "@/lib/tools/calendar";

function getEventDate(event: CalendarEvent): string { const start = event.start.dateTime || event.start.date; if (!start) return ""; return new Date(start).toDateString(); }
function getDayLabel(dateString: string): string { const date = new Date(dateString); const now = new Date(); const tomorrow = new Date(now); tomorrow.setDate(tomorrow.getDate() + 1); if (date.toDateString() === now.toDateString()) return "Today"; if (date.toDateString() === tomorrow.toDateString()) return "Tomorrow"; return date.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" }); }
function formatTime(event: CalendarEvent): string { const start = event.start.dateTime; if (!start) return "All day"; return new Date(start).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }); }
function getDuration(event: CalendarEvent): string | null { const start = event.start.dateTime; const end = event.end.dateTime; if (!start || !end) return null; const ms = new Date(end).getTime() - new Date(start).getTime(); const mins = Math.round(ms / 60000); if (mins < 60) return `${mins}m`; const hrs = Math.floor(mins / 60); const rem = mins % 60; return rem > 0 ? `${hrs}h ${rem}m` : `${hrs}h`; }
function isHappeningNow(event: CalendarEvent): boolean { const start = event.start.dateTime; const end = event.end.dateTime; if (!start || !end) return false; const now = Date.now(); return now >= new Date(start).getTime() && now <= new Date(end).getTime(); }
function groupByDay(events: CalendarEvent[]): Array<{ date: string; label: string; events: CalendarEvent[] }> { const groups = new Map<string, { date: string; label: string; events: CalendarEvent[] }>(); for (const event of events) { const dateStr = getEventDate(event); if (!groups.has(dateStr)) groups.set(dateStr, { date: dateStr, label: getDayLabel(dateStr), events: [] }); groups.get(dateStr)!.events.push(event); } return Array.from(groups.values()); }

export default function UpcomingEvents() {
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchEvents = async () => { setLoading(true); setError(null); try { const res = await fetch("/api/calendar?days=14"); if (res.ok) { const data = await res.json(); if (Array.isArray(data)) setEvents(data); else if (data.error) setError(data.error); } else { const data = await res.json().catch(() => null); setError(data?.error || "Failed to load calendar"); } } catch { setError("Failed to connect"); } finally { setLoading(false); } };

  useEffect(() => { fetchEvents(); const interval = setInterval(fetchEvents, 300_000); return () => clearInterval(interval); }, []);

  const days = groupByDay(events);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between px-4 py-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Calendar className="h-4 w-4 text-hblue-500" />
          Upcoming
        </div>
        <button onClick={fetchEvents} disabled={loading} className="rounded-lg p-1 text-muted transition-colors hover:bg-surface-hover hover:text-foreground">
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto">
        {loading && events.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-muted">Loading calendar...</p>
        ) : error ? (
          <div className="px-4 py-6 text-center"><p className="text-sm text-muted">{error}</p><p className="mt-1 text-xs text-muted-light">You may need to sign out and sign back in to grant calendar access.</p></div>
        ) : events.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-muted">No upcoming events in the next 2 weeks</p>
        ) : (
          <div>
            {days.map((day) => (
              <div key={day.date}>
                <div className="sticky top-0 bg-hblue-50 px-4 py-1.5 text-[11px] font-semibold text-hblue-600">{day.label}</div>
                <ul>
                  {day.events.map((event) => {
                    const happening = isHappeningNow(event);
                    const duration = getDuration(event);
                    return (
                      <li key={event.id} className={`border-b border-border-light px-4 py-2.5 ${happening ? "bg-success-light" : ""}`}>
                        <div className="flex items-start gap-2">
                          <div className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${happening ? "animate-pulse bg-success" : "bg-hblue-400"}`} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-1">
                              <p className="text-sm font-medium text-foreground">{event.summary}</p>
                              {event.htmlLink && (<a href={event.htmlLink} target="_blank" rel="noopener noreferrer" className="shrink-0 text-muted-light hover:text-muted"><ExternalLink className="h-3.5 w-3.5" /></a>)}
                            </div>
                            <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted">
                              <Clock className="h-3 w-3" /><span>{formatTime(event)}</span>{duration && <span className="text-muted-light">({duration})</span>}
                            </div>
                            {event.location && (<p className="mt-0.5 flex items-center gap-0.5 text-xs text-muted"><MapPin className="h-3 w-3 shrink-0" /><span className="truncate">{event.location}</span></p>)}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
