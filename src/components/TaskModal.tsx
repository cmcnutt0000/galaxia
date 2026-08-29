"use client";

import { useState, useEffect, useRef } from "react";
import { X, Trash2, Link2, ExternalLink, Plus, ChevronDown, Archive, Circle, Clock, CheckCircle2, XCircle } from "lucide-react";
import type { PMTask, PMProject, PMMember, TaskPriority, TaskStateGroup, TaskOutput, TaskLink, TaskEffectiveDate } from "@/types/pm";
import { DateInput } from "@/components/ui/date-input";
import { useUnsavedWarning, confirmDiscardUnsaved, fieldsDiffer } from "@/lib/unsaved";
import { memberAvatar } from "@/lib/avatar";

// ---------------------------------------------------------------------------
// Task create / edit modal
// ---------------------------------------------------------------------------

interface TaskModalProps {
  task: PMTask | null; // null = create mode
  projects: PMProject[];
  members: PMMember[];
  /** Assignees to pre-fill in create mode (ignored when editing an existing task). */
  defaultAssignees?: string[];
  /** Start/target dates to pre-fill in create mode - YYYY-MM-DD (ignored when editing). */
  defaultStartDate?: string;
  defaultTargetDate?: string;
  /** Project to pre-fill in create mode, when the caller knows which one. */
  defaultProjectId?: string;
  onSave: (data: TaskFormData) => void;
  onDelete?: (id: string) => void;
  onClose: () => void;
}

export interface TaskFormData {
  id?: string;
  projectId: string;
  name: string;
  description: string;
  priority: TaskPriority;
  stateGroup: TaskStateGroup;
  stateName: string;
  startDate: string;
  targetDate: string;
  progress: number;
  labels: string[];
  assignees: string[];
  output: TaskOutput[];
  cohort: string;
  /** Retained for data round-trip; there is no editing UI for scheduled activities. */
  effectiveDates: TaskEffectiveDate[];
  links: TaskLink[];
}

// Fields that count as user edits when deciding whether closing the modal
// should warn. stateName is derived from stateGroup (synced by an effect), so
// it's excluded to avoid a spurious "unsaved changes" prompt on open.
const DIRTY_KEYS: (keyof TaskFormData)[] = [
  "projectId", "name", "description", "priority", "stateGroup",
  "startDate", "targetDate", "progress", "labels", "assignees",
  "output", "cohort", "effectiveDates", "links",
];

const PRIORITIES: { value: TaskPriority; label: string; color: string }[] = [
  { value: "urgent", label: "Urgent", color: "bg-danger" },
  { value: "high", label: "High", color: "bg-amber-500" },
  { value: "medium", label: "Medium", color: "bg-hblue-400" },
  { value: "low", label: "Low", color: "bg-neutral-400" },
  { value: "none", label: "None", color: "bg-neutral-200" },
];

// Status colors + icons mirror the TaskBoard table's STATE_CONFIG so the
// edit modal reads the same as the table.
const STATE_GROUPS: {
  value: TaskStateGroup;
  label: string;
  stateName: string;
  icon: typeof Circle;
  color: string;
  bgColor: string;
}[] = [
  { value: "backlog", label: "Backlog", stateName: "Backlog", icon: Archive, color: "text-neutral-400", bgColor: "bg-neutral-100" },
  {
    value: "unstarted",
    label: "Todo",
    stateName: "Todo",
    icon: Circle,
    color: "text-amber-800 dark:text-amber-600",
    bgColor: "bg-amber-100 dark:bg-amber-50",
  },
  { value: "started", label: "In Progress", stateName: "In Progress", icon: Clock, color: "text-hblue-500", bgColor: "bg-hblue-50" },
  { value: "completed", label: "Done", stateName: "Done", icon: CheckCircle2, color: "text-success", bgColor: "bg-success-light" },
  { value: "cancelled", label: "Cancelled", stateName: "Cancelled", icon: XCircle, color: "text-neutral-400", bgColor: "bg-neutral-100" },
];

export default function TaskModal({
  task,
  projects,
  members,
  defaultAssignees,
  defaultStartDate,
  defaultTargetDate,
  defaultProjectId,
  onSave,
  onDelete,
  onClose,
}: TaskModalProps) {
  const isEdit = !!task;
  const today = new Date().toISOString().split("T")[0];

  const [form, setForm] = useState<TaskFormData>({
    id: task?.id,
    projectId: task?.projectId || defaultProjectId || projects[0]?.id || "",
    name: task?.name || "",
    description: task?.description || "",
    priority: task?.priority || "medium",
    stateGroup: task?.stateGroup || "unstarted",
    stateName: task?.stateName || "Todo",
    startDate: task?.startDate || defaultStartDate || today,
    targetDate: task?.targetDate || defaultTargetDate || today,
    progress: task?.progress || 0,
    labels: task?.labels || [],
    assignees: task?.assignees || defaultAssignees || [],
    output: task?.output || [],
    cohort: task?.cohort || "",
    effectiveDates: task?.effectiveDates || [],
    links: task?.links || [],
  });

  // Pristine snapshot captured on first render, used to detect unsaved input
  // so closing the modal (backdrop, X, Cancel) can warn before discarding.
  const initialFormRef = useRef<TaskFormData>(form);

  const [labelInput, setLabelInput] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Sync stateName when stateGroup changes
  useEffect(() => {
    const match = STATE_GROUPS.find((s) => s.value === form.stateGroup);
    if (match) {
      setForm((f) => ({ ...f, stateName: match.stateName }));
    }
  }, [form.stateGroup]);

  const update = <K extends keyof TaskFormData>(
    key: K,
    value: TaskFormData[K]
  ) => {
    setForm((f) => ({ ...f, [key]: value }));
  };

  const addLabel = () => {
    const trimmed = labelInput.trim();
    if (trimmed && !form.labels.includes(trimmed)) {
      update("labels", [...form.labels, trimmed]);
    }
    setLabelInput("");
  };

  const removeLabel = (label: string) => {
    update(
      "labels",
      form.labels.filter((l) => l !== label)
    );
  };

  const toggleAssignee = (memberId: string) => {
    update(
      "assignees",
      form.assignees.includes(memberId)
        ? form.assignees.filter((id) => id !== memberId)
        : [...form.assignees, memberId]
    );
  };

  // --- Links ---
  const [linkInput, setLinkInput] = useState("");
  const [fetchingLink, setFetchingLink] = useState(false);

  const updateLink = (index: number, patch: Partial<TaskLink>) => {
    update("links", form.links.map((l, i) => (i === index ? { ...l, ...patch } : l)));
  };
  const removeLink = (index: number) => {
    update("links", form.links.filter((_, i) => i !== index));
  };
  const addLink = async () => {
    const raw = linkInput.trim();
    if (!raw) return;
    const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    setLinkInput("");
    if (form.links.some((l) => l.url === url)) return;
    update("links", [...form.links, { url, title: "" }]);
    // Best-effort: fetch the page title to use as a clean label.
    setFetchingLink(true);
    try {
      const res = await fetch(`/api/link-meta?url=${encodeURIComponent(url)}`);
      const data = await res.json();
      if (data?.title) {
        setForm((f) => ({
          ...f,
          links: f.links.map((l) => (l.url === url && !l.title ? { ...l, title: data.title } : l)),
        }));
      }
    } catch {
      // ignore - user can type a label manually
    } finally {
      setFetchingLink(false);
    }
  };

  const [assigneeDropdownOpen, setAssigneeDropdownOpen] = useState(false);
  const assigneeRef = useRef<HTMLDivElement>(null);

  // Close the assignee dropdown on outside click or Escape so it doesn't
  // stay open covering the rest of the form.
  useEffect(() => {
    if (!assigneeDropdownOpen) return;
    const onDown = (e: MouseEvent) => {
      if (assigneeRef.current && !assigneeRef.current.contains(e.target as Node)) {
        setAssigneeDropdownOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAssigneeDropdownOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [assigneeDropdownOpen]);

  const [statusDropdownOpen, setStatusDropdownOpen] = useState(false);
  const statusRef = useRef<HTMLDivElement>(null);

  // Same outside-click / Escape handling for the color-coded status dropdown.
  useEffect(() => {
    if (!statusDropdownOpen) return;
    const onDown = (e: MouseEvent) => {
      if (statusRef.current && !statusRef.current.contains(e.target as Node)) {
        setStatusDropdownOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setStatusDropdownOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [statusDropdownOpen]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || !form.projectId) return;
    onSave(form);
  };

  // Warn before losing typed-but-unsaved input. Guards every close path
  // (backdrop click, X, Cancel) and browser unload while the form is dirty.
  const dirty = fieldsDiffer(form, initialFormRef.current, DIRTY_KEYS);
  useUnsavedWarning(isEdit ? "task-edit" : "task-create", dirty);
  const requestClose = () => {
    if (dirty && !confirmDiscardUnsaved()) return;
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-neutral-900/50 backdrop-blur-sm"
        onClick={requestClose}
      />

      {/* Modal - header and footer stay put, the form scrolls between them */}
      <div className="relative mx-4 flex max-h-[85vh] w-full max-w-lg flex-col rounded-xl border-2 border-border-strong bg-surface shadow-xl">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-border px-5 py-3">
          <h2 className="text-base font-semibold text-foreground">
            {isEdit ? "Edit Task" : "New Task"}
          </h2>
          <button
            onClick={requestClose}
            className="rounded-lg p-1 text-muted hover:bg-surface-alt hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* Name */}
          <div>
            <label className="mb-1 block text-xs font-medium text-muted">
              Task name
            </label>
            <input
              type="text"
              value={form.name}
              onChange={(e) => update("name", e.target.value)}
              placeholder="What needs to be done?"
              className="w-full rounded-lg border border-border bg-surface-alt px-3 py-2 text-sm text-foreground placeholder:text-muted focus:border-ring focus:outline-none"
              autoFocus
            />
          </div>

          {/* Project + Priority row */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted">
                Project
              </label>
              <select
                value={form.projectId}
                onChange={(e) => update("projectId", e.target.value)}
                className="w-full rounded-lg border border-border bg-surface-alt px-3 py-2 text-sm text-foreground focus:border-ring focus:outline-none"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.identifier} - {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted">
                Priority
              </label>
              <select
                value={form.priority}
                onChange={(e) =>
                  update("priority", e.target.value as TaskPriority)
                }
                className="w-full rounded-lg border border-border bg-surface-alt px-3 py-2 text-sm text-foreground focus:border-ring focus:outline-none"
              >
                {PRIORITIES.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* State row - color-coded to match the task table */}
          <div>
            <label className="mb-1 block text-xs font-medium text-muted">
              Status
            </label>
            {(() => {
              const current =
                STATE_GROUPS.find((s) => s.value === form.stateGroup) ??
                STATE_GROUPS[1];
              const CurrentIcon = current.icon;
              return (
                <div ref={statusRef} className="relative">
                  <button
                    type="button"
                    onClick={() => setStatusDropdownOpen((o) => !o)}
                    className={`flex w-full items-center justify-between gap-1 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${current.bgColor} ${current.color} hover:opacity-80`}
                  >
                    <span className="flex items-center gap-2">
                      <CurrentIcon className="h-4 w-4" />
                      {current.label}
                    </span>
                    <ChevronDown className="h-4 w-4 opacity-50" />
                  </button>
                  {statusDropdownOpen && (
                    <div className="absolute left-0 top-full z-30 mt-1 w-full rounded-lg border border-border bg-surface py-1 shadow-lg">
                      {STATE_GROUPS.map((s) => {
                        const Icon = s.icon;
                        const isActive = s.value === form.stateGroup;
                        return (
                          <button
                            key={s.value}
                            type="button"
                            onClick={() => {
                              update("stateGroup", s.value);
                              setStatusDropdownOpen(false);
                            }}
                            className={`flex w-full items-center gap-2 px-3 py-1.5 text-sm transition-colors hover:bg-surface-alt ${isActive ? "font-semibold" : ""}`}
                          >
                            <Icon className={`h-4 w-4 ${s.color}`} />
                            <span className={isActive ? "text-foreground" : "text-muted"}>
                              {s.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          {/* Dates */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted">
                Start date
              </label>
              <DateInput
                value={form.startDate}
                onChange={(e) => update("startDate", e.target.value)}
                className="w-full rounded-lg border border-border bg-surface-alt px-3 py-2 text-sm text-foreground focus:border-ring focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted">
                Completion goal
              </label>
              <DateInput
                value={form.targetDate}
                onChange={(e) => update("targetDate", e.target.value)}
                className="w-full rounded-lg border border-border bg-surface-alt px-3 py-2 text-sm text-foreground focus:border-ring focus:outline-none"
              />
            </div>
          </div>

          {/* Description */}
          <div>
            <label className="mb-1 block text-xs font-medium text-muted">
              Description (Markdown)
            </label>
            <textarea
              value={form.description}
              onChange={(e) => update("description", e.target.value)}
              rows={3}
              placeholder="Details, notes, context..."
              className="w-full resize-none rounded-lg border border-border bg-surface-alt px-3 py-2 font-mono text-sm text-foreground placeholder:text-muted focus:border-ring focus:outline-none"
            />
          </div>

          {/* Links */}
          <div>
            <label className="mb-1 block text-xs font-medium text-muted">
              Links
            </label>
            {form.links.length > 0 && (
              <div className="mb-1.5 space-y-1.5">
                {form.links.map((link, i) => {
                  let host = link.url;
                  try {
                    host = new URL(link.url).hostname.replace(/^www\./, "");
                  } catch {
                    /* keep raw */
                  }
                  return (
                    <div key={i} className="flex items-center gap-1.5">
                      <Link2 className="h-3.5 w-3.5 shrink-0 text-muted" />
                      <input
                        type="text"
                        value={link.title}
                        onChange={(e) => updateLink(i, { title: e.target.value })}
                        placeholder={host}
                        className="min-w-0 flex-1 rounded-md border border-border bg-surface-alt px-2 py-1 text-xs text-foreground placeholder:text-muted/60 focus:border-ring focus:outline-none"
                      />
                      <a
                        href={link.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={link.url}
                        className="shrink-0 rounded p-1 text-muted hover:bg-surface-alt hover:text-hblue-600"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                      <button
                        type="button"
                        onClick={() => removeLink(i)}
                        className="shrink-0 rounded p-1 text-muted hover:bg-danger-light hover:text-danger"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
            <div className="flex items-center gap-1.5">
              <input
                type="url"
                value={linkInput}
                onChange={(e) => setLinkInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addLink();
                  }
                }}
                placeholder="Paste a URL (Google Doc, design board…)"
                className="min-w-0 flex-1 rounded-lg border border-border bg-surface-alt px-3 py-2 text-xs text-foreground placeholder:text-muted focus:border-ring focus:outline-none"
              />
              <button
                type="button"
                onClick={addLink}
                disabled={!linkInput.trim() || fetchingLink}
                className="hud-btn hud-btn--primary flex shrink-0 items-center gap-1 px-2.5 py-2 text-xs"
              >
                <Plus className="h-3 w-3" />
                {fetchingLink ? "Adding…" : "Add"}
              </button>
            </div>
            <p className="mt-1 text-[10px] text-muted/70">
              We try to grab the page title automatically; edit the label if it&apos;s
              blank (private Google Docs often can&apos;t be read).
            </p>
          </div>

          {/* Assignees */}
          <div>
            <label className="mb-1 block text-xs font-medium text-muted">
              Assignees
            </label>
            <div className="flex flex-wrap gap-1.5 mb-1.5">
              {form.assignees.map((id) => {
                const member = members.find((m) => m.id === id);
                if (!member) return null;
                return (
                  <span
                    key={id}
                    className="flex items-center gap-1.5 rounded-full bg-hblue-50 px-2.5 py-0.5 text-xs font-medium text-hblue-700"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={memberAvatar(member, 16)} alt="" className="h-4 w-4 rounded-full" />
                    {member.name}
                    <button
                      type="button"
                      onClick={() => toggleAssignee(id)}
                      className="text-hblue-400 hover:text-hblue-700"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </span>
                );
              })}
            </div>
            <div className="relative" ref={assigneeRef}>
              <button
                type="button"
                onClick={() => setAssigneeDropdownOpen(!assigneeDropdownOpen)}
                className="w-full rounded-lg border border-border bg-surface-alt px-3 py-2 text-left text-xs text-muted hover:border-ring focus:border-ring focus:outline-none"
              >
                {form.assignees.length === 0
                  ? "Select assignees..."
                  : `${form.assignees.length} assigned`}
              </button>
              {assigneeDropdownOpen && (
                <div className="absolute left-0 right-0 top-full z-10 mt-1 max-h-40 overflow-y-auto rounded-lg border border-border bg-surface shadow-lg">
                  {members.map((member) => {
                    const selected = form.assignees.includes(member.id);
                    return (
                      <button
                        key={member.id}
                        type="button"
                        onClick={() => toggleAssignee(member.id)}
                        className={`flex w-full items-center gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-surface-alt ${
                          selected ? "bg-hblue-50 text-hblue-700" : "text-foreground"
                        }`}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={memberAvatar(member, 20)} alt="" className="h-5 w-5 rounded-full" />
                        <span className="flex-1">{member.name}</span>
                        {selected && (
                          <span className="text-hblue-500 text-[10px] font-semibold">
                            &#10003;
                          </span>
                        )}
                      </button>
                    );
                  })}
                  {members.length === 0 && (
                    <div className="px-3 py-2 text-xs text-muted">
                      No members yet
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Labels */}
          <div>
            <label className="mb-1 block text-xs font-medium text-muted">
              Labels
            </label>
            <div className="flex flex-wrap gap-1.5">
              {form.labels.map((label) => (
                <span
                  key={label}
                  className="flex items-center gap-1 rounded-full bg-hblue-50 px-2.5 py-0.5 text-xs font-medium text-hblue-700"
                >
                  {label}
                  <button
                    type="button"
                    onClick={() => removeLabel(label)}
                    className="text-hblue-400 hover:text-hblue-700"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </span>
              ))}
              <input
                type="text"
                value={labelInput}
                onChange={(e) => setLabelInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addLabel();
                  }
                }}
                onBlur={addLabel}
                placeholder="Add label..."
                className="w-24 rounded border-none bg-transparent px-1 py-0.5 text-xs text-foreground placeholder:text-muted focus:outline-none"
              />
            </div>
          </div>
        </form>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-between border-t border-border px-5 py-3">
          <div>
            {isEdit && onDelete && (
              confirmDelete ? (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-danger">Delete this task?</span>
                  <button
                    onClick={() => onDelete(task!.id)}
                    className="rounded-md bg-danger px-2 py-1 text-xs font-medium text-white hover:bg-danger/90"
                  >
                    Yes, delete
                  </button>
                  <button
                    onClick={() => setConfirmDelete(false)}
                    className="text-xs text-muted hover:text-foreground"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => setConfirmDelete(true)}
                  className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted hover:bg-danger-light hover:text-danger"
                >
                  <Trash2 className="h-3 w-3" />
                  Delete
                </button>
              )
            )}
          </div>
          <div className="flex gap-2">
            <button
              onClick={requestClose}
              className="rounded-lg px-3 py-1.5 text-sm font-medium text-muted hover:bg-surface-alt hover:text-foreground"
            >
              Cancel
            </button>
            <button
              onClick={handleSubmit}
              disabled={!form.name.trim()}
              className="hud-btn hud-btn--primary px-4 py-1.5 text-sm"
            >
              {isEdit ? "Save Changes" : "Create Task"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
