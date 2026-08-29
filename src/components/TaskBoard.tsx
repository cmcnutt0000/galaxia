"use client";

import { useState, useMemo, useRef, useEffect, useLayoutEffect, useCallback, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  Plus,
  Search,
  Filter,
  CheckCircle2,
  Circle,
  Clock,
  AlertCircle,
  XCircle,
  Archive,
  ChevronDown,
  Users,
  X,
} from "lucide-react";
import type { PMTask, PMProject, PMMember, TaskPriority, TaskStateGroup } from "@/types/pm";
import {
  TableProvider,
  TableHeader,
  TableHeaderGroup,
  TableHead,
  TableColumnHeader,
  TableBody,
  type ColumnDef,
} from "@/components/kibo-ui/table";
import {
  TableRow as TableRowRaw,
  TableCell as TableCellRaw,
} from "@/components/ui/table";
import { flexRender } from "@tanstack/react-table";
import { DateInput } from "@/components/ui/date-input";
import TaskLinks from "./TaskLinks";
import { memberAvatar, seedAvatar } from "@/lib/avatar";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const STATE_CONFIG: Record<
  TaskStateGroup,
  { icon: typeof Circle; label: string; color: string; bgColor: string }
> = {
  backlog: { icon: Archive, label: "Backlog", color: "text-neutral-400", bgColor: "bg-neutral-100" },
  unstarted: {
    icon: Circle,
    label: "Todo",
    color: "text-amber-800 dark:text-amber-600",
    bgColor: "bg-amber-100 dark:bg-amber-50",
  },
  started: { icon: Clock, label: "In Progress", color: "text-hblue-500", bgColor: "bg-hblue-50" },
  completed: { icon: CheckCircle2, label: "Done", color: "text-success", bgColor: "bg-success-light" },
  cancelled: { icon: XCircle, label: "Cancelled", color: "text-neutral-400", bgColor: "bg-neutral-100" },
};

const PRIORITY_CONFIG: Record<
  TaskPriority,
  { label: string; color: string; bgColor: string; icon: string }
> = {
  urgent: { label: "Urgent", color: "text-danger", bgColor: "bg-danger-light", icon: "!!!" },
  high: { label: "High", color: "text-amber-600", bgColor: "bg-amber-50", icon: "!!" },
  medium: { label: "Medium", color: "text-hblue-600", bgColor: "bg-hblue-50", icon: "!" },
  low: { label: "Low", color: "text-neutral-500", bgColor: "bg-neutral-100", icon: "" },
  none: { label: "None", color: "text-neutral-400", bgColor: "bg-neutral-50", icon: "" },
};

const LABEL_COLORS = [
  { bg: "#dbeafe", darkBg: "#1e40af25", text: "#1e40af", darkText: "#93b6fd" },  // blue
  { bg: "#d1fae5", darkBg: "#065f4625", text: "#065f46", darkText: "#6ee7b7" },  // green
  { bg: "#fce7f3", darkBg: "#9d174d25", text: "#9d174d", darkText: "#f9a8d4" },  // pink
  { bg: "#fef3c7", darkBg: "#92400e25", text: "#92400e", darkText: "#fcd34d" },  // amber
  { bg: "#ede9fe", darkBg: "#5b21b625", text: "#5b21b6", darkText: "#c4b5fd" },  // violet
  { bg: "#ccfbf1", darkBg: "#134e4a25", text: "#134e4a", darkText: "#5eead4" },  // teal
  { bg: "#fee2e2", darkBg: "#991b1b25", text: "#991b1b", darkText: "#fca5a5" },  // red
  { bg: "#e0e7ff", darkBg: "#3730a325", text: "#3730a3", darkText: "#a5b4fc" },  // indigo
  { bg: "#fef9c3", darkBg: "#854d0e25", text: "#854d0e", darkText: "#fde68a" },  // yellow
  { bg: "#f3e8ff", darkBg: "#6b21a825", text: "#6b21a8", darkText: "#d8b4fe" },  // purple
];

function getLabelColor(label: string) {
  let hash = 0;
  for (let i = 0; i < label.length; i++) {
    hash = label.charCodeAt(i) + ((hash << 5) - hash);
  }
  const c = LABEL_COLORS[Math.abs(hash) % LABEL_COLORS.length];
  const isDark = typeof document !== "undefined" && document.documentElement.classList.contains("dark");
  return { bg: isDark ? c.darkBg : c.bg, text: isDark ? c.darkText : c.text };
}

/** Compute relative date display */
function formatRelativeDate(dateStr: string, isOverdue: boolean) {
  const target = new Date(dateStr + "T00:00:00");
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diffMs = target.getTime() - today.getTime();
  const diffDays = Math.round(diffMs / (1000 * 60 * 60 * 24));
  let relative = "";
  if (diffDays === 0) relative = "today";
  else if (diffDays === 1) relative = "tomorrow";
  else if (diffDays === -1) relative = "yesterday";
  else if (diffDays > 0 && diffDays < 14) relative = `in ${diffDays}d`;
  else if (diffDays >= 14) relative = `in ${Math.round(diffDays / 7)}w`;
  else if (diffDays < 0 && diffDays > -14) relative = `${Math.abs(diffDays)}d ago`;
  else relative = `${Math.round(Math.abs(diffDays) / 7)}w ago`;

  return (
    <span className={`text-xs ${isOverdue ? "font-semibold text-danger" : "text-foreground"}`}>
      {target.toLocaleDateString("en-US", { month: "short", day: "numeric" })}
      <span className={`ml-1.5 text-[11px] ${isOverdue ? "text-danger/70" : "text-muted"}`}>{relative}</span>
    </span>
  );
}

// useLayoutEffect warns when it runs through the server render pass.
const useAnchorEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * A cell menu that escapes the table.
 *
 * Row cells truncate (`overflow: hidden`) and the table body scrolls, so an
 * absolutely-positioned menu gets clipped at the cell edge instead of floating
 * over the rows below it. This keeps the trigger in the cell and renders the
 * menu into <body> at fixed coordinates, flipping above the trigger when
 * there's no room underneath. It also owns its own outside-click close, since
 * the menu is no longer a DOM descendant of the cell.
 */
function CellMenu({
  open,
  onClose,
  align = "left",
  width,
  trigger,
  children,
}: {
  open: boolean;
  onClose: () => void;
  align?: "left" | "right";
  /** min-width of the menu, px */
  width: number;
  trigger: ReactNode;
  children: ReactNode;
}) {
  const anchorRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left?: number; right?: number } | null>(null);

  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useAnchorEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const place = () => {
      const a = anchorRef.current?.getBoundingClientRect();
      if (!a) return;
      const h = menuRef.current?.offsetHeight ?? 0;
      const below = window.innerHeight - a.bottom;
      const flip = h > 0 && below < h + 8 && a.top > below;
      setPos({
        top: flip ? undefined : a.bottom + 2,
        bottom: flip ? window.innerHeight - a.top + 2 : undefined,
        left: align === "left" ? Math.min(a.left, window.innerWidth - width - 8) : undefined,
        right: align === "right" ? Math.max(window.innerWidth - a.right, 8) : undefined,
      });
    };
    place();
    // capture phase so any scrolling ancestor keeps the menu pinned to its cell
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open, align, width]);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      const t = e.target as Node;
      if (anchorRef.current?.contains(t)) return;
      if (menuRef.current?.contains(t)) return;
      onCloseRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    document.addEventListener("mousedown", handler);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", handler);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={anchorRef} className="relative">
      {trigger}
      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            onClick={(e) => e.stopPropagation()}
            style={{
              position: "fixed",
              top: pos?.top,
              bottom: pos?.bottom,
              left: pos?.left,
              right: pos?.right,
              minWidth: width,
              maxHeight: "min(320px, 60vh)",
              zIndex: 80,
              // first paint happens before we've measured; keep it out of sight
              visibility: pos ? "visible" : "hidden",
            }}
            className="overflow-y-auto rounded-lg border border-border bg-surface py-1 shadow-lg"
          >
            {children}
          </div>,
          document.body
        )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

interface TaskBoardProps {
  tasks: PMTask[];
  projects: PMProject[];
  members?: PMMember[];
  onTaskClick: (task: PMTask) => void;
  onCreateTask: () => void;
  onQuickStateChange: (taskId: string, stateGroup: TaskStateGroup) => void;
  onQuickUpdate: (taskId: string, data: Partial<PMTask>) => void;
  /** Optional controls (e.g. the Table/Timeline view toggle) rendered left of the +Task button */
  viewToggle?: ReactNode;
}

export default function TaskBoard({
  tasks,
  projects,
  members = [],
  onTaskClick,
  onCreateTask,
  onQuickStateChange: onQuickStateChangeProp,
  onQuickUpdate: onQuickUpdateProp,
  viewToggle,
}: TaskBoardProps) {
  // Store callback props in refs to avoid infinite column recreation
  const onQuickStateChangeRef = useRef(onQuickStateChangeProp);
  onQuickStateChangeRef.current = onQuickStateChangeProp;
  const onQuickUpdateRef = useRef(onQuickUpdateProp);
  onQuickUpdateRef.current = onQuickUpdateProp;
  const onQuickStateChange = useCallback(
    (taskId: string, sg: TaskStateGroup) => onQuickStateChangeRef.current(taskId, sg), []
  );
  const onQuickUpdate = useCallback(
    (taskId: string, data: Partial<PMTask>) => onQuickUpdateRef.current(taskId, data), []
  );
  const [search, setSearch] = useState("");
  const [filterProject, setFilterProject] = useState<string | null>(null);
  const [filterState, setFilterState] = useState<TaskStateGroup | null>(null);
  const [filterPriority, setFilterPriority] = useState<TaskPriority | null>(null);
  const [filterLead, setFilterLead] = useState<string | null>(null);
  const [filterLabel, setFilterLabel] = useState<string | null>(null);
  const [showCompleted, setShowCompleted] = useState(false);
  // Tracks which dropdown is open: "state:taskId", "priority:taskId", etc.
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);
  const openDropdownRef = useRef<string | null>(null);
  openDropdownRef.current = openDropdown;
  // Only the inline date editor still lives in the cell; the menus render
  // through a portal and close themselves (see CellMenu).
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [newLabelInput, setNewLabelInput] = useState("");
  const newLabelInputRef = useRef("");
  newLabelInputRef.current = newLabelInput;

  // Close the inline date editor on outside click
  useEffect(() => {
    if (!openDropdown) return;
    const handler = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setOpenDropdown(null);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [openDropdown]);

  const projectMap = useMemo(() => {
    const m = new Map<string, PMProject>();
    for (const p of projects) m.set(p.id, p);
    return m;
  }, [projects]);

  const memberMap = useMemo(() => {
    const m = new Map<string, PMMember>();
    for (const mem of members) m.set(mem.id, mem);
    return m;
  }, [members]);

  const resolveName = (id: string) => memberMap.get(id)?.name || id;

  const allLabels = useMemo(() => {
    const s = new Set<string>();
    for (const t of tasks) for (const l of t.labels) s.add(l);
    return [...s].sort();
  }, [tasks]);

  // Filter (sorting is handled by Kibo Table / TanStack)
  const filteredTasks = useMemo(() => {
    let result = tasks;

    if (search) {
      const q = search.toLowerCase();
      result = result.filter(
        (t) =>
          t.name.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q) ||
          t.labels.some((l) => l.toLowerCase().includes(q))
      );
    }

    if (filterProject) result = result.filter((t) => t.projectId === filterProject);
    if (filterState) result = result.filter((t) => t.stateGroup === filterState);
    if (filterPriority) result = result.filter((t) => t.priority === filterPriority);
    if (filterLead) result = result.filter((t) => t.assignees.includes(filterLead));
    if (filterLabel) result = result.filter((t) => t.labels.includes(filterLabel));
    if (!showCompleted) result = result.filter((t) => t.stateGroup !== "completed" && t.stateGroup !== "cancelled");

    return result;
  }, [tasks, search, filterProject, filterState, filterPriority, filterLead, filterLabel, showCompleted]);

  const activeFilterCount = [filterProject, filterState, filterPriority, filterLead, filterLabel].filter(Boolean).length;

  // ---------------------------------------------------------------------------
  // Column definitions
  // ---------------------------------------------------------------------------

  const priorityOrder: Record<string, number> = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 };
  const stateOrder: Record<string, number> = { started: 0, unstarted: 1, backlog: 2, completed: 3, cancelled: 4 };

  const columns = useMemo<ColumnDef<PMTask, unknown>[]>(() => [
    // -- State --
    {
      accessorKey: "stateGroup",
      header: ({ column }) => <TableColumnHeader column={column} title="Status" />,
      sortingFn: (a, b) => (stateOrder[a.original.stateGroup] ?? 2) - (stateOrder[b.original.stateGroup] ?? 2),
      cell: ({ row }) => {
        const task = row.original;
        const stateConf = STATE_CONFIG[task.stateGroup];
        const StateIcon = stateConf.icon;
        return (
          <CellMenu
            open={openDropdown === `state:${task.id}`}
            onClose={() => setOpenDropdown(null)}
            width={140}
            trigger={
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenDropdown(openDropdown === `state:${task.id}` ? null : `state:${task.id}`);
                }}
                className={`flex w-full items-center justify-between gap-1 whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium transition-colors ${stateConf.bgColor} ${stateConf.color} hover:opacity-80`}
              >
                <span className="flex items-center gap-1">
                  <StateIcon className="h-3 w-3" />
                  {stateConf.label}
                </span>
                <ChevronDown className="h-3 w-3 opacity-50" />
              </button>
            }
          >
            {Object.entries(STATE_CONFIG).map(([key, conf]) => {
              const Icon = conf.icon;
              const isActive = key === task.stateGroup;
              return (
                <button
                  key={key}
                  onClick={(e) => {
                    e.stopPropagation();
                    onQuickStateChange(task.id, key as TaskStateGroup);
                    setOpenDropdown(null);
                  }}
                  className={`flex w-full items-center gap-2 px-3 py-1.5 text-xs transition-colors hover:bg-surface-alt ${isActive ? "font-semibold" : ""}`}
                >
                  <Icon className={`h-3.5 w-3.5 ${conf.color}`} />
                  <span className={isActive ? "text-foreground" : "text-muted"}>{conf.label}</span>
                </button>
              );
            })}
          </CellMenu>
        );
      },
      size: 144,
    },

    // -- Task name + description --
    {
      accessorKey: "name",
      header: ({ column }) => <TableColumnHeader column={column} title="Task" />,
      cell: ({ row }) => {
        const task = row.original;
        return (
          <div className="min-w-0">
            <span
              title={task.name}
              className={`block truncate cursor-pointer font-medium hover:underline ${task.stateGroup === "completed" ? "text-muted line-through" : "text-foreground"}`}
            >
              {task.name}
            </span>
            {task.description && (
              <p className="mt-0.5 truncate text-[11px] text-muted" title={task.description}>
                {task.description.slice(0, 120)}
                {task.description.length > 120 ? "\u2026" : ""}
              </p>
            )}
          </div>
        );
      },
      size: 360,
    },

    // -- Project --
    {
      id: "project",
      accessorFn: (row) => projectMap.get(row.projectId)?.identifier || "",
      header: ({ column }) => <TableColumnHeader column={column} title="Project" />,
      cell: ({ row }) => {
        const task = row.original;
        const project = projectMap.get(task.projectId);
        return (
          <CellMenu
            open={openDropdown === `project:${task.id}`}
            onClose={() => setOpenDropdown(null)}
            width={160}
            trigger={
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenDropdown(openDropdown === `project:${task.id}` ? null : `project:${task.id}`);
                }}
                className="flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs transition-colors hover:bg-surface-alt"
              >
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: project?.color || "#888" }}
                />
                <span className="font-medium text-muted">{project?.identifier}</span>
                <ChevronDown className="h-2.5 w-2.5 text-muted/50" />
              </button>
            }
          >
            {projects.map((p) => (
              <button
                key={p.id}
                onClick={(e) => {
                  e.stopPropagation();
                  onQuickUpdate(task.id, { projectId: p.id });
                  setOpenDropdown(null);
                }}
                className={`flex w-full items-center gap-2 px-3 py-1.5 text-xs transition-colors hover:bg-surface-alt ${p.id === task.projectId ? "font-semibold" : ""}`}
              >
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: p.color }} />
                <span className={p.id === task.projectId ? "text-foreground" : "text-muted"}>{p.identifier}</span>
                <span className="ml-auto truncate text-[10px] text-muted/60">{p.name}</span>
              </button>
            ))}
          </CellMenu>
        );
      },
      size: 80,
    },

    // -- Assignee --
    {
      id: "assignee",
      accessorFn: (row) => row.assignees.map((id) => memberMap.get(id)?.name || id).join(", "),
      header: ({ column }) => <TableColumnHeader column={column} title="Assignee" />,
      cell: ({ row }) => {
        const task = row.original;
        return (
          <CellMenu
            open={openDropdown === `assignee:${task.id}`}
            onClose={() => setOpenDropdown(null)}
            width={180}
            trigger={
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenDropdown(openDropdown === `assignee:${task.id}` ? null : `assignee:${task.id}`);
                }}
                className="flex items-center gap-1 rounded-md px-1 py-0.5 transition-colors hover:bg-surface-alt"
              >
                {task.assignees.length > 0 ? (
                  <>
                    <div className="flex -space-x-1.5">
                      {task.assignees.slice(0, 3).map((aid) => {
                        const member = memberMap.get(aid);
                        return (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img key={aid} src={member ? memberAvatar(member, 20) : seedAvatar(aid, 20)} alt="" title={member?.name || aid} className="h-5 w-5 rounded-full border border-surface" />
                        );
                      })}
                    </div>
                    {task.assignees.length <= 2 && (
                      <span className="ml-1 max-w-[60px] truncate text-xs text-muted">
                        {memberMap.get(task.assignees[0])?.name?.split(" ")[0] || ""}
                      </span>
                    )}
                    {task.assignees.length > 3 && (
                      <span className="text-[10px] text-muted">+{task.assignees.length - 3}</span>
                    )}
                  </>
                ) : (
                  <span className="flex items-center gap-1 text-[10px] text-muted/40">
                    <Users className="h-3 w-3" />
                    assign
                  </span>
                )}
              </button>
            }
          >
            {members.map((member) => {
              const isOn = task.assignees.includes(member.id);
              return (
                <button
                  key={member.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    const next = isOn
                      ? task.assignees.filter((id) => id !== member.id)
                      : [...task.assignees, member.id];
                    onQuickUpdate(task.id, { assignees: next });
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-xs transition-colors hover:bg-surface-alt"
                >
                  <span className={`flex h-3.5 w-3.5 items-center justify-center rounded border text-[9px] ${isOn ? "border-hblue-500 bg-hblue-500 text-white" : "border-neutral-300"}`}>
                    {isOn && "\u2713"}
                  </span>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={memberAvatar(member, 16)} alt="" className="h-4 w-4 rounded-full" />
                  <span className={isOn ? "text-foreground font-medium" : "text-muted"}>{member.name}</span>
                </button>
              );
            })}
          </CellMenu>
        );
      },
      size: 112,
    },

    // -- Links (clickable reference links, " | " separated) --
    {
      id: "links",
      accessorFn: (row) => (row.links || []).map((l) => l.title || l.url).join(" "),
      header: ({ column }) => <TableColumnHeader column={column} title="Links" />,
      cell: ({ row }) => {
        const links = row.original.links || [];
        if (links.length === 0) {
          return <span className="text-[10px] text-muted/40">{"-"}</span>;
        }
        return <TaskLinks links={links} />;
      },
      size: 256,
    },

    // -- Priority --
    {
      accessorKey: "priority",
      header: ({ column }) => <TableColumnHeader column={column} title="Priority" />,
      sortingFn: (a, b) => (priorityOrder[a.original.priority] ?? 4) - (priorityOrder[b.original.priority] ?? 4),
      cell: ({ row }) => {
        const task = row.original;
        const priorityConf = PRIORITY_CONFIG[task.priority];
        return (
          <CellMenu
            open={openDropdown === `priority:${task.id}`}
            onClose={() => setOpenDropdown(null)}
            width={120}
            trigger={
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenDropdown(openDropdown === `priority:${task.id}` ? null : `priority:${task.id}`);
                }}
                className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-semibold transition-colors hover:opacity-80 ${priorityConf.color} ${priorityConf.bgColor}`}
              >
                {priorityConf.icon && <AlertCircle className="h-2.5 w-2.5" />}
                {priorityConf.label}
                <ChevronDown className="h-2.5 w-2.5 opacity-50" />
              </button>
            }
          >
            {Object.entries(PRIORITY_CONFIG).map(([key, conf]) => {
              const isActive = key === task.priority;
              return (
                <button
                  key={key}
                  onClick={(e) => {
                    e.stopPropagation();
                    onQuickUpdate(task.id, { priority: key as TaskPriority });
                    setOpenDropdown(null);
                  }}
                  className={`flex w-full items-center gap-2 px-3 py-1.5 text-xs transition-colors hover:bg-surface-alt ${isActive ? "font-semibold" : ""}`}
                >
                  <span className={`inline-block h-2 w-2 rounded-full ${conf.bgColor}`} />
                  <span className={isActive ? "text-foreground" : "text-muted"}>{conf.label}</span>
                </button>
              );
            })}
          </CellMenu>
        );
      },
      size: 96,
    },

    // -- Due date --
    {
      accessorKey: "targetDate",
      header: ({ column }) => <TableColumnHeader column={column} title="Due" />,
      cell: ({ row }) => {
        const task = row.original;
        const isOverdue =
          task.targetDate &&
          task.stateGroup !== "completed" &&
          task.stateGroup !== "cancelled" &&
          new Date(task.targetDate) < new Date();
        return (
          <div className="relative whitespace-nowrap">
            {openDropdown === `date:${task.id}` ? (
              <div ref={dropdownRef} onClick={(e) => e.stopPropagation()}>
                <DateInput
                  defaultValue={task.targetDate || ""}
                  autoFocus
                  onChange={(e) => {
                    onQuickUpdate(task.id, { targetDate: e.target.value || null });
                    setOpenDropdown(null);
                  }}
                  onBlur={() => setOpenDropdown(null)}
                  className="rounded-md border border-ring bg-surface px-2 py-0.5 text-xs text-foreground focus:outline-none"
                />
              </div>
            ) : (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenDropdown(`date:${task.id}`);
                }}
                className="rounded-md px-1.5 py-0.5 transition-colors hover:bg-surface-alt"
              >
                {task.targetDate ? (
                  formatRelativeDate(task.targetDate, !!isOverdue)
                ) : (
                  <span className="text-xs text-muted/40">Set date</span>
                )}
              </button>
            )}
          </div>
        );
      },
      size: 168,
    },

    // -- Labels --
    {
      id: "labels",
      accessorFn: (row) => row.labels.join(", "),
      header: ({ column }) => <TableColumnHeader column={column} title="Labels" />,
      cell: ({ row }) => {
        const task = row.original;
        return (
          <CellMenu
            open={openDropdown === `labels:${task.id}`}
            onClose={() => setOpenDropdown(null)}
            align="right"
            width={160}
            trigger={
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setNewLabelInput("");
                  setOpenDropdown(openDropdown === `labels:${task.id}` ? null : `labels:${task.id}`);
                }}
                className="flex flex-wrap items-center gap-1 rounded-md px-1 py-0.5 transition-colors hover:bg-surface-alt"
              >
                {task.labels.length > 0 ? task.labels.map((label) => {
                  const lc = getLabelColor(label);
                  return (
                    <span
                      key={label}
                      className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                      style={{ backgroundColor: lc.bg, color: lc.text }}
                    >
                      {label}
                    </span>
                  );
                }) : (
                  <span className="text-[10px] text-muted/40">+ label</span>
                )}
              </button>
            }
          >
            {allLabels.map((label) => {
              const isOn = task.labels.includes(label);
              const lc = getLabelColor(label);
              return (
                <button
                  key={label}
                  onClick={(e) => {
                    e.stopPropagation();
                    const next = isOn
                      ? task.labels.filter((l) => l !== label)
                      : [...task.labels, label];
                    onQuickUpdate(task.id, { labels: next });
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-xs transition-colors hover:bg-surface-alt"
                >
                  <span className={`flex h-3.5 w-3.5 items-center justify-center rounded border text-[9px] ${isOn ? "border-hblue-500 bg-hblue-500 text-white" : "border-neutral-300"}`}>
                    {isOn && "\u2713"}
                  </span>
                  <span
                    className="rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                    style={{ backgroundColor: lc.bg, color: lc.text }}
                  >
                    {label}
                  </span>
                </button>
              );
            })}
            {/* Add new label */}
            <div className="border-t border-border-light mt-1 pt-1 px-3 pb-1">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const val = newLabelInput.trim();
                  if (val && !task.labels.includes(val)) {
                    onQuickUpdate(task.id, { labels: [...task.labels, val] });
                  }
                  setNewLabelInput("");
                }}
                onClick={(e) => e.stopPropagation()}
              >
                <input
                  type="text"
                  value={newLabelInput}
                  onChange={(e) => setNewLabelInput(e.target.value)}
                  placeholder="New label\u2026"
                  className="w-full rounded border border-border-light bg-surface-alt px-2 py-1 text-[11px] text-foreground placeholder:text-muted/50 focus:border-ring focus:outline-none"
                />
              </form>
            </div>
          </CellMenu>
        );
      },
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [openDropdown, projectMap, memberMap, projects, members, allLabels, newLabelInput, onQuickStateChange, onQuickUpdate]);

  return (
    <div className="flex h-full flex-col">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
        {/* Search */}
        <div className="relative flex-1 min-w-[180px]">
          <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tasks..."
            className="w-full rounded-lg border border-border-light bg-surface-alt py-1.5 pl-8 pr-3 text-xs text-foreground placeholder:text-muted focus:border-ring focus:outline-none"
          />
        </div>

        {/* Filters */}
        <div className="flex items-center gap-1.5">
          <Filter className="h-3.5 w-3.5 text-muted" />
          <select
            value={filterProject || ""}
            onChange={(e) => setFilterProject(e.target.value || null)}
            className="rounded-md border border-border-light bg-surface-alt px-2 py-1 text-xs text-foreground focus:border-ring focus:outline-none"
          >
            <option value="">All projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.identifier}
              </option>
            ))}
          </select>
          <select
            value={filterState || ""}
            onChange={(e) => setFilterState((e.target.value || null) as TaskStateGroup | null)}
            className="rounded-md border border-border-light bg-surface-alt px-2 py-1 text-xs text-foreground focus:border-ring focus:outline-none"
          >
            <option value="">All states</option>
            {Object.entries(STATE_CONFIG).map(([key, { label }]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
          <select
            value={filterPriority || ""}
            onChange={(e) => setFilterPriority((e.target.value || null) as TaskPriority | null)}
            className="rounded-md border border-border-light bg-surface-alt px-2 py-1 text-xs text-foreground focus:border-ring focus:outline-none"
          >
            <option value="">All priorities</option>
            {Object.entries(PRIORITY_CONFIG).map(([key, { label }]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
          <select
            value={filterLead || ""}
            onChange={(e) => setFilterLead(e.target.value || null)}
            className="rounded-md border border-border-light bg-surface-alt px-2 py-1 text-xs text-foreground focus:border-ring focus:outline-none"
          >
            <option value="">All assignees</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
          <select
            value={filterLabel || ""}
            onChange={(e) => setFilterLabel(e.target.value || null)}
            className="rounded-md border border-border-light bg-surface-alt px-2 py-1 text-xs text-foreground focus:border-ring focus:outline-none"
          >
            <option value="">All labels</option>
            {allLabels.map((label) => (
              <option key={label} value={label}>
                {label}
              </option>
            ))}
          </select>
          {activeFilterCount > 0 && (
            <button
              onClick={() => {
                setFilterProject(null);
                setFilterState(null);
                setFilterPriority(null);
                setFilterLead(null);
                setFilterLabel(null);
              }}
              className="rounded-md px-1.5 py-0.5 text-[10px] font-medium text-hblue-600 hover:bg-hblue-50"
            >
              Clear ({activeFilterCount})
            </button>
          )}
        </div>

        <div className="h-4 w-px bg-border" />

        {/* Show completed toggle */}
        <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted">
          <input
            type="checkbox"
            checked={showCompleted}
            onChange={(e) => setShowCompleted(e.target.checked)}
            className="accent-hblue-500"
          />
          Show done
        </label>

        {viewToggle}

        {/* Create button */}
        <button
          onClick={onCreateTask}
          className="hud-btn hud-btn--primary flex items-center gap-1 px-2.5 py-1 text-xs"
        >
          <Plus className="h-3 w-3" />
          Task
        </button>
      </div>

      {/* Table */}
      <div className="flex-1 overflow-auto px-4 py-2">
        <TableProvider
          tableId="tasks"
          columns={columns}
          data={filteredTasks}
          className="w-full table-fixed text-left text-sm"
        >
          <TableHeader className="sticky top-0 z-10 bg-surface-alt">
            {({ headerGroup }) => (
              <TableHeaderGroup key={headerGroup.id} headerGroup={headerGroup}>
                {({ header }) => (
                  <TableHead key={header.id}
                    header={header}
                    className="px-3 py-2 text-[10px] font-semibold text-muted"
                  />
                )}
              </TableHeaderGroup>
            )}
          </TableHeader>
          <TableBody className="divide-y divide-border-light">
            {({ row }) => {
              const task = row.original as PMTask;
              return (
                <TableRowRaw
                  key={row.id}
                  className="group cursor-pointer border-b border-border-light transition-colors hover:bg-surface-alt"
                  onClick={() => onTaskClick(task)}
                >
                  {row.getVisibleCells().map((cell) => (
                    <TableCellRaw
                      key={cell.id}
                      data-col-id={cell.column.id}
                      className="truncate px-3 py-2 [&>*]:min-w-0"
                    >
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCellRaw>
                  ))}
                </TableRowRaw>
              );
            }}
          </TableBody>
        </TableProvider>

        {filteredTasks.length === 0 && (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <p className="text-sm text-muted">
              {tasks.length === 0
                ? "No tasks yet"
                : "No tasks match your filters"}
            </p>
            {tasks.length === 0 && (
              <button
                onClick={onCreateTask}
                className="hud-btn hud-btn--primary mt-3 flex items-center gap-1 px-3 py-1.5 text-xs"
              >
                <Plus className="h-3 w-3" />
                Create first task
              </button>
            )}
          </div>
        )}
      </div>

      {/* Footer count */}
      <div className="border-t border-border-light px-4 py-1.5 text-[10px] text-muted">
        {filteredTasks.length} of {tasks.length} tasks
      </div>
    </div>
  );
}
