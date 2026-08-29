"use client";

import { useState, useMemo, useCallback, type ReactNode } from "react";
import {
  ZoomIn,
  ZoomOut,
  Plus,
  Filter,
} from "lucide-react";
import type { PMTask, PMProject, TaskStateGroup } from "@/types/pm";
import type { Range, GanttFeature, GanttStatus } from "@/components/kibo-ui/gantt";
import {
  GanttProvider,
  GanttHeader,
  GanttFeatureList,
  GanttFeatureItem,
  GanttFeatureListGroup,
  GanttTimeline,
  GanttToday,
} from "@/components/kibo-ui/gantt";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function toDateStr(date: Date): string {
  return date.toISOString().split("T")[0];
}

function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

/** Ensure a task has valid start/end dates, defaulting as needed */
function resolveTaskDates(task: PMTask): { startAt: Date; endAt: Date } {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const startAt = task.startDate ? new Date(task.startDate) : today;
  const endAt = task.targetDate ? new Date(task.targetDate) : addDays(startAt, 7);

  return { startAt, endAt };
}

const STATE_COLORS: Record<TaskStateGroup, string> = {
  backlog: "#a3a3a3", // gray
  unstarted: "#c2410c", // dark orange - To Do
  started: "#eab308", // yellow - In Progress
  completed: "#22c55e", // green - Done
  cancelled: "#71717a", // muted gray (moved off red so Todo owns red)
};

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

interface GanttChartProps {
  tasks: PMTask[];
  projects: PMProject[];
  onTaskClick?: (task: PMTask) => void;
  onTaskReschedule?: (taskId: string, startDate: string, targetDate: string) => void;
  onCreateTask?: () => void;
  /** Optional controls (e.g. the Table/Timeline view toggle) rendered left of the +Task button */
  viewToggle?: ReactNode;
}

export default function GanttChart({
  tasks,
  projects,
  onTaskClick,
  onTaskReschedule,
  onCreateTask,
  viewToggle,
}: GanttChartProps) {
  const [range, setRange] = useState<Range>("monthly");
  const [zoom, setZoom] = useState(100);
  const [filterProject, setFilterProject] = useState<string | null>(null);

  // Build project lookup
  const projectMap = useMemo(() => {
    const m = new Map<string, PMProject>();
    for (const p of projects) m.set(p.id, p);
    return m;
  }, [projects]);

  // Build task lookup for onSelectItem → onTaskClick
  const taskMap = useMemo(() => {
    const m = new Map<string, PMTask>();
    for (const t of tasks) m.set(t.id, t);
    return m;
  }, [tasks]);

  // GanttStatus objects keyed by project ID (used as the feature status)
  const statusByProject = useMemo(() => {
    const m = new Map<string, GanttStatus>();
    for (const p of projects) {
      m.set(p.id, { id: p.id, name: p.name, color: p.color });
    }
    return m;
  }, [projects]);

  // Fallback status for tasks whose project wasn't found
  const fallbackStatus: GanttStatus = useMemo(
    () => ({ id: "unknown", name: "Unknown", color: "#888" }),
    []
  );

  // Filter tasks + convert to GanttFeature grouped by project
  const filteredTasks = useMemo(
    () =>
      tasks.filter(
        (t) =>
          (t.startDate || t.targetDate) &&
          (!filterProject || t.projectId === filterProject)
      ),
    [tasks, filterProject]
  );

  // Group tasks by project
  const groupedTasks = useMemo(() => {
    const groups = new Map<string, PMTask[]>();
    for (const t of filteredTasks) {
      const existing = groups.get(t.projectId) || [];
      existing.push(t);
      groups.set(t.projectId, existing);
    }
    return groups;
  }, [filteredTasks]);

  // Convert a single task to a GanttFeature
  const taskToFeature = useCallback(
    (task: PMTask): GanttFeature => {
      const { startAt, endAt } = resolveTaskDates(task);
      const status = statusByProject.get(task.projectId) ?? fallbackStatus;
      return {
        id: task.id,
        name: task.name,
        startAt,
        endAt,
        status,
      };
    },
    [statusByProject, fallbackStatus]
  );

  // Handle item selection → open the task modal
  const handleSelectItem = useCallback(
    (id: string) => {
      const task = taskMap.get(id);
      if (task) onTaskClick?.(task);
    },
    [taskMap, onTaskClick]
  );

  // Handle drag-to-reschedule via Kibo's onMove callback
  const handleMove = useCallback(
    (id: string, startDate: Date, endDate: Date | null) => {
      if (!onTaskReschedule) return;
      const newStart = toDateStr(startDate);
      const newEnd = endDate ? toDateStr(endDate) : toDateStr(addDays(startDate, 7));
      onTaskReschedule(id, newStart, newEnd);
    },
    [onTaskReschedule]
  );

  // Handle add item via the Kibo timeline click-to-create
  const handleAddItem = useCallback(
    (_date: Date) => {
      onCreateTask?.();
    },
    [onCreateTask]
  );

  // Range cycling helpers
  const zoomIn = () => {
    if (range === "quarterly") setRange("monthly");
    else if (range === "monthly") setRange("daily");
    else setZoom((z) => Math.min(z + 25, 200));
  };

  const zoomOut = () => {
    if (range === "daily") setRange("monthly");
    else if (range === "monthly") setRange("quarterly");
    else setZoom((z) => Math.max(z - 25, 50));
  };

  // Build ordered project entries for the sidebar groups
  const orderedProjectIds = useMemo(() => {
    const ids: string[] = [];
    for (const [pid] of groupedTasks) {
      ids.push(pid);
    }
    // Sort by project name
    ids.sort((a, b) => {
      const pa = projectMap.get(a);
      const pb = projectMap.get(b);
      return (pa?.name ?? "").localeCompare(pb?.name ?? "");
    });
    return ids;
  }, [groupedTasks, projectMap]);

  return (
    <div className="flex h-full flex-col">
      {/* Toolbar */}
      <div className="flex items-center justify-between border-b border-border px-4 py-2">
        <div className="flex items-center gap-1">
          {/* Project filter */}
          <div className="relative flex items-center gap-1">
            <Filter className="h-3 w-3 text-muted" />
            <select
              value={filterProject || ""}
              onChange={(e) => setFilterProject(e.target.value || null)}
              className="rounded border-none bg-transparent py-0.5 pr-4 text-xs font-medium text-muted focus:outline-none"
            >
              <option value="">All projects</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.identifier}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {viewToggle}

          {onCreateTask && (
            <button
              onClick={onCreateTask}
              className="hud-btn hud-btn--primary flex items-center gap-1 px-2.5 py-1 text-xs"
            >
              <Plus className="h-3 w-3" />
              Task
            </button>
          )}

          <div className="flex items-center gap-1 rounded-lg border border-border-light bg-surface-alt p-0.5">
            <button
              onClick={zoomIn}
              className="rounded p-1 text-muted hover:text-foreground"
              title="Zoom in"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            {(["daily", "monthly", "quarterly"] as Range[]).map((r) => (
              <button
                key={r}
                onClick={() => setRange(r)}
                className={`rounded px-2 py-0.5 text-xs font-medium transition-colors ${
                  range === r
                    ? "bg-surface text-foreground shadow-sm"
                    : "text-muted hover:text-foreground"
                }`}
              >
                {r === "daily" ? "day" : r === "monthly" ? "month" : "quarter"}
              </button>
            ))}
            <button
              onClick={zoomOut}
              className="rounded p-1 text-muted hover:text-foreground"
              title="Zoom out"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Zoom slider */}
          <input
            type="range"
            min={50}
            max={200}
            step={10}
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
            className="h-1 w-20 cursor-pointer accent-hblue-500"
            title={`Zoom: ${zoom}%`}
          />
          <span className="text-[10px] text-muted w-8 text-right">{zoom}%</span>
        </div>
      </div>

      {/* Legend */}
      <div className="flex items-center gap-4 border-b border-border-light px-4 py-1">
        {(["completed", "started", "unstarted", "backlog", "cancelled"] as TaskStateGroup[]).map(
          (s) => (
            <div key={s} className="flex items-center gap-1.5">
              <span
                className="inline-block h-2.5 w-6 rounded-sm"
                style={{ backgroundColor: STATE_COLORS[s] }}
              />
              <span className="text-[10px] text-muted">
                {s === "completed"
                  ? "Done"
                  : s === "started"
                    ? "In Progress"
                    : s === "unstarted"
                      ? "To Do"
                      : s === "backlog"
                        ? "Backlog"
                        : "Cancelled"}
              </span>
            </div>
          )
        )}
      </div>

      {/* Kibo Gantt */}
      <div className="flex-1 overflow-hidden">
        <GanttProvider
          range={range}
          zoom={zoom}
          onAddItem={onCreateTask ? handleAddItem : undefined}
          className="h-full"
        >
          <GanttTimeline>
            <GanttHeader />
            <GanttFeatureList>
              {orderedProjectIds.map((pid) => {
                const tasksInGroup = groupedTasks.get(pid) ?? [];
                return (
                  <GanttFeatureListGroup key={pid}>
                    {tasksInGroup.map((task) => {
                      const feature = taskToFeature(task);
                      return (
                        <GanttFeatureItem
                          key={task.id}
                          {...feature}
                          onMove={onTaskReschedule ? handleMove : undefined}
                        >
                          <div
                            className="flex flex-1 items-center gap-1.5 truncate cursor-pointer"
                            onClick={() => handleSelectItem(task.id)}
                          >
                            <span
                              className="inline-block h-2 w-2 shrink-0 rounded-full"
                              style={{
                                backgroundColor: STATE_COLORS[task.stateGroup],
                              }}
                            />
                            <p className="flex-1 truncate text-xs font-medium">
                              {task.name}
                            </p>
                            {task.progress > 0 && (
                              <span className="shrink-0 text-[10px] text-muted-foreground">
                                {task.progress}%
                              </span>
                            )}
                          </div>
                        </GanttFeatureItem>
                      );
                    })}
                  </GanttFeatureListGroup>
                );
              })}
            </GanttFeatureList>
            <GanttToday />
          </GanttTimeline>
        </GanttProvider>
      </div>
    </div>
  );
}
