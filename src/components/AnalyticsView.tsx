"use client";

import { useState, useEffect, useCallback } from "react";
import {
  BarChart3,
  Users,
  Eye,
  TrendingUp,
  RefreshCw,
  Globe,
  Plus,
  Trash2,
  MessageSquareText,
  Radio,
  ClipboardList,
  ExternalLink,
  AlertCircle,
} from "lucide-react";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  BarChart,
  Bar,
} from "recharts";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface PageviewTrend {
  date: string;
  views: number;
}

interface TopPage {
  url: string;
  views: number;
  uniqueUsers: number;
}

interface AnalyticsSummary {
  totalPageviews: number;
  uniqueVisitors: number;
  activeNow: number;
  trend: PageviewTrend[];
  topPages: TopPage[];
}

interface Survey {
  id: string;
  name: string;
  description: string;
  type: string;
  questions: { type: string; question: string; choices?: string[] }[];
  start_date: string | null;
  end_date: string | null;
  archived: boolean;
  created_at: string;
  totalResponses: number;
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export default function AnalyticsView() {
  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [surveys, setSurveys] = useState<Survey[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [days, setDays] = useState(30);
  const [tab, setTab] = useState<"overview" | "surveys">("overview");
  const [showCreateSurvey, setShowCreateSurvey] = useState(false);

  const fetchAnalytics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/analytics?days=${days}`);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setAnalytics(await res.json());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load analytics");
    } finally {
      setLoading(false);
    }
  }, [days]);

  const fetchSurveys = useCallback(async () => {
    try {
      const res = await fetch("/api/surveys");
      if (res.ok) setSurveys(await res.json());
    } catch {}
  }, []);

  useEffect(() => {
    fetchAnalytics();
    fetchSurveys();
  }, [fetchAnalytics, fetchSurveys]);

  // Auto-refresh live visitors every 30s
  useEffect(() => {
    const interval = setInterval(fetchAnalytics, 30_000);
    return () => clearInterval(interval);
  }, [fetchAnalytics]);

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          {/* Tab toggle */}
          <div className="flex items-center gap-0.5 rounded-lg border border-border-light bg-surface-alt p-0.5">
            <button
              onClick={() => setTab("overview")}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                tab === "overview"
                  ? "bg-surface text-foreground shadow-sm"
                  : "text-muted hover:text-foreground"
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              Overview
            </button>
            <button
              onClick={() => setTab("surveys")}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                tab === "surveys"
                  ? "bg-surface text-foreground shadow-sm"
                  : "text-muted hover:text-foreground"
              }`}
            >
              <ClipboardList className="h-3.5 w-3.5" />
              Surveys
              {surveys.length > 0 && (
                <span className="rounded-full bg-hblue-50 px-1.5 py-0.5 text-[10px] font-semibold text-hblue-600">
                  {surveys.length}
                </span>
              )}
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {tab === "overview" && (
            <select
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
              className="rounded-md border border-border-light bg-surface px-2 py-1 text-xs text-foreground"
            >
              <option value={7}>Last 7 days</option>
              <option value={14}>Last 14 days</option>
              <option value={30}>Last 30 days</option>
              <option value={90}>Last 90 days</option>
            </select>
          )}
          {tab === "surveys" && (
            <button
              onClick={() => setShowCreateSurvey(true)}
              className="hud-btn hud-btn--primary flex items-center gap-1.5 px-3 py-1.5 text-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              New Survey
            </button>
          )}
          <button
            onClick={() => {
              fetchAnalytics();
              fetchSurveys();
            }}
            disabled={loading}
            className="rounded-md p-1.5 text-muted transition-colors hover:bg-surface-alt hover:text-foreground"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto">
        {error ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <AlertCircle className="mb-3 h-10 w-10 text-muted/30" />
            <p className="text-sm font-medium text-foreground">Unable to load analytics</p>
            <p className="mt-1 max-w-md text-xs text-muted">{error}</p>
            <button
              onClick={fetchAnalytics}
              className="mt-4 text-xs font-medium text-hblue-500 hover:text-hblue-600"
            >
              Retry
            </button>
          </div>
        ) : tab === "overview" ? (
          <OverviewTab analytics={analytics} loading={loading} days={days} />
        ) : (
          <SurveysTab
            surveys={surveys}
            onRefresh={fetchSurveys}
            showCreate={showCreateSurvey}
            onCloseCreate={() => setShowCreateSurvey(false)}
          />
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Overview tab
// ---------------------------------------------------------------------------

function OverviewTab({
  analytics,
  loading,
  days,
}: {
  analytics: AnalyticsSummary | null;
  loading: boolean;
  days: number;
}) {
  if (!analytics && loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <RefreshCw className="h-5 w-5 animate-spin text-muted" />
      </div>
    );
  }

  if (!analytics) return null;

  const stats = [
    {
      label: "Active now",
      value: analytics.activeNow,
      icon: Radio,
      color: "text-success",
      bg: "bg-success-light",
    },
    {
      label: "Pageviews",
      value: analytics.totalPageviews.toLocaleString(),
      icon: Eye,
      color: "text-hblue-600",
      bg: "bg-hblue-50",
    },
    {
      label: "Unique Visitors",
      value: analytics.uniqueVisitors.toLocaleString(),
      icon: Users,
      color: "text-amber-600",
      bg: "bg-amber-50",
    },
    {
      label: "Avg/Day",
      value: days > 0 ? Math.round(analytics.totalPageviews / days).toLocaleString() : "0",
      icon: TrendingUp,
      color: "text-neutral-600",
      bg: "bg-neutral-100",
    },
  ];

  return (
    <div className="p-6">
      <div className="mx-auto max-w-5xl space-y-6">
        {/* Stat cards */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {stats.map((s) => (
            <div
              key={s.label}
              className="rounded-lg border border-border bg-surface p-4"
            >
              <div className="flex items-center gap-2">
                <div className={`rounded-md p-1.5 ${s.bg}`}>
                  <s.icon className={`h-3.5 w-3.5 ${s.color}`} />
                </div>
              </div>
              <p className="mt-3 text-xl font-bold text-foreground">{s.value}</p>
              <p className="text-[11px] text-muted">{s.label}</p>
            </div>
          ))}
        </div>

        {/* Pageview trend chart */}
        <div className="rounded-lg border border-border bg-surface p-4">
          <h3 className="mb-4 text-xs font-semibold text-foreground">
            Pageviews — last {days} days
          </h3>
          {analytics.trend.length > 0 ? (
            <ResponsiveContainer width="100%" height={220}>
              <AreaChart data={analytics.trend}>
                <defs>
                  <linearGradient id="phGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="var(--blue-400)" stopOpacity={0.2} />
                    <stop offset="95%" stopColor="var(--blue-400)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-light)" />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 10, fill: "var(--muted)" }}
                  tickFormatter={(d) => {
                    const date = new Date(d);
                    return `${date.getMonth() + 1}/${date.getDate()}`;
                  }}
                />
                <YAxis tick={{ fontSize: 10, fill: "var(--muted)" }} width={40} />
                <Tooltip
                  contentStyle={{
                    background: "var(--surface)",
                    border: "1px solid var(--border)",
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                  labelFormatter={(d) => new Date(d as string | number).toLocaleDateString()}
                />
                <Area
                  type="monotone"
                  dataKey="views"
                  stroke="var(--blue-500)"
                  fill="url(#phGrad)"
                  strokeWidth={2}
                />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <p className="py-10 text-center text-xs text-muted">No data yet</p>
          )}
        </div>

        {/* Top pages */}
        <div className="rounded-lg border border-border bg-surface p-4">
          <h3 className="mb-3 text-xs font-semibold text-foreground">Top Pages</h3>
          {analytics.topPages.length > 0 ? (
            <div className="space-y-1">
              {analytics.topPages.slice(0, 15).map((page, i) => {
                const maxViews = analytics.topPages[0]?.views || 1;
                const pct = (page.views / maxViews) * 100;
                // Clean URL for display
                let displayUrl = page.url;
                try {
                  const parsed = new URL(page.url);
                  displayUrl = parsed.pathname || "/";
                } catch {}

                return (
                  <div key={i} className="group relative flex items-center gap-3 rounded-md px-2 py-1.5">
                    {/* Bar background */}
                    <div
                      className="absolute inset-y-0 left-0 rounded-md bg-hblue-50 transition-all"
                      style={{ width: `${pct}%` }}
                    />
                    <span className="relative z-10 w-6 text-right text-[10px] font-medium text-muted">
                      {i + 1}
                    </span>
                    <Globe className="relative z-10 h-3 w-3 shrink-0 text-muted/50" />
                    <span className="relative z-10 flex-1 truncate text-xs text-foreground">
                      {displayUrl}
                    </span>
                    <span className="relative z-10 text-xs font-semibold text-foreground">
                      {page.views.toLocaleString()}
                    </span>
                    <span className="relative z-10 text-[10px] text-muted">
                      {page.uniqueUsers.toLocaleString()} unique
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="py-6 text-center text-xs text-muted">No page data yet</p>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Surveys tab
// ---------------------------------------------------------------------------

function SurveysTab({
  surveys,
  onRefresh,
  showCreate,
  onCloseCreate,
}: {
  surveys: Survey[];
  onRefresh: () => Promise<void>;
  showCreate: boolean;
  onCloseCreate: () => void;
}) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [question, setQuestion] = useState("");
  const [questionType, setQuestionType] = useState<"open" | "rating" | "multiple_choice">("open");
  const [choices, setChoices] = useState("");

  const handleCreate = async () => {
    if (!name.trim() || !question.trim()) return;
    setCreating(true);
    try {
      const questions: { type: string; question: string; choices?: string[] }[] = [
        {
          type: questionType,
          question: question.trim(),
          ...(questionType === "multiple_choice" && choices.trim()
            ? { choices: choices.split("\n").map((c) => c.trim()).filter(Boolean) }
            : {}),
        },
      ];
      await fetch("/api/surveys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), questions }),
      });
      setName("");
      setQuestion("");
      setChoices("");
      onCloseCreate();
      await onRefresh();
    } catch {} finally {
      setCreating(false);
    }
  };

  const activeSurveys = surveys.filter((s) => !s.archived && s.start_date);
  const draftSurveys = surveys.filter((s) => !s.archived && !s.start_date);
  const archivedSurveys = surveys.filter((s) => s.archived);

  return (
    <div className="p-6">
      <div className="mx-auto max-w-5xl space-y-6">
        {/* Create survey form */}
        {showCreate && (
          <div className="rounded-lg border border-hblue-200 bg-hblue-50/30 p-4">
            <h3 className="mb-3 text-xs font-semibold text-foreground">New Survey</h3>
            <div className="space-y-3">
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Survey name..."
                className="w-full rounded-md border border-border bg-surface px-3 py-1.5 text-sm text-foreground placeholder:text-muted/40 focus:border-hblue-300 focus:outline-none"
              />
              <div className="flex gap-2">
                <select
                  value={questionType}
                  onChange={(e) => setQuestionType(e.target.value as typeof questionType)}
                  className="rounded-md border border-border bg-surface px-2 py-1.5 text-xs text-foreground"
                >
                  <option value="open">Open text</option>
                  <option value="rating">Rating (1-5)</option>
                  <option value="multiple_choice">Multiple choice</option>
                </select>
                <input
                  type="text"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder="Your question..."
                  className="flex-1 rounded-md border border-border bg-surface px-3 py-1.5 text-sm text-foreground placeholder:text-muted/40 focus:border-hblue-300 focus:outline-none"
                />
              </div>
              {questionType === "multiple_choice" && (
                <textarea
                  value={choices}
                  onChange={(e) => setChoices(e.target.value)}
                  placeholder="One choice per line..."
                  rows={3}
                  className="w-full rounded-md border border-border bg-surface px-3 py-1.5 text-sm text-foreground placeholder:text-muted/40 focus:border-hblue-300 focus:outline-none"
                />
              )}
              <div className="flex justify-end gap-2">
                <button
                  onClick={onCloseCreate}
                  className="rounded-md px-3 py-1.5 text-xs text-muted hover:text-foreground"
                >
                  Cancel
                </button>
                <button
                  onClick={handleCreate}
                  disabled={creating || !name.trim() || !question.trim()}
                  className="hud-btn hud-btn--primary px-4 py-1.5 text-xs"
                >
                  {creating ? "Creating..." : "Create Survey"}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Survey sections */}
        {surveys.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <MessageSquareText className="mb-3 h-10 w-10 text-muted/20" />
            <h3 className="text-sm font-semibold text-foreground">No surveys</h3>
            <p className="mt-1 text-xs text-muted">
              Create a survey to collect feedback from your visitors.
            </p>
          </div>
        ) : (
          <>
            {activeSurveys.length > 0 && (
              <SurveySection title="Active" surveys={activeSurveys} color="text-success" />
            )}
            {draftSurveys.length > 0 && (
              <SurveySection title="Drafts" surveys={draftSurveys} color="text-amber-600" />
            )}
            {archivedSurveys.length > 0 && (
              <SurveySection title="Archived" surveys={archivedSurveys} color="text-muted" />
            )}
          </>
        )}
      </div>
    </div>
  );
}

function SurveySection({
  title,
  surveys,
  color,
}: {
  title: string;
  surveys: Survey[];
  color: string;
}) {
  return (
    <div>
      <h3 className={`mb-2 text-[10px] font-semibold  ${color}`}>
        {title} ({surveys.length})
      </h3>
      <div className="space-y-2">
        {surveys.map((s) => (
          <div
            key={s.id}
            className="rounded-lg border border-border bg-surface p-4 transition-shadow hover:shadow-sm"
          >
            <div className="flex items-start justify-between">
              <div>
                <h4 className="text-sm font-medium text-foreground">{s.name}</h4>
                {s.description && (
                  <p className="mt-0.5 text-xs text-muted">{s.description}</p>
                )}
              </div>
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-surface-alt px-2 py-0.5 text-[10px] font-medium text-muted">
                  {s.type}
                </span>
                <span className="text-xs font-semibold text-foreground">
                  {s.totalResponses} response{s.totalResponses !== 1 ? "s" : ""}
                </span>
              </div>
            </div>
            <div className="mt-2 space-y-1">
              {s.questions.map((q, i) => (
                <div key={i} className="flex items-center gap-2 text-xs text-muted">
                  <span className="rounded bg-surface-alt px-1 py-0.5 text-[10px] font-medium">
                    {q.type}
                  </span>
                  <span>{q.question}</span>
                </div>
              ))}
            </div>
            <div className="mt-2 text-[10px] text-muted">
              Created {new Date(s.created_at).toLocaleDateString()}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
