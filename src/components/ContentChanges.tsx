"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import {
  FileText,
  FilePlus2,
  FileEdit,
  FileX2,
  RefreshCw,
  Globe,
  BookOpen,
  ClipboardList,
} from "lucide-react";
import { Badge } from "./ui/badge";
import type { ContentCommit } from "@/lib/tools/github";

/* ── Types ────────────────────────────────────────────────── */

interface WikiChange {
  id: string;
  name: string;
  projectIdentifier: string;
  projectName: string;
  ownedBy: string;
  createdAt: string;
  updatedAt: string;
}

interface TaskChange {
  id: string;
  name: string;
  priority: string;
  projectIdentifier: string;
  actorName: string | null;
  createdAt: string;
  updatedAt: string;
  isNew: boolean;
}

/* ── Helpers ──────────────────────────────────────────────── */

const SEEN_KEY = "galaxia-content-seen";

// The two non-git tabs. Git-content sites are discovered from the API, so they
// are not listed here.
const WIKI = "wiki";
const TASKS = "tasks";

const PRIORITY_COLORS: Record<string, string> = {
  urgent: "text-danger",
  high: "text-amber-600",
  medium: "text-amber-400",
  low: "text-hblue-400",
  none: "text-muted-light",
};

function titleCase(slug: string): string {
  return slug
    .split(/[-_]/)
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");
}

// Derive a readable collection name from the changed file path. Generic: the
// first path segment after a `content/` root, title-cased.
function getCollectionName(filename: string): string {
  const match = filename.match(/content\/([^/]+)\//);
  if (match) return titleCase(match[1]);
  return "Content";
}

function getFileName(filename: string): string {
  const parts = filename.split("/");
  const name = parts[parts.length - 1];
  return name.replace(/\.mdx?$/, "").replace(/-/g, " ");
}

function timeAgo(timestamp: string): string {
  if (!timestamp) return "";
  const seconds = Math.floor(
    (Date.now() - new Date(timestamp).getTime()) / 1000
  );
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

const STATUS_ICONS: Record<string, React.ReactNode> = {
  added: <FilePlus2 className="h-3.5 w-3.5 text-success" />,
  modified: <FileEdit className="h-3.5 w-3.5 text-amber-500" />,
  removed: <FileX2 className="h-3.5 w-3.5 text-danger" />,
};

type SeenTimestamps = Record<string, string | null>;

function loadSeen(): SeenTimestamps {
  try {
    const raw = localStorage.getItem(SEEN_KEY);
    if (raw) return JSON.parse(raw) as SeenTimestamps;
  } catch {}
  return {};
}

function saveSeen(seen: SeenTimestamps) {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(seen));
  } catch {}
}

function countUnseen(timestamps: string[], since: string | null): number {
  if (!since) return timestamps.length;
  const sinceMs = new Date(since).getTime();
  return timestamps.filter((t) => new Date(t).getTime() > sinceMs).length;
}

/* ── Component ────────────────────────────────────────────── */

export default function ContentChanges() {
  // Git-content sites are discovered from the API (configured STAGING_SITES).
  const [siteLabels, setSiteLabels] = useState<string[]>([]);
  const [commitsBySite, setCommitsBySite] = useState<Record<string, ContentCommit[]>>({});
  const [wikiChanges, setWikiChanges] = useState<WikiChange[]>([]);
  const [taskChanges, setTaskChanges] = useState<TaskChange[]>([]);
  const [activeTab, setActiveTab] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [seen, setSeen] = useState<SeenTimestamps>({});
  const initialised = useRef(false);

  useEffect(() => {
    setSeen(loadSeen());
    initialised.current = true;
  }, []);

  // Fetch one git-content site's commits.
  const fetchSite = useCallback(async (label: string) => {
    try {
      const res = await fetch(
        `/api/content-changes?site=${encodeURIComponent(label)}`
      );
      if (res.ok) {
        const data = await res.json();
        const commits: ContentCommit[] = data.commits || [];
        setCommitsBySite((prev) => ({ ...prev, [label]: commits }));
      }
    } catch {}
  }, []);

  const fetchWiki = useCallback(async () => {
    try {
      const res = await fetch(`/api/content-changes?site=${WIKI}`);
      if (res.ok) setWikiChanges((await res.json()).wikiChanges || []);
    } catch {}
  }, []);

  const fetchTasks = useCallback(async () => {
    try {
      const res = await fetch(`/api/content-changes?site=${TASKS}`);
      if (res.ok) setTaskChanges((await res.json()).taskChanges || []);
    } catch {}
  }, []);

  // Initial load: discover the configured sites from the first response, then
  // fetch the rest.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      let labels: string[] = [];
      try {
        const res = await fetch("/api/content-changes");
        if (res.ok) {
          const data = await res.json();
          labels = Array.isArray(data.sites) ? data.sites : [];
          if (labels[0]) {
            const commits: ContentCommit[] = data.commits || [];
            setCommitsBySite((prev) => ({ ...prev, [labels[0]]: commits }));
          }
        }
      } catch {}
      if (cancelled) return;
      setSiteLabels(labels);
      setActiveTab((cur) => cur || labels[0] || WIKI);
      await Promise.all([
        ...labels.slice(1).map((l) => fetchSite(l)),
        fetchWiki(),
        fetchTasks(),
      ]);
    })().finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [fetchSite, fetchWiki, fetchTasks]);

  const handleRefresh = useCallback(async () => {
    setLoading(true);
    if (activeTab === WIKI) await fetchWiki();
    else if (activeTab === TASKS) await fetchTasks();
    else await fetchSite(activeTab);
    setLoading(false);
  }, [activeTab, fetchSite, fetchWiki, fetchTasks]);

  const getNewestTimestamp = useCallback(
    (tab: string): string | null => {
      if (tab === WIKI) {
        if (wikiChanges.length === 0) return null;
        return wikiChanges.reduce((a, b) =>
          new Date(a.updatedAt).getTime() > new Date(b.updatedAt).getTime() ? a : b
        ).updatedAt;
      }
      if (tab === TASKS) {
        if (taskChanges.length === 0) return null;
        return taskChanges.reduce((a, b) =>
          new Date(a.updatedAt).getTime() > new Date(b.updatedAt).getTime() ? a : b
        ).updatedAt;
      }
      const commits = commitsBySite[tab] || [];
      if (commits.length === 0) return null;
      return commits.reduce((a, b) =>
        new Date(a.date).getTime() > new Date(b.date).getTime() ? a : b
      ).date;
    },
    [commitsBySite, wikiChanges, taskChanges]
  );

  const switchTab = useCallback(
    (tab: string) => {
      setActiveTab(tab);
      const newest = getNewestTimestamp(tab);
      if (newest) {
        const updated = { ...seen, [tab]: newest };
        setSeen(updated);
        saveSeen(updated);
      }
    },
    [seen, getNewestTimestamp]
  );

  // Auto-mark the active site as seen when its data loads.
  useEffect(() => {
    if (!initialised.current || !activeTab) return;
    if (activeTab === WIKI || activeTab === TASKS) return;
    const commits = commitsBySite[activeTab];
    if (commits && commits.length > 0) {
      const newest = getNewestTimestamp(activeTab);
      if (newest) {
        setSeen((prev) => {
          const updated = { ...prev, [activeTab]: newest };
          saveSeen(updated);
          return updated;
        });
      }
    }
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [commitsBySite, activeTab]);

  // Build the tab list: one per configured git site, then Wiki and Tasks.
  const tabs = [
    ...siteLabels.map((label) => ({
      key: label,
      icon: <Globe className="h-3 w-3" />,
      label,
      unseen:
        activeTab === label
          ? 0
          : countUnseen((commitsBySite[label] || []).map((c) => c.date), seen[label] ?? null),
    })),
    {
      key: WIKI,
      icon: <BookOpen className="h-3 w-3" />,
      label: "Wiki",
      unseen:
        activeTab === WIKI
          ? 0
          : countUnseen(wikiChanges.map((c) => c.updatedAt), seen[WIKI] ?? null),
    },
    {
      key: TASKS,
      icon: <ClipboardList className="h-3 w-3" />,
      label: "Tasks",
      unseen:
        activeTab === TASKS
          ? 0
          : countUnseen(taskChanges.map((c) => c.updatedAt), seen[TASKS] ?? null),
    },
  ];

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <FileText className="h-4 w-4 text-amber-500" />
          Content Updates
        </div>
        <button
          onClick={handleRefresh}
          disabled={loading}
          className="rounded-lg p-1 text-muted transition-colors hover:bg-surface-hover hover:text-foreground"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
        </button>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-border">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            onClick={() => switchTab(tab.key)}
            className={`flex flex-1 items-center justify-center gap-1 py-2 text-xs font-medium transition-colors ${
              activeTab === tab.key
                ? "border-b-2 border-hblue-500 text-hblue-600"
                : "text-muted hover:text-foreground"
            }`}
          >
            {tab.icon}
            {tab.label}
            {tab.unseen > 0 && <Badge variant="notification">{tab.unseen}</Badge>}
          </button>
        ))}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center py-12">
            <RefreshCw className="h-4 w-4 animate-spin text-muted" />
          </div>
        ) : activeTab === WIKI ? (
          <WikiList changes={wikiChanges} />
        ) : activeTab === TASKS ? (
          <TaskList changes={taskChanges} />
        ) : (
          <CommitList commits={commitsBySite[activeTab] || []} />
        )}
      </div>
    </div>
  );
}

/* ── Git commit list ─────────────────────────────────────── */

function CommitList({ commits }: { commits: ContentCommit[] }) {
  if (commits.length === 0) {
    return (
      <p className="px-4 py-8 text-center text-sm text-muted">
        No recent content changes
      </p>
    );
  }

  return (
    <ul className="divide-y divide-border-light">
      {commits.map((commit) => (
        <li key={commit.sha} className="px-4 py-3">
          <p className="text-sm font-medium text-foreground">
            {commit.message.split("\n")[0]}
          </p>
          <p className="mt-0.5 text-xs text-muted">
            {commit.author} &middot; {timeAgo(commit.date)}
          </p>
          <div className="mt-2 space-y-1">
            {commit.files.map((file) => (
              <div
                key={file.filename}
                className="flex items-center gap-2 rounded-lg bg-surface-alt px-2 py-1.5"
              >
                {STATUS_ICONS[file.status] || (
                  <FileText className="h-3.5 w-3.5 text-muted" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-foreground">
                    {getFileName(file.filename)}
                  </p>
                  <p className="text-xs text-muted">
                    {getCollectionName(file.filename)}
                    {(file.additions > 0 || file.deletions > 0) && (
                      <span className="ml-1.5">
                        {file.additions > 0 && (
                          <span className="text-success">+{file.additions}</span>
                        )}
                        {file.additions > 0 && file.deletions > 0 && " "}
                        {file.deletions > 0 && (
                          <span className="text-danger">-{file.deletions}</span>
                        )}
                      </span>
                    )}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </li>
      ))}
    </ul>
  );
}

/* ── Wiki changes list ───────────────────────────────────── */

function WikiList({ changes }: { changes: WikiChange[] }) {
  if (changes.length === 0) {
    return (
      <p className="px-4 py-8 text-center text-sm text-muted">
        No wiki pages found
      </p>
    );
  }

  return (
    <ul className="divide-y divide-border-light">
      {changes.map((page) => {
        const isNew =
          page.createdAt &&
          page.updatedAt &&
          Math.abs(
            new Date(page.createdAt).getTime() -
              new Date(page.updatedAt).getTime()
          ) < 60000;

        return (
          <li key={page.id} className="flex items-start gap-2.5 px-4 py-3">
            {isNew ? (
              <FilePlus2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
            ) : (
              <FileEdit className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
            )}
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-foreground">{page.name}</p>
              <p className="mt-0.5 text-xs text-muted">
                <span className="font-medium text-neutral-500">
                  {page.projectIdentifier}
                </span>
                {page.updatedAt && (
                  <>
                    {" "}
                    &middot; {isNew ? "Created" : "Updated"}{" "}
                    {timeAgo(page.updatedAt)}
                  </>
                )}
              </p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/* ── Task changes list ───────────────────────────────────── */

function TaskList({ changes }: { changes: TaskChange[] }) {
  if (changes.length === 0) {
    return (
      <p className="px-4 py-8 text-center text-sm text-muted">
        No recent task changes
      </p>
    );
  }

  return (
    <ul className="divide-y divide-border-light">
      {changes.map((task) => (
        <li key={task.id} className="flex items-start gap-2.5 px-4 py-3">
          {task.isNew ? (
            <FilePlus2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
          ) : (
            <FileEdit className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
          )}
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-foreground">{task.name}</p>
            <p className="mt-0.5 text-xs text-muted">
              <span className="font-medium text-neutral-500">
                {task.projectIdentifier}
              </span>
              {task.priority && task.priority !== "none" && (
                <>
                  {" "}
                  &middot;{" "}
                  <span className={PRIORITY_COLORS[task.priority] || "text-muted"}>
                    {task.priority}
                  </span>
                </>
              )}
              {task.actorName && <> &middot; {task.actorName}</>}{" "}
              &middot; {task.isNew ? "Created" : "Updated"} {timeAgo(task.updatedAt)}
            </p>
          </div>
        </li>
      ))}
    </ul>
  );
}
