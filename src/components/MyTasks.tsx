"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import { CheckCircle2, Circle, Clock, AlertTriangle, ListTodo, Trash2, X, Check } from "lucide-react";
import type { PMTask, PMProject, PMMember, TaskStateGroup } from "@/types/pm";
import { Badge } from "./ui/badge";
import * as store from "@/lib/pm-client";

const PRIORITY_COLORS: Record<string, string> = {
  urgent: "text-danger",
  high: "text-amber-600",
  medium: "text-amber-400",
  low: "text-hblue-400",
  none: "text-muted-light",
};

const PRIORITY_ICONS: Record<string, React.ReactNode> = {
  urgent: <AlertTriangle className="h-3 w-3 text-danger" />,
  high: <AlertTriangle className="h-3 w-3 text-amber-600" />,
};

const STATE_NAME_MAP: Record<TaskStateGroup, string> = {
  backlog: "Backlog",
  unstarted: "Todo",
  started: "In Progress",
  completed: "Done",
  cancelled: "Cancelled",
};

function formatDate(date: string | null): string | null {
  if (!date) return null;
  const d = new Date(date + "T00:00:00");
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const diffDays = Math.round((d.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) return `${Math.abs(diffDays)}d overdue`;
  if (diffDays === 0) return "Due today";
  if (diffDays === 1) return "Due tomorrow";
  if (diffDays <= 7) return `Due in ${diffDays}d`;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

interface MyTasksProps {
  onNavigateToProjects?: () => void;
  /** Email of the signed-in user — used to show only their assigned tasks */
  userEmail?: string;
}

export default function MyTasks({ onNavigateToProjects, userEmail }: MyTasksProps) {
  const [allTasks, setAllTasks] = useState<PMTask[]>([]);
  const [projects, setProjects] = useState<PMProject[]>([]);
  const [members, setMembers] = useState<PMMember[]>([]);
  const [ready, setReady] = useState(false);

  const loadData = useCallback(async () => {
    await store.seedDemoData();
    const [t, p, m] = await Promise.all([
      store.listTasks(),
      store.listProjects(),
      store.listMembers(),
    ]);
    setAllTasks(t);
    setProjects(p);
    setMembers(m);
    setReady(true);
  }, []);

  useEffect(() => { loadData(); }, [loadData]);

  // Resolve the signed-in user to a member id (match by email, case-insensitive)
  const currentMemberId = useMemo(() => {
    if (!userEmail) return null;
    const email = userEmail.toLowerCase();
    return members.find((m) => m.email?.toLowerCase() === email)?.id ?? null;
  }, [members, userEmail]);

  // Only the signed-in user's tasks. If we can't identify them, show none
  // rather than everyone's.
  const tasks = useMemo(
    () =>
      currentMemberId
        ? allTasks.filter((t) => t.assignees.includes(currentMemberId))
        : [],
    [allTasks, currentMemberId]
  );

  const projectMap = new Map<string, PMProject>();
  for (const p of projects) projectMap.set(p.id, p);

  const toggleTask = useCallback(async (task: PMTask) => {
    const isCompleted = task.stateGroup === "completed" || task.stateGroup === "cancelled";
    const newState: TaskStateGroup = isCompleted ? "unstarted" : "completed";
    const stateName = STATE_NAME_MAP[newState];
    const progress = newState === "completed" ? 100 : 0;
    await store.updateTask(task.id, { stateGroup: newState, stateName, progress });
    setAllTasks((prev) =>
      prev.map((t) => t.id === task.id ? { ...t, stateGroup: newState, stateName, progress } : t)
    );
  }, []);

  // Permanently delete the task (same store as the Gantt, so it's removed there too).
  // Optimistic: drop it locally first, reload from the server if the call fails.
  const deleteTask = useCallback(async (task: PMTask) => {
    setAllTasks((prev) => prev.filter((t) => t.id !== task.id));
    try {
      await store.deleteTask(task.id);
    } catch {
      loadData();
    }
  }, [loadData]);

  const activeTasks = tasks.filter((t) => t.stateGroup !== "completed" && t.stateGroup !== "cancelled");
  const completedTasks = tasks.filter((t) => t.stateGroup === "completed" || t.stateGroup === "cancelled");
  const byProject = new Map<string, PMTask[]>();
  for (const task of activeTasks) {
    const proj = projectMap.get(task.projectId);
    const key = proj?.identifier || "???";
    if (!byProject.has(key)) byProject.set(key, []);
    byProject.get(key)!.push(task);
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between px-4 py-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <ListTodo className="h-4 w-4 text-hblue-500" />
          My Tasks
          {activeTasks.length > 0 && <Badge variant="info">{activeTasks.length}</Badge>}
        </div>
        {onNavigateToProjects && (
          <button
            onClick={onNavigateToProjects}
            className="rounded-md px-2 py-0.5 text-[10px] font-medium text-hblue-600 transition-colors hover:bg-hblue-50"
          >
            View all →
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto">
        {!ready ? (
          <p className="px-4 py-6 text-center text-sm text-muted">Loading tasks...</p>
        ) : activeTasks.length === 0 && completedTasks.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-muted">
            {!userEmail
              ? "Sign in to see your tasks"
              : "No tasks assigned to you"}
          </p>
        ) : (
          <div>
            {Array.from(byProject.entries()).map(([project, items]) => (
              <div key={project}>
                <div className="sticky top-0 bg-neutral-100 px-4 py-1.5 text-[11px] font-semibold text-neutral-500">
                  {project}
                </div>
                <ul>
                  {items.map((task) => {
                    const dueStr = formatDate(task.targetDate);
                    const isOverdue = dueStr?.includes("overdue");
                    return (
                      <li key={task.id} className="group border-b border-border-light px-4 py-2.5">
                        <div className="flex items-start gap-2.5">
                          <button
                            onClick={() => toggleTask(task)}
                            className="mt-0.5 shrink-0 transition-colors hover:text-success"
                            title="Mark as done"
                          >
                            {task.stateGroup === "started" ? (
                              <Clock className="h-4 w-4 text-amber-400 hover:text-success" />
                            ) : (
                              <Circle className="h-4 w-4 text-muted-light hover:text-success" />
                            )}
                          </button>
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium leading-snug text-foreground">{task.name}</p>
                            <div className="mt-1 flex items-center gap-2 text-xs">
                              <span className="flex items-center gap-0.5">
                                {PRIORITY_ICONS[task.priority] || null}
                                <span className={PRIORITY_COLORS[task.priority] || "text-muted"}>{task.priority}</span>
                              </span>
                              <span className="text-border">&middot;</span>
                              <span className="text-muted">{task.stateName}</span>
                              {dueStr && (
                                <>
                                  <span className="text-border">&middot;</span>
                                  <span className={isOverdue ? "font-medium text-danger" : "text-muted"}>{dueStr}</span>
                                </>
                              )}
                            </div>
                          </div>
                          <div className="mt-0.5 shrink-0">
                            <DeleteButton onDelete={() => deleteTask(task)} />
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
            {completedTasks.length > 0 && (
              <CompletedSection tasks={completedTasks} onToggle={toggleTask} onDelete={deleteTask} />
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function CompletedSection({
  tasks,
  onToggle,
  onDelete,
}: {
  tasks: PMTask[];
  onToggle: (task: PMTask) => void;
  onDelete: (task: PMTask) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div>
      <button
        onClick={() => setExpanded(!expanded)}
        className="w-full px-4 py-2 text-center text-xs text-muted transition-colors hover:bg-surface-hover hover:text-foreground"
      >
        {expanded ? "Hide" : "Show"} {tasks.length} completed
      </button>
      {expanded && (
        <ul className="opacity-60">
          {tasks.map((task) => (
            <li key={task.id} className="group border-b border-border-light px-4 py-2.5">
              <div className="flex items-start gap-2.5">
                <button
                  onClick={() => onToggle(task)}
                  className="mt-0.5 shrink-0 transition-colors hover:text-amber-500"
                  title="Reopen task"
                >
                  <CheckCircle2 className="h-4 w-4 text-success hover:text-amber-500" />
                </button>
                <p className="min-w-0 flex-1 text-sm leading-snug text-muted line-through">{task.name}</p>
                <div className="mt-0.5 shrink-0">
                  <DeleteButton onDelete={() => onDelete(task)} />
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Trash button with a two-step inline confirm so a Gantt task isn't deleted by
 * accident. First click reveals confirm/cancel; confirm calls onDelete.
 */
function DeleteButton({ onDelete }: { onDelete: () => void }) {
  const [confirming, setConfirming] = useState(false);

  if (confirming) {
    return (
      <div className="flex items-center gap-1">
        <button
          onClick={onDelete}
          title="Confirm delete"
          aria-label="Confirm delete task"
          className="rounded p-1 text-danger transition-colors hover:bg-danger/10"
        >
          <Check className="h-3.5 w-3.5" />
        </button>
        <button
          onClick={() => setConfirming(false)}
          title="Cancel"
          aria-label="Cancel delete"
          className="rounded p-1 text-muted transition-colors hover:bg-surface-hover hover:text-foreground"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  }

  return (
    <button
      onClick={() => setConfirming(true)}
      title="Trash task"
      aria-label="Trash task"
      className="rounded p-1 text-muted-light opacity-0 transition-all hover:bg-danger/10 hover:text-danger focus:opacity-100 group-hover:opacity-100"
    >
      <Trash2 className="h-3.5 w-3.5" />
    </button>
  );
}
