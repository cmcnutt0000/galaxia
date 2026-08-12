"use client";

import { useState, useEffect, useCallback } from "react";
import {
  Kanban,
  BookOpen,
  Globe,
  GitPullRequest,
  MessageSquare,
  ArrowRight,
  CheckCircle2,
  Clock,
  AlertTriangle,
  FileText,
  ExternalLink,
  BarChart3,
} from "lucide-react";
import type { PMTask, PMProject } from "@/types/pm";
import * as store from "@/lib/pm-client";

import type { ViewMode } from "@/types/views";

interface DashboardHomeProps {
  onNavigate: (view: ViewMode) => void;
}

interface TaskSummary {
  total: number;
  inProgress: number;
  todo: number;
  overdue: number;
  projects: number;
}

export default function DashboardHome({ onNavigate }: DashboardHomeProps) {
  const [summary, setSummary] = useState<TaskSummary | null>(null);
  const [wikiCount, setWikiCount] = useState(0);

  const loadSummary = useCallback(async () => {
    await store.seedDemoData();
    const [tasks, projects, wiki] = await Promise.all([
      store.listTasks(),
      store.listProjects(),
      store.listWikiPages(),
    ]);

    const today = new Date().toISOString().split("T")[0];
    setSummary({
      total: tasks.length,
      inProgress: tasks.filter((t) => t.stateGroup === "started").length,
      todo: tasks.filter((t) => t.stateGroup === "unstarted").length,
      overdue: tasks.filter(
        (t) =>
          t.targetDate &&
          t.targetDate < today &&
          t.stateGroup !== "completed" &&
          t.stateGroup !== "cancelled"
      ).length,
      projects: projects.length,
    });
    setWikiCount(wiki.length);
  }, []);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  const cards: FeatureCardProps[] = [
    {
      icon: <Kanban className="h-7 w-7" />,
      title: "Workspace",
      description: "Tasks, projects, and wiki pages.",
      action: "Open workspace",
      onClick: () => onNavigate("workspace"),
      stats: summary
        ? [
            { label: "Tasks", value: summary.total },
            { label: "In progress", value: summary.inProgress },
            { label: "Wiki pages", value: wikiCount },
          ]
        : undefined,
    },
    {
      icon: <Globe className="h-7 w-7" />,
      title: "Website",
      description: "Edit the live site and open pull requests.",
      action: "Open website",
      onClick: () => onNavigate("staging"),
    },
    {
      icon: <GitPullRequest className="h-7 w-7" />,
      title: "Review",
      description: "Open pull requests, diffs, and merges.",
      action: "Review PRs",
      onClick: () => onNavigate("review"),
    },
    {
      icon: <MessageSquare className="h-7 w-7" />,
      title: "Chat",
      description: "Ask the AI assistant.",
      action: "Start chatting",
      onClick: () => {},
      scrollToChat: true,
    },
    {
      icon: <BarChart3 className="h-7 w-7" />,
      title: "Quick Links",
      description: "GitHub, live sites, and other tools.",
      links: [] as { label: string; href: string }[],
    },
  ];

  return (
    <div className="flex h-full flex-col gap-6 overflow-y-auto pt-4 px-6 pb-6 sm:pt-6 sm:px-8 sm:pb-8">
      {/* Stat pills */}
      {summary && (
        <div className="flex flex-wrap gap-2">
          {summary.inProgress > 0 && (
            <span className="flex items-center gap-1.5 rounded-full bg-hblue-50 px-3 py-1 text-xs font-medium text-hblue-700">
              <Clock className="h-3 w-3" />
              {summary.inProgress} in progress
            </span>
          )}
          {summary.todo > 0 && (
            <span className="flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs font-medium text-amber-700">
              <CheckCircle2 className="h-3 w-3" />
              {summary.todo} to do
            </span>
          )}
          {summary.overdue > 0 && (
            <span className="flex items-center gap-1.5 rounded-full bg-red-50 px-3 py-1 text-xs font-medium text-red-700">
              <AlertTriangle className="h-3 w-3" />
              {summary.overdue} overdue
            </span>
          )}
          <span className="flex items-center gap-1.5 rounded-full bg-surface-alt px-3 py-1 text-xs font-medium text-muted">
            <FileText className="h-3 w-3" />
            {wikiCount} wiki pages
          </span>
        </div>
      )}

      {/* Feature cards grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((card) => (
          <FeatureCard key={card.title} {...card} />
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Feature card
// ---------------------------------------------------------------------------

interface FeatureCardProps {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: string;
  onClick?: () => void;
  scrollToChat?: boolean;
  stats?: { label: string; value: number }[];
  links?: { label: string; href: string }[];
}

function FeatureCard({
  icon,
  title,
  description,
  action,
  onClick,
  stats,
  links,
}: FeatureCardProps) {
  return (
    <div
      className={`hud-card group flex flex-col justify-between p-5 ${
        onClick ? "hud-card--interactive" : ""
      }`}
      onClick={onClick}
    >
      <div>
        <div className="mb-4 text-muted">{icon}</div>
        <h3 className="text-sm font-bold text-foreground">{title}</h3>
        <p className="mt-1.5 text-xs leading-relaxed text-muted">
          {description}
        </p>
      </div>

      {/* Stats row */}
      {stats && stats.length > 0 && (
        <div className="mt-3 flex gap-4">
          {stats.map((s) => (
            <div key={s.label} className="text-xs">
              <span className="font-bold text-foreground">{s.value}</span>{" "}
              <span className="text-muted">{s.label}</span>
            </div>
          ))}
        </div>
      )}

      {/* External links */}
      {links && (
        <div className="mt-3 flex flex-wrap gap-2">
          {links.map((link) => (
            <a
              key={link.label}
              href={link.href}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="flex items-center gap-1 rounded-md bg-surface-alt px-2 py-1 text-[11px] font-medium text-muted transition-colors hover:bg-surface-hover hover:text-foreground"
            >
              <ExternalLink className="h-2.5 w-2.5" />
              {link.label}
            </a>
          ))}
        </div>
      )}

      {/* Action link */}
      {action && (
        <div className="mt-4 flex items-center gap-1 text-xs font-medium text-hblue-500 transition-colors group-hover:text-hblue-600">
          {action}
          <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />
        </div>
      )}
    </div>
  );
}
