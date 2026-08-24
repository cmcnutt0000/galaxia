"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ChevronRight,
  FileText,
  ListChecks,
  LayoutGrid,
  Plus,
  Pencil,
  Save,
  Search,
  Trash2,
  MoreHorizontal,
  RotateCcw,
  Trash,
  X,
  BookOpen,
  ChevronDown,
  CheckSquare,
  Clock,
  AlertTriangle,
  Calendar,
  CalendarRange,
  Newspaper,
} from "lucide-react";
import type { PMProject, PMTask, PMMember, WikiPage, Newsletter, TaskStateGroup } from "@/types/pm";
import type { TaskFormData } from "./TaskModal";
import TaskBoard from "./TaskBoard";
import GanttChart from "./GanttChart";
import TaskModal from "./TaskModal";
import TaskLinks from "./TaskLinks";
import ContentCalendarView from "./ContentCalendarView";
import * as store from "@/lib/pm-client";
import { memberAvatar } from "@/lib/avatar";
import { emitHUDEvent } from "@/lib/event-bus";
import dynamic from "next/dynamic";
const TiptapCollabEditor = dynamic(() => import("./TiptapCollabEditor"), { ssr: false });
import { usePresence, getEditorsForItem } from "@/lib/use-presence";
import PresenceDots from "./PresenceDots";
import { useRealtimeData } from "@/lib/use-realtime";
import {
  KanbanProvider,
  KanbanBoard,
  KanbanHeader,
  KanbanCards,
  KanbanCard,
} from "./kibo-ui/kanban";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type ProjectSubView = "overview" | "tasks" | "pages" | "calendar";
type OverviewTab = "board" | "gantt";
type Selection =
  | { type: "overview" }
  | { type: "todos" }
  | { type: "project"; projectId: string; subView: ProjectSubView }
  | { type: "page"; pageId: string }
  | { type: "orgPages" }
  | { type: "trash" }
  | { type: "newsletters" }
  | null;

const STATE_NAME_MAP: Record<TaskStateGroup, string> = {
  backlog: "Backlog",
  unstarted: "Todo",
  started: "In Progress",
  completed: "Done",
  cancelled: "Cancelled",
};

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

interface WorkspaceViewProps {
  user: { name: string; email: string; image?: string };
}

export default function WorkspaceView({ user }: WorkspaceViewProps) {
  const [projects, setProjects] = useState<PMProject[]>([]);
  const { data: tasks, mutate: mutateTasks } = useRealtimeData<PMTask>("tasks", store.listTasks);
  const { data: pages, mutate: mutateWiki } = useRealtimeData<WikiPage>("wiki", store.listWikiPages);
  const [trashedPages, setTrashedPages] = useState<WikiPage[]>([]);
  const [newsletters, setNewsletters] = useState<Newsletter[]>([]);
  const [members, setMembers] = useState<PMMember[]>([]);
  const [currentMemberId, setCurrentMemberId] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [selection, setSelection] = useState<Selection>(null);
  const [expandedProjects, setExpandedProjects] = useState<Set<string>>(new Set());

  // Wiki editing state
  const [editing, setEditing] = useState(false);
  const [editContent, setEditContent] = useState("");
  const [editTitle, setEditTitle] = useState("");
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newProjectId, setNewProjectId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // Task modal state
  const [modalTask, setModalTask] = useState<PMTask | null>(null);
  const [showModal, setShowModal] = useState(false);
  // Assignees to pre-fill when opening the create modal (e.g. "+ Task" from My
  // Work pre-assigns the signed-in user). Cleared on every open.
  const [createAssignees, setCreateAssignees] = useState<string[]>([]);
  const { others, setMyPresence } = usePresence({ name: user.name, email: user.email });

  // Broadcast presence when editing a wiki page
  useEffect(() => {
    if (editing && selection?.type === "page") {
      setMyPresence("workspace", selection.pageId);
    } else {
      setMyPresence("workspace", null);
    }
  }, [editing, selection, setMyPresence]);

  const loadRefData = useCallback(async () => {
    await store.seedDemoData();

    // Auto-register signed-in user as a member
    if (user.email) {
      const me = await store.upsertMember({
        name: user.name,
        email: user.email,
        avatarUrl: user.image,
      });
      setCurrentMemberId(me.id);
    }

    const [p, tr, m, nl] = await Promise.all([
      store.listProjects(),
      store.listTrashedWikiPages(),
      store.listMembers(),
      store.listNewsletters(),
    ]);
    setProjects(p);
    setTrashedPages(tr);
    setMembers(m);
    setNewsletters(nl);
    setReady(true);
  }, [user.name, user.email, user.image]);

  useEffect(() => {
    loadRefData();
  }, [loadRefData]);

  // Close menu on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpenId(null);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  // Auto-select overview on first load
  useEffect(() => {
    if (ready && !selection) {
      setSelection({ type: "overview" });
    }
  }, [ready, selection]);

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  const toggleProject = (id: string) => {
    setExpandedProjects((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const projectMap = new Map<string, PMProject>();
  for (const p of projects) projectMap.set(p.id, p);

  const orgPages = pages.filter((p) => !p.projectId);
  const pagesForProject = (projectId: string) =>
    pages.filter((p) => p.projectId === projectId);
  const tasksForProject = (projectId: string) =>
    tasks.filter((t) => t.projectId === projectId);

  const selectedPage =
    selection?.type === "page"
      ? pages.find((p) => p.id === selection.pageId) || null
      : null;

  // ---------------------------------------------------------------------------
  // Task handlers
  // ---------------------------------------------------------------------------

  const handleTaskClick = (task: PMTask) => {
    setModalTask(task);
    setShowModal(true);
  };

  const handleCreateTask = (opts?: { assignees?: string[] }) => {
    setModalTask(null);
    setCreateAssignees(opts?.assignees ?? []);
    setShowModal(true);
  };

  /**
   * Prompt to add a task to the newsletter whenever it transitions *into* the
   * completed state (never on a completed→completed re-save). The toast itself
   * lives in SuggestionToast and waits for an explicit dismiss.
   */
  const promptNewsletterOnComplete = (
    prev: TaskStateGroup | undefined,
    next: TaskStateGroup | undefined,
    task: { id: string; name: string; links?: PMTask["links"] } | undefined,
  ) => {
    if (!task || next !== "completed" || prev === "completed") return;
    emitHUDEvent({
      type: "newsletter_prompt",
      taskId: task.id,
      taskName: task.name,
      link: task.links?.find((l) => l.url)?.url || null,
    });
  };

  const handleSaveTask = async (data: TaskFormData) => {
    if (data.id) {
      promptNewsletterOnComplete(modalTask?.stateGroup, data.stateGroup, {
        id: data.id,
        name: data.name,
        links: data.links,
      });
      await store.updateTask(data.id, {
        projectId: data.projectId,
        name: data.name,
        description: data.description,
        priority: data.priority,
        stateGroup: data.stateGroup,
        stateName: data.stateName,
        startDate: data.startDate || null,
        targetDate: data.targetDate || null,
        progress: data.progress,
        labels: data.labels,
        assignees: data.assignees,
        output: data.output,
        cohort: data.cohort,
        effectiveDates: data.effectiveDates,
        links: data.links,
      });
    } else {
      await store.createTask({
        projectId: data.projectId,
        name: data.name,
        description: data.description,
        priority: data.priority,
        stateGroup: data.stateGroup,
        stateName: data.stateName,
        assignees: data.assignees,
        output: data.output,
        labels: data.labels,
        cohort: data.cohort,
        effectiveDates: data.effectiveDates,
        links: data.links,
        startDate: data.startDate || null,
        targetDate: data.targetDate || null,
        parentId: null,
        dependencies: [],
        progress: data.progress,
      });
    }
    setShowModal(false);
    setModalTask(null);
    await mutateTasks();
  };

  const handleDeleteTask = async (id: string) => {
    await store.deleteTask(id);
    setShowModal(false);
    setModalTask(null);
    await mutateTasks();
  };

  const handleQuickStateChange = async (taskId: string, stateGroup: TaskStateGroup) => {
    const stateName = STATE_NAME_MAP[stateGroup];
    const progress = stateGroup === "completed" ? 100 : stateGroup === "started" ? 50 : 0;
    const task = tasks.find((t) => t.id === taskId);
    await store.updateTask(taskId, { stateGroup, stateName, progress });
    await mutateTasks();

    // Ask whether to queue this for the newsletter on completion.
    promptNewsletterOnComplete(task?.stateGroup, stateGroup, task);

    // Emit event for proactive (non-newsletter) suggestions when a task with
    // output destinations is completed.
    if (stateGroup === "completed" && task?.stateGroup !== "completed" && task && task.output.length > 0) {
      emitHUDEvent({
        type: "task_completed",
        taskId,
        taskName: task.name,
        outputs: task.output,
      });
    }
  };

  const handleQuickUpdate = async (taskId: string, data: Partial<PMTask>) => {
    const prev = tasks.find((t) => t.id === taskId);
    await store.updateTask(taskId, data);
    await mutateTasks();
    if (data.stateGroup) {
      promptNewsletterOnComplete(prev?.stateGroup, data.stateGroup, prev);
    }
  };

  const handleReschedule = async (
    taskId: string,
    startDate: string,
    targetDate: string
  ) => {
    await store.updateTask(taskId, { startDate, targetDate });
    await mutateTasks();
  };

  // ---------------------------------------------------------------------------
  // Wiki handlers
  // ---------------------------------------------------------------------------

  const handleCreatePage = async () => {
    if (!newTitle.trim()) return;
    const page = await store.createWikiPage({
      projectId: newProjectId,
      title: newTitle.trim(),
      content: `# ${newTitle.trim()}\n\nStart writing here...`,
      parentId: null,
      sortOrder: pages.length,
      createdBy: "user",
      updatedBy: "user",
    });
    await mutateWiki();
    setSelection({ type: "page", pageId: page.id });
    setCreating(false);
    setNewTitle("");
    setNewProjectId(null);
    setEditing(true);
    setEditTitle(page.title);
    setEditContent(page.content);
  };

  const handleSavePage = async () => {
    if (!selectedPage) return;
    await store.updateWikiPage(selectedPage.id, {
      title: editTitle,
      content: editContent,
      updatedBy: "user",
    });
    await mutateWiki();
    setEditing(false);
  };

  const handleDeletePage = async (id: string) => {
    await store.deleteWikiPage(id);
    if (selection?.type === "page" && selection.pageId === id) {
      setSelection(null);
      setEditing(false);
    }
    setMenuOpenId(null);
    await mutateWiki();
    setTrashedPages(await store.listTrashedWikiPages());
  };

  const handleRestorePage = async (id: string) => {
    await store.restoreWikiPage(id);
    await mutateWiki();
    setTrashedPages(await store.listTrashedWikiPages());
  };

  const handlePermanentDeletePage = async (id: string) => {
    await store.permanentlyDeleteWikiPage(id);
    setTrashedPages(await store.listTrashedWikiPages());
  };

  const handleEmptyTrash = async () => {
    await store.emptyWikiTrash();
    setSelection(null);
    setTrashedPages(await store.listTrashedWikiPages());
  };

  const startEditPage = () => {
    if (!selectedPage) return;
    setEditTitle(selectedPage.title);
    setEditContent(selectedPage.content);
    setEditing(true);
  };

  // Inline "New project" form state (sidebar).
  const [addingProject, setAddingProject] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");

  // Create a project inline from the sidebar. Derives a unique identifier from
  // the name and picks the next palette color (mirrors the CRM/Gantt creator).
  const handleCreateProject = useCallback(
    async (name: string): Promise<PMProject | null> => {
      const trimmed = name.trim();
      if (!trimmed) return null;
      const base = trimmed.replace(/[^a-zA-Z0-9]/g, "").slice(0, 4).toUpperCase() || "PROJ";
      const taken = new Set(projects.map((p) => p.identifier));
      let identifier = base;
      let n = 2;
      while (taken.has(identifier)) identifier = `${base}${n++}`;
      const PALETTE = ["#0ea5e9", "#22c55e", "#a855f7", "#f59e0b", "#ef4444", "#14b8a6", "#ec4899", "#6366f1"];
      const color = PALETTE[projects.length % PALETTE.length];
      const project = await store.createProject({ name: trimmed, identifier, color });
      setProjects((prev) => [...prev, project].sort((a, b) => a.name.localeCompare(b.name)));
      return project;
    },
    [projects]
  );

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  if (!ready) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted">
        Loading workspace...
      </div>
    );
  }

  // Determine content based on selection
  const currentProjectId =
    selection?.type === "project" ? selection.projectId : null;
  const currentProject = currentProjectId
    ? projectMap.get(currentProjectId) || null
    : null;

  return (
    <div className="flex h-full">
      {/* ─── Sidebar ─── */}
      <div className="flex w-60 shrink-0 flex-col border-r border-border bg-surface-alt">
        {/* Search */}
        <div className="p-3">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
            <input
              type="text"
              placeholder="Search..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full rounded-md border border-border-light bg-surface py-1.5 pl-8 pr-3 text-xs text-foreground placeholder:text-muted focus:border-ring focus:outline-none"
            />
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-2 pb-3">
          {/* Overview - all projects */}
          <button
            onClick={() => setSelection({ type: "overview" })}
            className={`mb-2 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium transition-colors ${
              selection?.type === "overview"
                ? "bg-hblue-50 text-hblue-700"
                : "text-foreground/80 hover:bg-surface"
            }`}
          >
            <LayoutGrid
              className={`h-4 w-4 shrink-0 ${
                selection?.type === "overview" ? "text-hblue-500" : "text-muted"
              }`}
            />
            Overview
          </button>

          {/* To-Dos - tasks assigned to current user */}
          <button
            onClick={() => setSelection({ type: "todos" })}
            className={`mb-2 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium transition-colors ${
              selection?.type === "todos"
                ? "bg-hblue-50 text-hblue-700"
                : "text-foreground/80 hover:bg-surface"
            }`}
          >
            <CheckSquare
              className={`h-4 w-4 shrink-0 ${
                selection?.type === "todos" ? "text-hblue-500" : "text-muted"
              }`}
            />
            My Work
          </button>


          {/* Projects */}
          <div className="mt-3 flex items-center justify-between px-2 pb-1">
            <span className="text-[10px] font-semibold uppercase tracking-wide text-muted/60">
              Projects
            </span>
            <button
              onClick={() => {
                setAddingProject(true);
                setNewProjectName("");
              }}
              title="New project"
              className="rounded p-0.5 text-muted transition-colors hover:bg-surface hover:text-foreground"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>

          {addingProject && (
            <input
              autoFocus
              value={newProjectName}
              onChange={(e) => setNewProjectName(e.target.value)}
              onKeyDown={async (e) => {
                if (e.key === "Enter") {
                  const created = await handleCreateProject(newProjectName);
                  setAddingProject(false);
                  setNewProjectName("");
                  if (created) setSelection({ type: "project", projectId: created.id, subView: "overview" });
                } else if (e.key === "Escape") {
                  setAddingProject(false);
                  setNewProjectName("");
                }
              }}
              onBlur={() => {
                if (!newProjectName.trim()) setAddingProject(false);
              }}
              placeholder="Project name, Enter to add"
              className="mb-1 w-full rounded-md border border-border bg-surface px-2 py-1.5 text-xs text-foreground placeholder:text-muted focus:outline-none focus:ring-1 focus:ring-hblue-300"
            />
          )}

          {projects.length === 0 && !addingProject && (
            <p className="px-2 py-1 text-[11px] text-muted/70">
              No projects yet. Add one with the ＋ above.
            </p>
          )}

          {projects.map((p) => {
            const active = selection?.type === "project" && selection.projectId === p.id;
            return (
              <button
                key={p.id}
                onClick={() => setSelection({ type: "project", projectId: p.id, subView: "overview" })}
                className={`mb-0.5 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium transition-colors ${
                  active ? "bg-hblue-50 text-hblue-700" : "text-foreground/80 hover:bg-surface"
                }`}
              >
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: p.color }}
                />
                <span className="truncate">{p.name}</span>
              </button>
            );
          })}
        </nav>

      </div>

      {/* ─── Content area ─── */}
      <div className="flex flex-1 flex-col overflow-hidden">
        {creating ? (
          <CreatePageForm
            projects={projects}
            newTitle={newTitle}
            setNewTitle={setNewTitle}
            newProjectId={newProjectId}
            setNewProjectId={setNewProjectId}
            onCreate={handleCreatePage}
            onCancel={() => {
              setCreating(false);
              setNewTitle("");
            }}
          />
        ) : selection?.type === "trash" ? (
          <TrashView
            trashedPages={trashedPages}
            projectMap={projectMap}
            onRestore={handleRestorePage}
            onPermanentDelete={handlePermanentDeletePage}
            onEmptyTrash={handleEmptyTrash}
          />
        ) : selection?.type === "page" && selectedPage ? (
          <PageView
            page={selectedPage}
            projectMap={projectMap}
            editing={editing}
            editTitle={editTitle}
            editContent={editContent}
            setEditTitle={setEditTitle}
            setEditContent={setEditContent}
            onStartEdit={startEditPage}
            onSave={handleSavePage}
            onCancelEdit={() => setEditing(false)}
            user={{ name: user.name, email: user.email }}
          />
        ) : selection?.type === "overview" ? (
          <OverviewContent
            tasks={tasks}
            projects={projects}
            members={members}
            onTaskClick={handleTaskClick}
            onCreateTask={handleCreateTask}
            onQuickStateChange={handleQuickStateChange}
            onQuickUpdate={handleQuickUpdate}
            onReschedule={handleReschedule}
          />
        ) : selection?.type === "todos" ? (
          <ToDosContent
            tasks={tasks}
            projects={projects}
            members={members}
            currentMemberId={currentMemberId}
            onTaskClick={handleTaskClick}
            onCreateTask={handleCreateTask}
            onQuickStateChange={handleQuickStateChange}
            onQuickUpdate={handleQuickUpdate}
          />
        ) : selection?.type === "project" && currentProject ? (
          <ProjectContentView
            project={currentProject}
            subView={selection.subView}
            tasks={tasksForProject(currentProject.id)}
            allTasks={tasks}
            projects={projects}
            members={members}
            pages={pagesForProject(currentProject.id)}
            onTaskClick={handleTaskClick}
            onCreateTask={handleCreateTask}
            onQuickStateChange={handleQuickStateChange}
            onQuickUpdate={handleQuickUpdate}
            onReschedule={handleReschedule}
            onPageSelect={(pageId) => {
              setSelection({ type: "page", pageId });
              setEditing(false);
            }}
            onUpdateLeads={async (leads: string[]) => {
              await store.updateProject(currentProject.id, { leads });
              await loadRefData();
            }}
            onUpdateProject={async (patch) => {
              await store.updateProject(currentProject.id, patch);
              await loadRefData();
            }}
            onDeleteProject={async () => {
              await store.deleteProject(currentProject.id);
              setProjects((prev) => prev.filter((p) => p.id !== currentProject.id));
              setSelection({ type: "overview" });
              await loadRefData();
            }}
            onSubViewChange={(sub) =>
              setSelection({ type: "project", projectId: currentProject.id, subView: sub })
            }
            onCreatePage={() => {
              setNewProjectId(currentProject.id);
              setCreating(true);
            }}
          />
        ) : selection?.type === "newsletters" ? (
          <NewslettersContent newsletters={newsletters} onRefresh={loadRefData} user={user} />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center text-center">
            <BookOpen className="mb-3 h-12 w-12 text-muted/20" />
            <h3 className="text-base font-semibold text-foreground">
              Workspace
            </h3>
            <p className="mt-1 max-w-sm text-sm text-muted">
              Select a project or page from the sidebar.
            </p>
          </div>
        )}
      </div>

      {/* Task modal */}
      {showModal && (
        <TaskModal
          task={modalTask}
          projects={projects}
          members={members}
          defaultAssignees={createAssignees}
          onSave={handleSaveTask}
          onDelete={handleDeleteTask}
          onClose={() => {
            setShowModal(false);
            setModalTask(null);
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sidebar sub-item (Overview, Work Items, Pages)
// ---------------------------------------------------------------------------

function SidebarSubItem({
  icon,
  label,
  count,
  active,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  count?: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors ${
        active
          ? "bg-hblue-50 font-medium text-hblue-700"
          : "text-foreground/70 hover:bg-surface"
      }`}
    >
      <span className={active ? "text-hblue-500" : "text-muted/50"}>
        {icon}
      </span>
      <span className="truncate">{label}</span>
      {count !== undefined && (
        <span className="ml-auto text-[10px] text-muted">{count}</span>
      )}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Sidebar page item
// ---------------------------------------------------------------------------

function SidebarPageItem({
  page,
  active,
  onClick,
  menuOpen,
  onMenuToggle,
  onDelete,
  menuRef,
  editors,
}: {
  page: WikiPage;
  active: boolean;
  onClick: () => void;
  menuOpen: boolean;
  onMenuToggle: () => void;
  onDelete: () => void;
  menuRef?: React.RefObject<HTMLDivElement | null>;
  editors?: import("@/lib/use-presence").PresenceUser[];
}) {
  return (
    <div className="group relative">
      <button
        onClick={onClick}
        className={`flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors ${
          active
            ? "bg-hblue-50 font-medium text-hblue-700"
            : "text-foreground/70 hover:bg-surface"
        }`}
      >
        <FileText
          className={`h-3 w-3 shrink-0 ${active ? "text-hblue-500" : "text-muted/40"}`}
        />
        <span className="flex-1 truncate">{page.title}</span>
        {editors && editors.length > 0 && <PresenceDots editors={editors} />}
      </button>
      <button
        onClick={(e) => {
          e.stopPropagation();
          onMenuToggle();
        }}
        className={`absolute right-1 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted/40 transition-opacity hover:bg-surface hover:text-foreground ${
          menuOpen ? "opacity-100" : "opacity-0 group-hover:opacity-100"
        }`}
      >
        <MoreHorizontal className="h-3 w-3" />
      </button>
      {menuOpen && (
        <div
          ref={menuRef}
          className="absolute right-0 top-full z-20 mt-0.5 w-36 rounded-md border border-border bg-surface py-1 shadow-lg"
        >
          <button
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-danger hover:bg-danger-light"
          >
            <Trash2 className="h-3 w-3" />
            Move to Trash
          </button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Project content (Overview / Work Items / Pages)
// ---------------------------------------------------------------------------

function ProjectContentView({
  project,
  subView,
  tasks,
  allTasks,
  projects,
  members,
  pages,
  onTaskClick,
  onCreateTask,
  onQuickStateChange,
  onQuickUpdate,
  onReschedule,
  onUpdateLeads,
  onUpdateProject,
  onDeleteProject,
  onSubViewChange,
  onPageSelect,
  onCreatePage,
}: {
  project: PMProject;
  subView: ProjectSubView;
  tasks: PMTask[];
  allTasks: PMTask[];
  projects: PMProject[];
  members: PMMember[];
  pages: WikiPage[];
  onTaskClick: (task: PMTask) => void;
  onCreateTask: () => void;
  onQuickStateChange: (taskId: string, stateGroup: TaskStateGroup) => void;
  onQuickUpdate: (taskId: string, data: Partial<PMTask>) => void;
  onReschedule: (taskId: string, startDate: string, targetDate: string) => void;
  onUpdateLeads: (leads: string[]) => void;
  onUpdateProject: (patch: { name?: string; color?: string }) => void;
  onDeleteProject: () => void;
  onSubViewChange: (sub: ProjectSubView) => void;
  onPageSelect: (pageId: string) => void;
  onCreatePage: () => void;
}) {
  const [taskView, setTaskView] = useState<"board" | "gantt">("board");
  const [leadPickerOpen, setLeadPickerOpen] = useState(false);
  const [editingProject, setEditingProject] = useState(false);
  const [editName, setEditName] = useState(project.name);
  const PROJECT_PALETTE = ["#0ea5e9", "#22c55e", "#a855f7", "#f59e0b", "#ef4444", "#14b8a6", "#ec4899", "#6366f1"];

  // Project overview
  if (subView === "calendar") {
    return (
      <div className="flex h-full flex-col">
        <div className="flex items-center gap-2 border-b border-border bg-surface px-3 py-2">
          <button
            onClick={() => onSubViewChange("overview")}
            className="text-xs text-muted transition-colors hover:text-foreground"
          >
            ← {project.name}
          </button>
          <span className="text-sm font-semibold text-foreground">Calendar</span>
        </div>
        <div className="min-h-0 flex-1">
          <ContentCalendarView projectId={project.id} projectName={project.name} />
        </div>
      </div>
    );
  }

  if (subView === "overview") {
    const completed = tasks.filter((t) => t.stateGroup === "completed").length;
    const inProgress = tasks.filter((t) => t.stateGroup === "started").length;
    const todo = tasks.filter((t) => t.stateGroup === "unstarted").length;
    const backlog = tasks.filter((t) => t.stateGroup === "backlog").length;

    return (
      <div className="flex-1 overflow-y-auto p-8">
        <div className="mx-auto max-w-5xl">
          {/* Header */}
          <div className="mb-6 flex items-center gap-3">
            <span
              className="flex h-10 w-10 items-center justify-center rounded-lg text-sm font-bold text-white"
              style={{ backgroundColor: project.color }}
            >
              {project.identifier}
            </span>
            <div>
              {editingProject ? (
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    value={editName}
                    autoFocus
                    onChange={(e) => setEditName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        if (editName.trim() && editName.trim() !== project.name) {
                          onUpdateProject({ name: editName.trim() });
                        }
                        setEditingProject(false);
                      } else if (e.key === "Escape") {
                        setEditName(project.name);
                        setEditingProject(false);
                      }
                    }}
                    className="rounded-md border border-border bg-surface px-2 py-1 text-lg font-bold text-foreground focus:outline-none focus:ring-1 focus:ring-hblue-300"
                  />
                  <div className="flex items-center gap-1">
                    {PROJECT_PALETTE.map((c) => (
                      <button
                        key={c}
                        onClick={() => onUpdateProject({ color: c })}
                        style={{ backgroundColor: c }}
                        title="Set color"
                        className={`h-5 w-5 rounded-full transition-transform hover:scale-110 ${
                          project.color === c ? "ring-2 ring-offset-1 ring-foreground/40" : ""
                        }`}
                      />
                    ))}
                  </div>
                  <button
                    onClick={() => {
                      if (editName.trim() && editName.trim() !== project.name) {
                        onUpdateProject({ name: editName.trim() });
                      }
                      setEditingProject(false);
                    }}
                    className="hud-btn hud-btn--primary px-2.5 py-1 text-xs"
                  >
                    Save
                  </button>
                  <button
                    onClick={() => {
                      setEditName(project.name);
                      setEditingProject(false);
                    }}
                    className="hud-btn hud-btn--secondary px-2.5 py-1 text-xs"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <div className="group/name flex items-center gap-1.5">
                  <h1 className="text-lg font-bold text-foreground">{project.name}</h1>
                  <button
                    onClick={() => {
                      setEditName(project.name);
                      setEditingProject(true);
                    }}
                    title="Edit project"
                    className="rounded p-1 text-muted opacity-0 transition-opacity hover:bg-surface hover:text-foreground group-hover/name:opacity-100"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    onClick={() => {
                      if (
                        confirm(
                          `Delete project "${project.name}"? This also deletes its tasks and pages. This can't be undone.`
                        )
                      ) {
                        onDeleteProject();
                      }
                    }}
                    title="Delete project"
                    className="rounded p-1 text-muted opacity-0 transition-opacity hover:bg-danger-light hover:text-danger group-hover/name:opacity-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
              <div className="relative mt-0.5 flex flex-wrap items-center gap-1.5">
                {project.leads && project.leads.length > 0 ? (
                  project.leads.map((leadId) => {
                    const member = members.find((m) => m.id === leadId);
                    if (!member) return <span key={leadId} className="text-xs text-muted">{leadId}</span>;
                    return (
                      <span key={leadId} className="group/lead flex items-center gap-1 rounded-full bg-surface-alt px-2 py-0.5 text-xs text-muted">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={memberAvatar(member, 16)} alt="" className="h-4 w-4 rounded-full" />
                        {member.name}
                        <button
                          onClick={() => onUpdateLeads(project.leads.filter((id) => id !== leadId))}
                          className="ml-0.5 hidden rounded-full p-0.5 text-muted hover:bg-surface-hover hover:text-foreground group-hover/lead:inline-flex"
                          title="Remove lead"
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      </span>
                    );
                  })
                ) : (
                  <span className="text-xs text-muted">No leads assigned</span>
                )}
                <button
                  onClick={() => setLeadPickerOpen(!leadPickerOpen)}
                  className="flex h-5 w-5 items-center justify-center rounded-full border border-dashed border-border-light text-muted transition-colors hover:border-hblue-400 hover:text-hblue-500"
                  title="Add lead"
                >
                  <Plus className="h-3 w-3" />
                </button>

                {/* Lead picker dropdown */}
                {leadPickerOpen && (
                  <div className="absolute left-0 top-full z-30 mt-1 w-56 rounded-lg border border-border bg-surface py-1 shadow-lg">
                    {members.filter((m) => !project.leads?.includes(m.id)).length === 0 ? (
                      <div className="px-3 py-2 text-xs text-muted">All members are already leads</div>
                    ) : (
                      members
                        .filter((m) => !project.leads?.includes(m.id))
                        .map((member) => (
                          <button
                            key={member.id}
                            onClick={() => {
                              onUpdateLeads([...(project.leads || []), member.id]);
                              setLeadPickerOpen(false);
                            }}
                            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs transition-colors hover:bg-surface-alt"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={memberAvatar(member, 20)} alt="" className="h-5 w-5 rounded-full" />
                            <span className="text-foreground">{member.name}</span>
                            <span className="ml-auto text-[10px] text-muted">{member.email}</span>
                          </button>
                        ))
                    )}
                  </div>
                )}
              </div>
            </div>
            <button
              onClick={() => onSubViewChange("calendar")}
              className="ml-auto flex items-center gap-1.5 rounded-lg border border-border-light px-3 py-1.5 text-xs font-medium text-muted transition-colors hover:bg-surface-alt hover:text-foreground"
              title="Open this project's content calendar"
            >
              <CalendarRange className="h-4 w-4" />
              Calendar
            </button>
          </div>

          {/* Stats */}
          <div className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="Total" value={tasks.length} color={project.color} />
            <StatCard label="In Progress" value={inProgress} color="#3b82f6" />
            <StatCard label="To Do" value={todo} color="#f59e0b" />
            <StatCard label="Done" value={completed} color="#22c55e" />
          </div>

          {/* Pages */}
          {pages.length > 0 && (
            <div className="mb-8">
              <h2 className="mb-3 text-sm font-semibold text-foreground">
                Pages
              </h2>
              <div className="grid gap-2 sm:grid-cols-2">
                {pages.map((page) => (
                  <button
                    key={page.id}
                    onClick={() => onPageSelect(page.id)}
                    className="flex items-center gap-2 rounded-lg border border-border bg-surface px-4 py-3 text-left text-xs transition-colors hover:bg-surface-alt"
                  >
                    <FileText className="h-4 w-4 shrink-0 text-muted" />
                    <div>
                      <div className="font-medium text-foreground">
                        {page.title}
                      </div>
                      <div className="mt-0.5 text-[10px] text-muted">
                        Updated{" "}
                        {new Date(page.updatedAt).toLocaleDateString()}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Recent tasks */}
          {tasks.length > 0 && (
            <div>
              <h2 className="mb-3 text-sm font-semibold text-foreground">
                Recent Work Items
              </h2>
              <div className="space-y-1">
                {tasks.slice(0, 8).map((task) => (
                  <button
                    key={task.id}
                    onClick={() => onTaskClick(task)}
                    className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-surface-alt"
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${
                        task.stateGroup === "completed"
                          ? "bg-green-500"
                          : task.stateGroup === "started"
                            ? "bg-hblue-500"
                            : task.stateGroup === "unstarted"
                              ? "bg-amber-500"
                              : "bg-neutral-400"
                      }`}
                    />
                    <span className="flex-1 truncate text-foreground">
                      {task.name}
                    </span>
                    <span className="text-[10px] text-muted">
                      {task.stateName}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Work items view
  if (subView === "tasks") {
    const taskViewToggle = (
      <div className="flex items-center gap-0.5 rounded-lg border border-border-light bg-surface-alt p-0.5">
        <button
          onClick={() => setTaskView("board")}
          className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
            taskView === "board"
              ? "bg-surface text-foreground shadow-sm"
              : "text-muted hover:text-foreground"
          }`}
        >
          Table
        </button>
        <button
          onClick={() => setTaskView("gantt")}
          className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
            taskView === "gantt"
              ? "bg-surface text-foreground shadow-sm"
              : "text-muted hover:text-foreground"
          }`}
        >
          Timeline
        </button>
      </div>
    );

    return (
      <div className="flex flex-1 flex-col overflow-hidden">
        {/* The view toggle lives inside each view's own toolbar (left of the
            +Task button), so there's no separate header bar */}
        <div className="flex-1 overflow-hidden">
          {taskView === "board" ? (
            <TaskBoard
              tasks={tasks}
              projects={projects}
              members={members}
              onTaskClick={onTaskClick}
              onCreateTask={onCreateTask}
              onQuickStateChange={onQuickStateChange}
              onQuickUpdate={onQuickUpdate}
              viewToggle={taskViewToggle}
            />
          ) : (
            <GanttChart
              tasks={tasks}
              projects={projects}
              onTaskClick={onTaskClick}
              onTaskReschedule={onReschedule}
              onCreateTask={onCreateTask}
              viewToggle={taskViewToggle}
            />
          )}
        </div>
      </div>
    );
  }

  // Pages view
  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <div className="flex items-center justify-between border-b border-border-light px-6 py-2.5">
        <div className="flex items-center gap-2">
          <span
            className="rounded px-1.5 py-0.5 text-[10px] font-bold text-white"
            style={{ backgroundColor: project.color }}
          >
            {project.identifier}
          </span>
          <span className="text-xs font-medium text-foreground">Pages</span>
          <span className="text-[10px] text-muted">{pages.length} pages</span>
        </div>
        <button
          onClick={onCreatePage}
          className="hud-btn hud-btn--primary flex items-center gap-1 px-2.5 py-1 text-xs"
        >
          <Plus className="h-3 w-3" />
          Page
        </button>
      </div>
      <div className="flex-1 overflow-y-auto p-6">
        {pages.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <FileText className="mb-3 h-10 w-10 text-muted/20" />
            <p className="text-sm text-muted">No pages in this project yet.</p>
            <button
              onClick={onCreatePage}
              className="mt-3 flex items-center gap-1 text-xs font-medium text-hblue-500 hover:text-hblue-600"
            >
              <Plus className="h-3 w-3" />
              Create one
            </button>
          </div>
        ) : (
          <div className="mx-auto grid max-w-5xl gap-2">
            {pages.map((page) => (
              <button
                key={page.id}
                onClick={() => onPageSelect(page.id)}
                className="flex items-center gap-3 rounded-lg border border-border bg-surface px-4 py-3 text-left text-xs transition-colors hover:bg-surface-alt"
              >
                <FileText className="h-4 w-4 shrink-0 text-muted" />
                <div className="flex-1">
                  <div className="font-medium text-foreground">{page.title}</div>
                  <div className="mt-0.5 text-[10px] text-muted">
                    Updated {new Date(page.updatedAt).toLocaleDateString()}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Stat card
// ---------------------------------------------------------------------------

function StatCard({
  label,
  value,
  color,
}: {
  label: string;
  value: number;
  color: string;
}) {
  return (
    <div className="rounded-lg border border-border bg-surface px-4 py-3">
      <div className="text-2xl font-bold" style={{ color }}>
        {value}
      </div>
      <div className="mt-0.5 text-[11px] text-muted">{label}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Overview - all tasks across all projects (table + gantt)
// ---------------------------------------------------------------------------

function OverviewContent({
  tasks,
  projects,
  members,
  onTaskClick,
  onCreateTask,
  onQuickStateChange,
  onQuickUpdate,
  onReschedule,
}: {
  tasks: PMTask[];
  projects: PMProject[];
  members: PMMember[];
  onTaskClick: (task: PMTask) => void;
  onCreateTask: () => void;
  onQuickStateChange: (taskId: string, stateGroup: TaskStateGroup) => void;
  onQuickUpdate: (taskId: string, data: Partial<PMTask>) => void;
  onReschedule: (taskId: string, startDate: string, targetDate: string) => void;
}) {
  const [tab, setTab] = useState<OverviewTab>("board");

  const viewToggle = (
    <div className="flex items-center gap-0.5 rounded-lg border border-border-light bg-surface-alt p-0.5">
      <button
        onClick={() => setTab("board")}
        className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
          tab === "board"
            ? "bg-surface text-foreground shadow-sm"
            : "text-muted hover:text-foreground"
        }`}
      >
        Table
      </button>
      <button
        onClick={() => setTab("gantt")}
        className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
          tab === "gantt"
            ? "bg-surface text-foreground shadow-sm"
            : "text-muted hover:text-foreground"
        }`}
      >
        Timeline
      </button>
    </div>
  );

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      {/* Content - the view toggle lives inside each view's own toolbar
          (left of the +Task button), so there's no separate header bar */}
      <div className="flex-1 overflow-hidden">
        {tab === "board" ? (
          <TaskBoard
            tasks={tasks}
            projects={projects}
            members={members}
            onTaskClick={onTaskClick}
            onCreateTask={onCreateTask}
            onQuickStateChange={onQuickStateChange}
            onQuickUpdate={onQuickUpdate}
            viewToggle={viewToggle}
          />
        ) : (
          <GanttChart
            tasks={tasks}
            projects={projects}
            onTaskClick={onTaskClick}
            onTaskReschedule={onReschedule}
            onCreateTask={onCreateTask}
            viewToggle={viewToggle}
          />
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// To-Dos - tasks for the signed-in user
// ---------------------------------------------------------------------------

function ToDosContent({
  tasks,
  projects,
  members,
  currentMemberId,
  onTaskClick,
  onCreateTask,
  onQuickStateChange,
  onQuickUpdate,
}: {
  tasks: PMTask[];
  projects: PMProject[];
  members: PMMember[];
  currentMemberId: string | null;
  onTaskClick: (task: PMTask) => void;
  onCreateTask: (opts?: { assignees?: string[] }) => void;
  onQuickStateChange: (taskId: string, stateGroup: TaskStateGroup) => void;
  onQuickUpdate: (taskId: string, data: Partial<PMTask>) => void;
}) {
  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const memberMap = new Map(members.map((m) => [m.id, m]));

  const [showDone, setShowDone] = useState(false);
  const [view, setView] = useState<"list" | "board">("list");

  // All tasks assigned to the signed-in user (not every task in the projects
  // they lead). Open work excludes completed/cancelled; the Done section adds
  // them back when "Show done" is on.
  const assignedAll = tasks.filter(
    (t) => !!currentMemberId && t.assignees.includes(currentMemberId)
  );

  const assignedToMe = assignedAll;

  const myTasks = assignedToMe.filter(
    (t) => t.stateGroup !== "completed" && t.stateGroup !== "cancelled"
  );
  const doneTasks = assignedToMe.filter(
    (t) => t.stateGroup === "completed" || t.stateGroup === "cancelled"
  );

  const today = new Date().toISOString().split("T")[0];
  const isOverdue = (t: PMTask) => !!t.targetDate && t.targetDate < today;
  // Overdue tasks live ONLY in the Overdue section - exclude them from the
  // state-based sections so nothing is listed twice.
  const overdue = myTasks.filter(isOverdue);
  const inProgress = myTasks.filter((t) => !isOverdue(t) && t.stateGroup === "started");
  const upcoming = myTasks.filter((t) => !isOverdue(t) && t.stateGroup === "unstarted");
  const backlog = myTasks.filter((t) => !isOverdue(t) && t.stateGroup === "backlog");

  const PRIORITY_ORDER: Record<string, number> = {
    urgent: 0,
    high: 1,
    medium: 2,
    low: 3,
    none: 4,
  };
  const sortByPriority = (a: PMTask, b: PMTask) =>
    (PRIORITY_ORDER[a.priority] ?? 4) - (PRIORITY_ORDER[b.priority] ?? 4);
  // Sort by due date, earliest first; tasks without a target date sort last.
  // targetDate is a YYYY-MM-DD string, so lexical comparison is chronological.
  const sortByDate = (a: PMTask, b: PMTask) => {
    if (!a.targetDate && !b.targetDate) return sortByPriority(a, b);
    if (!a.targetDate) return 1;
    if (!b.targetDate) return -1;
    return a.targetDate < b.targetDate ? -1 : a.targetDate > b.targetDate ? 1 : sortByPriority(a, b);
  };

  const sections = [
    { title: "Overdue", tasks: overdue.sort(sortByDate), color: "text-danger", dotColor: "bg-red-500", icon: <AlertTriangle className="h-3.5 w-3.5" /> },
    { title: "In Progress", tasks: inProgress.sort(sortByDate), color: "text-hblue-600", dotColor: "bg-hblue-500", icon: <Clock className="h-3.5 w-3.5" /> },
    { title: "To Do", tasks: upcoming.sort(sortByDate), color: "text-amber-600", dotColor: "bg-amber-500", icon: <CheckSquare className="h-3.5 w-3.5" /> },
    { title: "Backlog", tasks: backlog.sort(sortByPriority), color: "text-muted", dotColor: "bg-neutral-400", icon: <ListChecks className="h-3.5 w-3.5" /> },
    ...(showDone
      ? [{ title: "Done", tasks: doneTasks.sort(sortByPriority), color: "text-success", dotColor: "bg-green-500", icon: <CheckSquare className="h-3.5 w-3.5" /> }]
      : []),
  ].filter((s) => s.tasks.length > 0);

  const boardTasks = showDone ? assignedToMe : myTasks;

  const emptyState = (
    <div className="flex flex-col items-center justify-center py-20 text-center">
      <CheckSquare className="mb-3 h-10 w-10 text-muted/20" />
      <h3 className="text-sm font-semibold text-foreground">All clear!</h3>
      <p className="mt-1 max-w-sm text-xs text-muted">
        {!currentMemberId
          ? "Sign in to see your tasks."
          : "No open tasks assigned to you right now."}
      </p>
    </div>
  );

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      {/* Header */}
      <div className="mx-auto w-full max-w-6xl px-6">
        <div className="flex items-center justify-between border-b border-border-light py-3">
          <div className="flex items-center gap-3">
            <CheckSquare className="h-4 w-4 text-hblue-500" />
            <h2 className="text-sm font-semibold text-foreground">My Work</h2>
            <span className="rounded-full bg-hblue-50 px-2 py-0.5 text-[11px] font-medium text-hblue-700">
              {myTasks.length} items
            </span>
          </div>
          <div className="flex items-center gap-3">
            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted">
              <input
                type="checkbox"
                checked={showDone}
                onChange={(e) => setShowDone(e.target.checked)}
                className="accent-hblue-500"
              />
              Show done
            </label>
            {/* List / Board view toggle */}
            <div className="flex items-center gap-0.5 rounded-lg border border-border-light bg-surface-alt p-0.5">
              <button
                onClick={() => setView("list")}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  view === "list"
                    ? "bg-surface text-foreground shadow-sm"
                    : "text-muted hover:text-foreground"
                }`}
              >
                List
              </button>
              <button
                onClick={() => setView("board")}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  view === "board"
                    ? "bg-surface text-foreground shadow-sm"
                    : "text-muted hover:text-foreground"
                }`}
              >
                Board
              </button>
            </div>
            {currentMemberId && memberMap.get(currentMemberId) && (
              <span className="text-xs text-muted">
                {memberMap.get(currentMemberId)!.name}
              </span>
            )}
            {/* Create a task pre-assigned to the signed-in user */}
            <button
              onClick={() =>
                onCreateTask({
                  assignees: currentMemberId ? [currentMemberId] : [],
                })
              }
              className="hud-btn hud-btn--primary flex items-center gap-1 px-2.5 py-1 text-xs"
            >
              <Plus className="h-3 w-3" />
              Task
            </button>
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto">
        {view === "board" ? (
          boardTasks.length === 0 ? (
            emptyState
          ) : (
            <div className="mx-auto h-full w-full max-w-6xl">
              <MyWorkBoard
                tasks={boardTasks}
                showDone={showDone}
                projectMap={projectMap}
                memberMap={memberMap}
                today={today}
                onTaskClick={onTaskClick}
                onQuickStateChange={onQuickStateChange}
              />
            </div>
          )
        ) : sections.length === 0 ? (
          emptyState
        ) : (
          <div className="mx-auto w-full max-w-6xl divide-y divide-border-light px-6">
            {sections.map((section) => (
              <div key={section.title} className="py-4">
                <div className={`mb-3 flex items-center gap-2 text-sm font-semibold ${section.color}`}>
                  {section.icon}
                  {section.title}
                  <span className="rounded-full bg-surface-alt px-1.5 py-0.5 text-[11px] font-medium text-muted">
                    {section.tasks.length}
                  </span>
                </div>
                <div className="space-y-1">
                  {section.tasks.map((task) => {
                    const project = projectMap.get(task.projectId);
                    return (
                      <div key={task.id}>
                      <button
                        onClick={() => onTaskClick(task)}
                        className="group flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left text-sm transition-colors hover:bg-surface-alt"
                      >
                        {/* State toggle */}
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            const next =
                              task.stateGroup === "unstarted"
                                ? "started"
                                : task.stateGroup === "started"
                                  ? "completed"
                                  : task.stateGroup === "backlog"
                                    ? "unstarted"
                                    : task.stateGroup;
                            onQuickStateChange(task.id, next as TaskStateGroup);
                          }}
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                            task.stateGroup === "started"
                              ? "border-hblue-400 bg-hblue-50 text-hblue-500"
                              : "border-border-light text-transparent hover:border-hblue-400 hover:text-hblue-300"
                          }`}
                          title="Advance state"
                        >
                          {task.stateGroup === "started" && (
                            <Clock className="h-2.5 w-2.5" />
                          )}
                        </button>

                        {/* Task info */}
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          <span className="truncate text-foreground">
                            {task.name}
                          </span>
                        </div>

                        {/* Assignee avatars */}
                        {task.assignees.length > 0 && (
                          <div className="flex shrink-0 -space-x-1.5">
                            {task.assignees.slice(0, 3).map((aid) => {
                              const member = memberMap.get(aid);
                              if (!member) return null;
                              return (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  key={aid}
                                  src={memberAvatar(member, 20)}
                                  alt={member.name}
                                  title={member.name}
                                  className="h-5 w-5 rounded-full border border-surface"
                                />
                              );
                            })}
                            {task.assignees.length > 3 && (
                              <span className="flex h-5 w-5 items-center justify-center rounded-full border border-surface bg-surface-alt text-[9px] font-medium text-muted">
                                +{task.assignees.length - 3}
                              </span>
                            )}
                          </div>
                        )}

                        {/* Project badge */}
                        {project && (
                          <span
                            className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-bold text-white"
                            style={{ backgroundColor: project.color }}
                          >
                            {project.identifier}
                          </span>
                        )}

                        {/* Priority */}
                        <span
                          className={`shrink-0 text-xs font-medium ${
                            task.priority === "urgent"
                              ? "text-red-500"
                              : task.priority === "high"
                                ? "text-orange-500"
                                : task.priority === "medium"
                                  ? "text-amber-500"
                                  : "text-muted"
                          }`}
                        >
                          {task.priority !== "none" && task.priority}
                        </span>

                        {/* Due date */}
                        {task.targetDate && (
                          <span
                            className={`flex shrink-0 items-center gap-1 text-xs ${
                              task.targetDate < today
                                ? "font-semibold text-danger"
                                : "text-muted"
                            }`}
                          >
                            <Calendar className="h-3 w-3" />
                            {new Date(task.targetDate + "T00:00:00").toLocaleDateString(undefined, {
                              month: "short",
                              day: "numeric",
                            })}
                          </span>
                        )}

                      </button>
                      {task.links && task.links.length > 0 && (
                        <div className="-mt-1 pb-1.5 pl-10">
                          <TaskLinks links={task.links} />
                        </div>
                      )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// My Work - kanban board (drag a card to a column to change its status)
// ---------------------------------------------------------------------------

function MyWorkBoard({
  tasks,
  showDone,
  projectMap,
  memberMap,
  today,
  onTaskClick,
  onQuickStateChange,
}: {
  tasks: PMTask[];
  showDone: boolean;
  projectMap: Map<string, PMProject>;
  memberMap: Map<string, PMMember>;
  today: string;
  onTaskClick: (task: PMTask) => void;
  onQuickStateChange: (taskId: string, stateGroup: TaskStateGroup) => void;
}) {
  // Cancelled tasks share the "Done" column for display.
  const colFor = (sg: TaskStateGroup): string => (sg === "cancelled" ? "completed" : sg);

  const columns = [
    { id: "backlog", name: "Backlog", color: "text-muted", dot: "bg-neutral-400" },
    { id: "unstarted", name: "To Do", color: "text-amber-600", dot: "bg-amber-500" },
    { id: "started", name: "In Progress", color: "text-hblue-600", dot: "bg-hblue-500" },
    ...(showDone
      ? [{ id: "completed", name: "Done", color: "text-success", dot: "bg-green-500" }]
      : []),
  ];

  const toItems = (ts: PMTask[]) =>
    ts.map((t) => ({ id: t.id, name: t.name, column: colFor(t.stateGroup) }));

  const [data, setData] = useState(() => toItems(tasks));

  // Re-sync local board state whenever the underlying tasks change (realtime
  // updates, a status change persisted elsewhere, or "Show done" toggled).
  const sig = tasks.map((t) => `${t.id}:${t.stateGroup}`).join("|");
  useEffect(() => {
    setData(toItems(tasks));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, showDone]);

  const dataRef = useRef(data);
  dataRef.current = data;

  const taskMap = new Map(tasks.map((t) => [t.id, t]));

  // After a drop, persist any card whose column no longer matches its task state.
  const persistMoves = () => {
    for (const item of dataRef.current) {
      const task = taskMap.get(item.id);
      if (task && colFor(task.stateGroup) !== item.column) {
        onQuickStateChange(item.id, item.column as TaskStateGroup);
      }
    }
  };

  return (
    <div className="h-full p-4">
      <KanbanProvider
        columns={columns}
        data={data}
        onDataChange={setData}
        onDragEnd={persistMoves}
        className="size-full auto-cols-fr grid-flow-col"
      >
        {(column) => (
          <KanbanBoard id={column.id} key={column.id}>
            <KanbanHeader className={`flex items-center gap-2 ${column.color}`}>
              <span className={`h-2 w-2 rounded-full ${column.dot}`} />
              {column.name}
              <span className="ml-auto rounded-full bg-surface-alt px-1.5 py-0.5 text-[10px] font-medium text-muted">
                {data.filter((d) => d.column === column.id).length}
              </span>
            </KanbanHeader>
            <KanbanCards id={column.id}>
              {(item) => {
                const task = taskMap.get(item.id);
                if (!task) return null;
                const project = projectMap.get(task.projectId);
                const done =
                  task.stateGroup === "completed" || task.stateGroup === "cancelled";
                const overdue = !!task.targetDate && task.targetDate < today && !done;
                return (
                  <KanbanCard key={item.id} {...item}>
                    <div
                      onClick={() => onTaskClick(task)}
                      className="flex flex-col gap-1.5"
                    >
                      <span
                        className={`text-xs font-medium ${
                          done ? "text-muted line-through" : "text-foreground"
                        }`}
                      >
                        {task.name}
                      </span>
                      <TaskLinks links={task.links} />
                      <div className="flex flex-wrap items-center gap-1.5">
                        {project && (
                          <span
                            className="rounded px-1.5 py-0.5 text-[10px] font-bold text-white"
                            style={{ backgroundColor: project.color }}
                          >
                            {project.identifier}
                          </span>
                        )}
                        {task.priority !== "none" && (
                          <span
                            className={`text-[10px] font-medium ${
                              task.priority === "urgent"
                                ? "text-red-500"
                                : task.priority === "high"
                                  ? "text-orange-500"
                                  : task.priority === "medium"
                                    ? "text-amber-500"
                                    : "text-muted"
                            }`}
                          >
                            {task.priority}
                          </span>
                        )}
                        {task.targetDate && (
                          <span
                            className={`flex items-center gap-1 text-[10px] ${
                              overdue ? "font-semibold text-danger" : "text-muted"
                            }`}
                          >
                            <Calendar className="h-2.5 w-2.5" />
                            {new Date(task.targetDate + "T00:00:00").toLocaleDateString(
                              undefined,
                              { month: "short", day: "numeric" }
                            )}
                          </span>
                        )}
                        {task.assignees.length > 0 && (
                          <div className="ml-auto flex -space-x-1.5">
                            {task.assignees.slice(0, 3).map((aid) => {
                              const member = memberMap.get(aid);
                              if (!member) return null;
                              return (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  key={aid}
                                  src={memberAvatar(member, 18)}
                                  alt={member.name}
                                  title={member.name}
                                  className="h-[18px] w-[18px] rounded-full border border-surface"
                                />
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  </KanbanCard>
                );
              }}
            </KanbanCards>
          </KanbanBoard>
        )}
      </KanbanProvider>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page viewer / editor
// ---------------------------------------------------------------------------

function PageView({
  page,
  projectMap,
  editing,
  editTitle,
  editContent,
  setEditTitle,
  setEditContent,
  onStartEdit,
  onSave,
  onCancelEdit,
  user,
}: {
  page: WikiPage;
  projectMap: Map<string, PMProject>;
  editing: boolean;
  editTitle: string;
  editContent: string;
  setEditTitle: (v: string) => void;
  setEditContent: (v: string) => void;
  onStartEdit: () => void;
  onSave: () => void;
  onCancelEdit: () => void;
  user: { name: string; email: string };
}) {
  const proj = page.projectId ? projectMap.get(page.projectId) : null;

  return (
    <>
      <div className="flex items-center justify-between border-b border-border-light px-8 py-2.5">
        <div className="flex items-center gap-2 text-xs text-muted">
          {proj && (
            <>
              <span
                className="rounded px-1.5 py-0.5 text-[10px] font-semibold"
                style={{
                  backgroundColor: proj.color + "15",
                  color: proj.color,
                }}
              >
                {proj.name}
              </span>
              <ChevronRight className="h-3 w-3 text-muted/40" />
            </>
          )}
          <span className="font-medium text-foreground">{page.title}</span>
        </div>
        <div className="flex items-center gap-1.5">
          {editing ? (
            <>
              <button
                onClick={onSave}
                className="flex items-center gap-1 rounded-md bg-success px-3 py-1 text-xs font-medium text-white hover:bg-success/90"
              >
                <Save className="h-3 w-3" />
                Save
              </button>
              <button
                onClick={onCancelEdit}
                className="rounded-md px-2 py-1 text-xs text-muted hover:bg-surface-alt hover:text-foreground"
              >
                Cancel
              </button>
            </>
          ) : (
            <button
              onClick={onStartEdit}
              className="flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium text-muted hover:bg-surface-alt hover:text-foreground"
            >
              <Pencil className="h-3 w-3" />
              Edit
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        {editing ? (
          <div className="mx-auto flex h-full max-w-3xl flex-col px-12 py-6">
            <div className="flex h-full flex-col overflow-hidden rounded-lg border border-border-light bg-surface">
              <div className="border-b border-border-light px-5 py-3">
                <input
                  type="text"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full bg-transparent text-lg font-semibold text-foreground focus:outline-none"
                  placeholder="Page title..."
                />
              </div>
              <TiptapCollabEditor
                docId={`wiki-tt-${page.id}`}
                fieldName="content"
                initialValue={editContent}
                user={user}
                onChange={setEditContent}
                placeholder="Write something..."
                className="flex-1"
              />
            </div>
          </div>
        ) : (
          <article className="wiki-content mx-auto max-w-3xl px-8 py-6">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>
              {page.content}
            </ReactMarkdown>
          </article>
        )}
      </div>

      <div className="border-t border-border-light px-8 py-1.5 text-[10px] text-muted">
        Last updated: {new Date(page.updatedAt).toLocaleString()} · Created:{" "}
        {new Date(page.createdAt).toLocaleString()}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Create page form
// ---------------------------------------------------------------------------

function CreatePageForm({
  projects,
  newTitle,
  setNewTitle,
  newProjectId,
  setNewProjectId,
  onCreate,
  onCancel,
}: {
  projects: PMProject[];
  newTitle: string;
  setNewTitle: (v: string) => void;
  newProjectId: string | null;
  setNewProjectId: (v: string | null) => void;
  onCreate: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="flex flex-1 items-center justify-center">
      <div className="w-full max-w-md space-y-4 rounded-lg border border-border bg-surface p-6">
        <h2 className="text-lg font-semibold text-foreground">New Page</h2>
        <div>
          <label className="mb-1 block text-xs font-medium text-muted">
            Title
          </label>
          <input
            type="text"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="Page title..."
            className="w-full rounded-md border border-border bg-surface-alt px-3 py-2 text-sm text-foreground placeholder:text-muted focus:border-ring focus:outline-none"
            autoFocus
            onKeyDown={(e) => e.key === "Enter" && onCreate()}
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-muted">
            Project (optional)
          </label>
          <select
            value={newProjectId || ""}
            onChange={(e) => setNewProjectId(e.target.value || null)}
            className="w-full rounded-md border border-border bg-surface-alt px-3 py-2 text-sm text-foreground focus:border-ring focus:outline-none"
          >
            <option value="">Organization-wide (global)</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.identifier} — {p.name}
              </option>
            ))}
          </select>
        </div>
        <div className="flex gap-2">
          <button
            onClick={onCreate}
            disabled={!newTitle.trim()}
            className="hud-btn hud-btn--primary flex items-center gap-1 px-3 py-1.5 text-sm"
          >
            <Plus className="h-3.5 w-3.5" />
            Create
          </button>
          <button
            onClick={onCancel}
            className="rounded-md px-3 py-1.5 text-sm font-medium text-muted hover:bg-surface-alt hover:text-foreground"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Trash view
// ---------------------------------------------------------------------------

function TrashView({
  trashedPages,
  projectMap,
  onRestore,
  onPermanentDelete,
  onEmptyTrash,
}: {
  trashedPages: WikiPage[];
  projectMap: Map<string, PMProject>;
  onRestore: (id: string) => void;
  onPermanentDelete: (id: string) => void;
  onEmptyTrash: () => void;
}) {
  return (
    <div className="flex flex-1 flex-col">
      <div className="flex items-center justify-between border-b border-border-light px-8 py-3">
        <div className="flex items-center gap-2">
          <Trash className="h-4 w-4 text-muted" />
          <h2 className="text-sm font-semibold text-foreground">Trash</h2>
          <span className="text-xs text-muted">
            {trashedPages.length} page{trashedPages.length !== 1 ? "s" : ""}
          </span>
        </div>
        {trashedPages.length > 0 && (
          <button
            onClick={onEmptyTrash}
            className="flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium text-danger hover:bg-danger-light"
          >
            <Trash2 className="h-3 w-3" />
            Empty Trash
          </button>
        )}
      </div>
      <div className="flex-1 overflow-y-auto">
        {trashedPages.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <Trash className="mb-3 h-10 w-10 text-muted/20" />
            <p className="text-sm text-muted">Trash is empty</p>
          </div>
        ) : (
          <div className="divide-y divide-border-light">
            {trashedPages.map((page) => {
              const proj = page.projectId
                ? projectMap.get(page.projectId)
                : null;
              return (
                <div
                  key={page.id}
                  className="flex items-center justify-between px-8 py-3 hover:bg-surface-alt/50"
                >
                  <div className="flex items-center gap-3">
                    <FileText className="h-4 w-4 shrink-0 text-muted/40" />
                    <div>
                      <div className="text-sm font-medium text-foreground">
                        {page.title}
                      </div>
                      <div className="flex items-center gap-2 text-[10px] text-muted">
                        {proj && (
                          <span
                            className="rounded px-1 py-0.5 font-semibold"
                            style={{
                              backgroundColor: proj.color + "15",
                              color: proj.color,
                            }}
                          >
                            {proj.name}
                          </span>
                        )}
                        <span>
                          Deleted{" "}
                          {page.deletedAt
                            ? new Date(page.deletedAt).toLocaleDateString()
                            : ""}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => onRestore(page.id)}
                      className="flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-muted hover:bg-surface hover:text-foreground"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Restore
                    </button>
                    <button
                      onClick={() => onPermanentDelete(page.id)}
                      className="flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-muted hover:bg-danger-light hover:text-danger"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Newsletters content (workspace view)
// ---------------------------------------------------------------------------

const NL_STATUS_STYLES: Record<string, { label: string; color: string; bg: string }> = {
  draft: { label: "Draft", color: "text-amber-600", bg: "bg-amber-50" },
  review: { label: "Review", color: "text-hblue-600", bg: "bg-hblue-50" },
  sent: { label: "Sent", color: "text-success", bg: "bg-success-light" },
};

function NewslettersContent({
  newsletters,
  onRefresh,
  user,
}: {
  newsletters: Newsletter[];
  onRefresh: () => Promise<void>;
  user: { name: string; email: string };
}) {
  const handleCreate = async () => {
    await store.createNewsletter({
      subject: "Untitled Newsletter",
      preheader: "",
      createdBy: user.email,
    });
    await onRefresh();
  };

  const handleDelete = async (id: string) => {
    await store.deleteNewsletter(id);
    await onRefresh();
  };

  return (
    <div className="flex flex-1 flex-col overflow-y-auto">
      <div className="flex items-center justify-between border-b border-border-light px-8 py-3">
        <h2 className="text-sm font-bold text-foreground">Newsletters</h2>
        <button
          onClick={handleCreate}
          className="hud-btn hud-btn--primary flex items-center gap-1.5 px-3 py-1.5 text-xs"
        >
          <Plus className="h-3.5 w-3.5" />
          New Newsletter
        </button>
      </div>
      <div className="flex-1 p-6">
        {newsletters.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <Newspaper className="mb-3 h-10 w-10 text-muted/20" />
            <h3 className="text-sm font-semibold text-foreground">No newsletters</h3>
            <p className="mt-1 text-xs text-muted">
              Create a newsletter to get started.
            </p>
          </div>
        ) : (
          <div className="mx-auto max-w-5xl space-y-2">
            {newsletters.map((nl) => {
              const status = NL_STATUS_STYLES[nl.status] || NL_STATUS_STYLES.draft;
              return (
                <div
                  key={nl.id}
                  className="flex items-center gap-4 rounded-lg border border-border bg-surface px-4 py-3 transition-shadow hover:shadow-sm"
                >
                  <Newspaper className="h-5 w-5 shrink-0 text-muted/40" />
                  <div className="flex-1 min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">
                      {nl.subject || "Untitled"}
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted">
                      {nl.sections.length} section{nl.sections.length !== 1 ? "s" : ""}
                      {" \u00b7 "}
                      {new Date(nl.updatedAt).toLocaleDateString()}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${status.bg} ${status.color}`}
                  >
                    {status.label}
                  </span>
                  <button
                    onClick={() => handleDelete(nl.id)}
                    className="shrink-0 rounded p-1 text-muted transition-colors hover:bg-danger-light hover:text-danger"
                    title="Delete"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
