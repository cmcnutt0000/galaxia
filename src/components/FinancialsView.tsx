"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FileSpreadsheet,
  Printer,
  Download,
  ExternalLink,
  RefreshCw,
  Loader2,
  TriangleAlert,
  Check,
  Building2,
} from "lucide-react";
import { toast } from "sonner";
import { useCanEdit } from "@/lib/access-context";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip as ChartTooltip,
} from "recharts";

// ---------------------------------------------------------------------------
// Types mirroring /api/financials
// ---------------------------------------------------------------------------

interface CatalogEntry {
  id: string;
  title: string;
  blurb: string;
  audience: string[];
}

interface Meta {
  year: number;
  priorYear: number | null;
  priorUnavailableReason: string | null;
  unclassifiedAmount: number;
  transactionCount: number;
}

interface GlanceMetric {
  key: string;
  label: string;
  value: number;
  format: "money" | "count" | "percent";
  hint: string;
  tone: "neutral" | "good" | "warn" | "bad";
}

interface ProgramRow {
  program: string | null;
  direct: number;
  indirect: number;
  general: number;
  total: number;
}

interface Glance {
  year: number;
  headline: GlanceMetric[];
  programs: ProgramRow[];
  hasPrograms: boolean;
  monthly: { month: string; income: number; expense: number; net: number }[];
  flags: string[];
}

type FactDimension = "program" | "fund" | "line" | "category" | "month" | "functional";
type Fact = Record<FactDimension, string> & { amount: number };

interface FunctionalTotals {
  program: number;
  mg: number;
  fundraising: number;
  unclassified: number;
  total: number;
}

interface FunctionalLine extends FunctionalTotals {
  naturalLine: string;
  label: string;
}

interface FunctionalGap {
  reason: "no-program" | "no-code";
  bucket: string;
  category: string;
  amount: number;
  rows: number;
}

interface OrgProfile {
  name: string;
  ein: string;
  address: string;
  fiscalYearEnd: string;
  preparedBy: string;
  reviewerA: string;
  reviewerB: string;
}

// Mirrors ProgramConfig in lib/financials/programs.ts (which is server-only).
type ProgramFunction = "program" | "mg" | "fundraising";
interface ProgramConfig {
  name: string;
  fn: ProgramFunction;
  aliases?: string[];
}
const PROGRAM_FUNCTIONS: { value: ProgramFunction; label: string }[] = [
  { value: "program", label: "Program services" },
  { value: "mg", label: "Management & general" },
  { value: "fundraising", label: "Fundraising" },
];

const FUND_LABEL: Record<string, string> = {
  direct: "Direct",
  indirect: "Indirect",
  general: "General",
};

const money = (n: number) =>
  n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  });

export default function FinancialsView() {
  const [tab, setTab] = useState<"glance" | "breakdown" | "documents" | "classify">("glance");
  const [year, setYear] = useState<number>(new Date().getFullYear());
  const [compare, setCompare] = useState(true);

  const [catalog, setCatalog] = useState<CatalogEntry[]>([]);
  const [audiences, setAudiences] = useState<{ id: string; label: string }[]>([]);
  const [years, setYears] = useState<{ year: number; configured: boolean }[]>([]);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [glance, setGlance] = useState<Glance | null>(null);
  const [facts, setFacts] = useState<Fact[]>([]);
  const [dimensions, setDimensions] = useState<{ id: FactDimension; label: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selected, setSelected] = useState<string[]>([]);
  const [audienceFilter, setAudienceFilter] = useState<string>("all");
  const [pdfBusy, setPdfBusy] = useState(false);

  // Bumped to force the preview iframe to re-fetch.
  const [previewNonce, setPreviewNonce] = useState(0);

  const loadCatalog = useCallback(
    async (opts?: { refresh?: boolean }) => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({
          year: String(year),
          compare: compare ? "1" : "0",
          // The catalog call only needs metadata, so build the cheapest document.
          docs: "financial-position",
        });
        if (opts?.refresh) params.set("refresh", "1");
        const res = await fetch(`/api/financials?${params}`);
        const data = await res.json();

        if (data.catalog) setCatalog(data.catalog);
        if (data.audiences) setAudiences(data.audiences);
        if (data.years) setYears(data.years);
        if (data.dimensions) setDimensions(data.dimensions);

        if (!res.ok) {
          setError(data.error || "Failed to load financial data");
          setMeta(null);
          setGlance(null);
          setFacts([]);
        } else {
          setMeta(data.meta);
          setGlance(data.glance ?? null);
          setFacts(data.facts ?? []);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load financial data");
      } finally {
        setLoading(false);
      }
    },
    [year, compare],
  );

  useEffect(() => {
    loadCatalog();
  }, [loadCatalog]);

  const visibleCatalog = useMemo(
    () =>
      audienceFilter === "all"
        ? catalog
        : catalog.filter((c) => c.audience.includes(audienceFilter)),
    [catalog, audienceFilter]
  );

  const buildUrl = useCallback(
    (extra: Record<string, string>) =>
      `/api/financials/render?${new URLSearchParams({
        year: String(year),
        compare: compare ? "1" : "0",
        docs: selected.join(","),
        format: "html",
        n: String(previewNonce),
        ...extra,
      })}`,
    [year, compare, selected, previewNonce]
  );

  // The iframe suppresses the standalone print button; the "open in new tab"
  // link keeps it, since there's no surrounding UI out there.
  const previewUrl = useMemo(
    () => (selected.length ? buildUrl({ embed: "1" }) : ""),
    [selected, buildUrl],
  );
  const standaloneUrl = useMemo(() => (selected.length ? buildUrl({}) : ""), [selected, buildUrl]);

  // Debounced so ticking several documents in a row doesn't rebuild each time.
  const [debouncedUrl, setDebouncedUrl] = useState("");
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => setDebouncedUrl(previewUrl), 400);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [previewUrl]);

  const iframeRef = useRef<HTMLIFrameElement>(null);

  const toggleDoc = (id: string) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((d) => d !== id) : [...prev, id]));

  const downloadPdf = async () => {
    if (!selected.length) return;
    setPdfBusy(true);
    try {
      const params = new URLSearchParams({
        year: String(year),
        compare: compare ? "1" : "0",
        docs: selected.join(","),
        format: "pdf",
      });
      const res = await fetch(`/api/financials/render?${params}`);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.hint || data.error || "PDF rendering failed");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download =
        selected.length === 1
          ? `${selected[0]}-${year}.pdf`
          : `financial-statements-${year}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "PDF rendering failed");
    } finally {
      setPdfBusy(false);
    }
  };

  const printPreview = () => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.focus();
    win.print();
  };

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 border-b border-[var(--border)] px-6 py-4">
        <div className="flex items-center gap-2.5">
          <FileSpreadsheet className="h-5 w-5 text-[var(--muted-foreground)]" />
          <h1 className="text-base font-semibold">Paperwork</h1>
        </div>

        <div className="flex items-center gap-1 rounded-full border border-[var(--border)] p-1">
          {([
            ["glance", "At a glance"],
            ["breakdown", "Breakdown"],
            ["documents", "Documents"],
            ["classify", "Classify"],
          ] as const).map(([t, label]) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`rounded-full px-3.5 py-1.5 text-xs transition-colors ${
                tab === t
                  ? "bg-[var(--accent-solid)] text-[var(--accent-solid-fg)]"
                  : "text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2 text-xs text-[var(--muted-foreground)]">
            Year
            <select
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
              className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--foreground)]"
            >
              {(years.length ? years : [{ year, configured: true }]).map((y) => (
                <option key={y.year} value={y.year}>
                  {y.year}
                </option>
              ))}
            </select>
          </label>

          <label className="flex items-center gap-2 text-xs text-[var(--muted-foreground)]">
            <input
              type="checkbox"
              checked={compare}
              onChange={(e) => setCompare(e.target.checked)}
              className="accent-[var(--accent-solid)]"
            />
            Prior-year column
          </label>

          <button
            onClick={() => {
              loadCatalog({ refresh: true });
              setPreviewNonce((n) => n + 1);
            }}
            disabled={loading}
            className="hud-btn hud-btn--secondary px-3.5 py-2 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Sync
          </button>
        </div>
      </div>

      {/* Banners */}
      {error && (
        <div className="flex items-start gap-2.5 border-b border-[var(--border)] bg-[var(--danger)]/10 px-6 py-3 text-xs leading-relaxed text-[var(--danger)]">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {meta?.priorUnavailableReason && (
        <div className="border-b border-[var(--border)] bg-[var(--amber-400)]/10 px-6 py-3 text-xs leading-relaxed text-[var(--muted-foreground)]">
          {meta.priorUnavailableReason}
        </div>
      )}
      {meta && meta.unclassifiedAmount > 0 && tab === "documents" && (
        <button
          onClick={() => setTab("classify")}
          className="flex w-full items-center gap-2.5 border-b border-[var(--border)] bg-[var(--amber-400)]/10 px-6 py-3 text-left text-xs leading-relaxed text-[var(--foreground)] hover:bg-[var(--amber-400)]/20"
        >
          <TriangleAlert className="h-3.5 w-3.5 shrink-0 text-[var(--amber-500)]" />
          <span>
            {money(meta.unclassifiedAmount)} of expense has no Program Category in the ledger, so it
            can&rsquo;t be placed in a Form 990 Part IX column. It prints in its own column rather
            than being spread across the other three.
          </span>
          <span className="ml-auto shrink-0 font-medium underline">See which →</span>
        </button>
      )}

      {tab === "glance" ? (
        <GlancePanel glance={glance} loading={loading} onReview={() => setTab("classify")} />
      ) : tab === "breakdown" ? (
        <BreakdownPanel facts={facts} dimensions={dimensions} loading={loading} />
      ) : tab === "documents" ? (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Document picker */}
          <aside className="flex w-[22rem] shrink-0 flex-col overflow-hidden border-r border-[var(--border)]">
            <div className="flex flex-wrap gap-1.5 border-b border-[var(--border)] px-4 py-3">
              {[{ id: "all", label: "All" }, ...audiences].map((a) => (
                <button
                  key={a.id}
                  onClick={() => setAudienceFilter(a.id)}
                  className={`rounded-full border px-3 py-1 text-[11px] transition-colors ${
                    audienceFilter === a.id
                      ? "border-[var(--accent-solid)] bg-[var(--accent-solid)] text-[var(--accent-solid-fg)]"
                      : "border-[var(--border)] text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)]"
                  }`}
                >
                  {a.label}
                </button>
              ))}
            </div>

            <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-2.5 text-[11px] text-[var(--muted-foreground)]">
              <span>
                {selected.length} of {catalog.length} selected
              </span>
              <div className="flex gap-3">
                <button
                  onClick={() => setSelected(catalog.map((c) => c.id))}
                  className="underline hover:text-[var(--foreground)]"
                >
                  All
                </button>
                <button
                  onClick={() => setSelected([])}
                  className="underline hover:text-[var(--foreground)]"
                >
                  None
                </button>
              </div>
            </div>

            <div className="flex-1 space-y-2 overflow-y-auto p-3">
              {visibleCatalog.map((doc) => {
                const on = selected.includes(doc.id);
                return (
                  <button
                    key={doc.id}
                    onClick={() => toggleDoc(doc.id)}
                    className={`flex w-full items-start gap-3 rounded-lg border p-3.5 text-left transition-colors ${
                      on
                        ? "border-[var(--accent-solid)] bg-[var(--accent-solid)]/8"
                        : "border-[var(--border)] hover:bg-[var(--surface-hover)]"
                    }`}
                  >
                    <span
                      className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                        on
                          ? "border-[var(--accent-solid)] bg-[var(--accent-solid)] text-[var(--accent-solid-fg)]"
                          : "border-[var(--border-strong)]"
                      }`}
                    >
                      {on && <Check className="h-3 w-3" />}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs font-medium">{doc.title}</span>
                      <span className="mt-1.5 block text-[11px] leading-relaxed text-[var(--muted-foreground)]">
                        {doc.blurb}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="border-t border-[var(--border)] p-4">
              {meta && (
                <p className="mb-3 text-[11px] text-[var(--muted-foreground)]">
                  {meta.transactionCount.toLocaleString()} transactions in {meta.year}
                  {meta.priorYear ? ` · comparing to ${meta.priorYear}` : ""}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={printPreview}
                  disabled={!selected.length}
                  className="hud-btn hud-btn--primary flex-1 px-4 py-2 text-xs"
                >
                  <Printer className="h-3.5 w-3.5" />
                  print
                </button>
                <button
                  onClick={downloadPdf}
                  disabled={!selected.length || pdfBusy}
                  className="hud-btn hud-btn--secondary px-4 py-2 text-xs"
                >
                  {pdfBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  PDF
                </button>
                <a
                  href={standaloneUrl || "#"}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Open in a new tab"
                  className="hud-btn hud-btn--secondary px-4 py-2 text-xs"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>
          </aside>

          {/* Preview */}
          <div className="min-w-0 flex-1 bg-[var(--surface-alt)]">
            {selected.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 p-10 text-center text-[var(--muted-foreground)]">
                <FileSpreadsheet className="h-7 w-7 opacity-40" />
                <p className="text-sm">Pick a document on the left to preview it.</p>
                <p className="max-w-sm text-xs leading-relaxed">
                  Select several to print them as one packet. Everything is generated from the{" "}
                  {year} budget spreadsheet on the cash basis, and is unaudited.
                </p>
              </div>
            ) : (
              <iframe
                ref={iframeRef}
                key={debouncedUrl}
                src={debouncedUrl}
                title="Financial statement preview"
                className="h-full w-full border-0"
              />
            )}
          </div>
        </div>
      ) : (
        <ClassifyPanel
          year={year}
          onSaved={() => {
            loadCatalog();
            setPreviewNonce((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Classification editor
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// At a glance
// ---------------------------------------------------------------------------

const money0 = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

const TONE: Record<GlanceMetric["tone"], string> = {
  neutral: "text-[var(--foreground)]",
  good: "text-[var(--green-500)]",
  warn: "text-[var(--amber-500)]",
  bad: "text-[var(--danger)]",
};

/** Programs are coloured by position from a fixed palette (names are configurable). */
const PROGRAM_PALETTE = [
  "var(--blue-500)",
  "var(--green-500)",
  "var(--violet-500)",
  "var(--amber-500)",
];
const UNASSIGNED_COLOR = "var(--muted)";

function Panel({ title, subtitle, children }: {
  title: string; subtitle?: string; children: React.ReactNode;
}) {
  return (
    <section className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
      <h3 className="text-xs font-semibold">{title}</h3>
      {subtitle && (
        <p className="mt-0.5 mb-3 text-[11px] leading-relaxed text-[var(--muted-foreground)]">
          {subtitle}
        </p>
      )}
      {!subtitle && <div className="mb-3" />}
      {children}
    </section>
  );
}

const tooltipStyle = {
  background: "var(--surface)",
  border: "1px solid var(--border)",
  borderRadius: 8,
  fontSize: 12,
} as const;

const monthTick = (m: string) =>
  new Date(`${m}-01T00:00:00Z`).toLocaleString("en-US", { month: "short", timeZone: "UTC" });

const monthLabel = (m: string) =>
  m
    ? new Date(`${m}-01T00:00:00Z`).toLocaleString("en-US", {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      })
    : "";

function GlancePanel({ glance, loading, onReview }: {
  glance: Glance | null;
  loading: boolean;
  onReview: () => void;
}) {
  if (loading && !glance) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-[var(--muted-foreground)]" />
      </div>
    );
  }
  if (!glance) {
    return (
      <div className="flex flex-1 items-center justify-center px-6 text-center text-xs text-[var(--muted-foreground)]">
        No summary for this year. Pick a year with a configured spreadsheet.
      </div>
    );
  }

  const fmt = (m: GlanceMetric) =>
    m.format === "money" ? money0(m.value)
      : m.format === "percent" ? `${m.value.toFixed(0)}%`
      : m.value.toLocaleString();

  const programs = glance.programs.filter((p) => p.total > 0);
  const maxProgram = Math.max(1, ...programs.map((p) => p.total));

  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-6">
      {/* Headline metrics */}
      <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(190px,1fr))]">
        {glance.headline.map((m) => (
          <div key={m.key} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
              {m.label}
            </div>
            <div className={`mt-1 font-mono text-xl tabular-nums ${TONE[m.tone]}`}>{fmt(m)}</div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--muted-foreground)]">
              {m.hint}
            </p>
          </div>
        ))}
      </div>

      {/* Needs attention */}
      {glance.flags.length > 0 && (
        <section className="rounded-lg border border-[var(--amber-400)]/40 bg-[var(--amber-400)]/8 p-4">
          <h3 className="flex items-center gap-2 text-xs font-semibold">
            <TriangleAlert className="h-3.5 w-3.5 text-[var(--amber-500)]" />
            Needs attention before this year is filed
          </h3>
          <ul className="mt-2.5 space-y-1.5">
            {glance.flags.map((f) => (
              <li key={f} className="flex gap-2 text-[11px] leading-relaxed text-[var(--foreground)]">
                <span className="text-[var(--muted-foreground)]">·</span>
                <span>{f}</span>
              </li>
            ))}
          </ul>
          <button
            onClick={onReview}
            className="mt-3 text-[11px] font-medium underline hover:text-[var(--accent-solid)]"
          >
            Open Classify →
          </button>
        </section>
      )}

      <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(360px,1fr))]">
        {/* Money in and out by month */}
        <Panel
          title="In and out by month"
          subtitle="Every transaction in the year's book, including grant pass-throughs. Only months that have happened are drawn."
        >
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={glance.monthly}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border-light)" />
              <XAxis dataKey="month" tickFormatter={monthTick} tick={{ fontSize: 10, fill: "var(--muted)" }} />
              <YAxis
                tick={{ fontSize: 10, fill: "var(--muted)" }}
                width={54}
                tickFormatter={(n: number) => `${Math.round(n / 1000)}k`}
              />
              <ChartTooltip
                contentStyle={tooltipStyle}
                formatter={(v, n) => [money0(Number(v ?? 0)), String(n)]}
                labelFormatter={(m) => monthLabel(String(m ?? ""))}
              />
              <Bar dataKey="income" name="In" fill="var(--green-500)" radius={[2, 2, 0, 0]} />
              <Bar dataKey="expense" name="Out" fill="var(--blue-500)" radius={[2, 2, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </Panel>
      </div>

      {/* Program split */}
      <Panel
        title="Where the money went, by program"
        subtitle={
          glance.hasPrograms
            ? "The Program Category on each ledger row, split by which pot of grant money paid for it. Independent of the program/admin/fundraising split on the functional statement."
            : undefined
        }
      >
        {!glance.hasPrograms ? (
          <p className="text-[11px] leading-relaxed text-[var(--muted-foreground)]">
            This year&rsquo;s book has no Program Category column, so there is no program split to show.
            Only the Ledger layout used from 2026 records one.
          </p>
        ) : (
          <div className="space-y-2.5">
            {programs.map((p, i) => {
              const label = p.program ?? "Not assigned to a program";
              const color = p.program ? PROGRAM_PALETTE[i % PROGRAM_PALETTE.length] : UNASSIGNED_COLOR;
              return (
                <div key={label}>
                  <div className="flex items-baseline justify-between gap-3 text-[11px]">
                    <span className={p.program ? "" : "text-[var(--muted-foreground)] italic"}>
                      {label}
                    </span>
                    <span className="font-mono tabular-nums text-[var(--muted-foreground)]">
                      {money0(p.total)}
                    </span>
                  </div>
                  <div className="mt-1 flex h-2.5 overflow-hidden rounded-sm bg-[var(--surface-hover)]">
                    {(["direct", "indirect", "general"] as const).map((k) =>
                      p[k] > 0 ? (
                        <div
                          key={k}
                          title={`${k}: ${money0(p[k])}`}
                          style={{
                            width: `${(p[k] / maxProgram) * 100}%`,
                            background: color,
                            opacity: k === "direct" ? 1 : k === "indirect" ? 0.6 : 0.32,
                          }}
                        />
                      ) : null,
                    )}
                  </div>
                </div>
              );
            })}
            <p className="pt-1 text-[10px] text-[var(--muted-foreground)]">
              Bar segments, darkest first: direct · indirect · general. Bars are scaled
              against the largest program, not against total spend.
            </p>
          </div>
        )}
      </Panel>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Breakdown - pivot the year's expenses on any two dimensions
// ---------------------------------------------------------------------------

const SERIES_COLORS = [
  "var(--blue-500)", "var(--green-500)", "var(--violet-500)", "var(--amber-500)",
  "var(--rose-500)", "var(--cyan-500)", "var(--orange-500)", "var(--teal-500)",
];

/** Sum `amount` into a rows × columns grid, biggest row first. */
function pivot(facts: Fact[], rowDim: FactDimension, colDim: FactDimension) {
  const cells = new Map<string, Map<string, number>>();
  const colTotals = new Map<string, number>();
  for (const f of facts) {
    const r = f[rowDim] || "—";
    const c = f[colDim] || "—";
    const row = cells.get(r) ?? new Map<string, number>();
    row.set(c, (row.get(c) ?? 0) + f.amount);
    cells.set(r, row);
    colTotals.set(c, (colTotals.get(c) ?? 0) + f.amount);
  }
  // Months read chronologically; everything else reads largest-first, which is
  // the order somebody scanning for "where did it go" actually wants.
  const byValue = (a: [string, number], b: [string, number]) => b[1] - a[1];
  const cols = [...colTotals.entries()]
    .sort(colDim === "month" ? (a, b) => a[0].localeCompare(b[0]) : byValue)
    .map(([c]) => c);
  const rows = [...cells.entries()]
    .map(([label, row]) => ({
      label,
      values: cols.map((c) => row.get(c) ?? 0),
      total: [...row.values()].reduce((a, b) => a + b, 0),
    }))
    .sort(rowDim === "month" ? (a, b) => a.label.localeCompare(b.label) : (a, b) => b.total - a.total);
  return { rows, cols, colTotals: cols.map((c) => colTotals.get(c) ?? 0),
           grand: rows.reduce((s, r) => s + r.total, 0) };
}

function DimensionPicker({ label, value, onChange, dims }: {
  label: string;
  value: FactDimension;
  onChange: (v: FactDimension) => void;
  dims: { id: FactDimension; label: string }[];
}) {
  return (
    <label className="flex items-center gap-2 text-xs text-[var(--muted-foreground)]">
      {label}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as FactDimension)}
        className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--foreground)]"
      >
        {dims.map((d) => (
          <option key={d.id} value={d.id}>{d.label}</option>
        ))}
      </select>
    </label>
  );
}

function BreakdownPanel({ facts, dimensions, loading }: {
  facts: Fact[];
  dimensions: { id: FactDimension; label: string }[];
  loading: boolean;
}) {
  const [rowDim, setRowDim] = useState<FactDimension>("line");
  const [colDim, setColDim] = useState<FactDimension>("program");

  const dims = dimensions.length
    ? dimensions
    : ([
        { id: "program", label: "Program" }, { id: "fund", label: "Fund" },
        { id: "line", label: "990 line" }, { id: "category", label: "Category" },
        { id: "month", label: "Month" }, { id: "functional", label: "Function" },
      ] as { id: FactDimension; label: string }[]);

  const grid = useMemo(() => pivot(facts, rowDim, colDim), [facts, rowDim, colDim]);
  const chartData = useMemo(
    () =>
      grid.rows.slice(0, 12).map((r) => {
        const d: Record<string, string | number> = { label: r.label };
        grid.cols.forEach((c, i) => (d[c] = r.values[i]));
        return d;
      }),
    [grid],
  );

  if (loading && !facts.length) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-[var(--muted-foreground)]" />
      </div>
    );
  }
  if (!facts.length) {
    return (
      <div className="flex flex-1 items-center justify-center px-6 text-center text-xs text-[var(--muted-foreground)]">
        No expenses for this year.
      </div>
    );
  }

  const shortCol = (c: string) => (c.length > 22 ? `${c.slice(0, 21)}…` : c);

  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-6">
      <div className="flex flex-wrap items-center gap-4">
        <DimensionPicker label="Rows" value={rowDim} onChange={setRowDim} dims={dims} />
        <DimensionPicker label="Columns" value={colDim} onChange={setColDim} dims={dims} />
        <button
          onClick={() => { setRowDim(colDim); setColDim(rowDim); }}
          className="rounded-md border border-[var(--border)] px-2.5 py-1.5 text-xs text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)]"
        >
          Swap
        </button>
        <span className="ml-auto text-[11px] text-[var(--muted-foreground)]">
          {facts.length.toLocaleString()} expense lines · {money(grid.grand)}
        </span>
      </div>

      {rowDim === colDim ? (
        <p className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4 text-xs text-[var(--muted-foreground)]">
          Rows and columns are the same dimension. Pick two different ones to get a cross-tab.
        </p>
      ) : (
        <>
          <Panel
            title={`${dims.find((d) => d.id === rowDim)?.label} by ${dims.find((d) => d.id === colDim)?.label}`}
            subtitle={
              grid.rows.length > 12
                ? `Chart shows the 12 largest of ${grid.rows.length} rows; the table below has all of them.`
                : undefined
            }
          >
            <ResponsiveContainer width="100%" height={Math.max(240, chartData.length * 26 + 40)}>
              <BarChart data={chartData} layout="vertical" margin={{ left: 8, right: 16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-light)" horizontal={false} />
                <XAxis
                  type="number"
                  tick={{ fontSize: 10, fill: "var(--muted)" }}
                  tickFormatter={(n: number) => `${Math.round(n / 1000)}k`}
                />
                <YAxis
                  type="category"
                  dataKey="label"
                  width={190}
                  tick={{ fontSize: 10, fill: "var(--muted)" }}
                  tickFormatter={(v: string) => (v.length > 30 ? `${v.slice(0, 29)}…` : v)}
                />
                <ChartTooltip
                  contentStyle={tooltipStyle}
                  formatter={(v, n) => [money0(Number(v ?? 0)), String(n)]}
                />
                {grid.cols.map((c, i) => (
                  <Bar key={c} dataKey={c} stackId="a" fill={SERIES_COLORS[i % SERIES_COLORS.length]} />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </Panel>

          <div className="overflow-x-auto rounded-lg border border-[var(--border)] bg-[var(--surface)]">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] uppercase tracking-wider text-[var(--muted-foreground)]">
                  <th className="px-3 py-2.5 text-left font-medium">
                    {dims.find((d) => d.id === rowDim)?.label}
                  </th>
                  {grid.cols.map((c, i) => (
                    <th key={c} className="px-3 py-2.5 text-right font-medium whitespace-nowrap" title={c}>
                      <span
                        className="inline-block h-2 w-2 rounded-sm align-middle"
                        style={{ background: SERIES_COLORS[i % SERIES_COLORS.length] }}
                      />{" "}
                      {shortCol(c)}
                    </th>
                  ))}
                  <th className="px-3 py-2.5 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody>
                {grid.rows.map((r) => (
                  <tr key={r.label} className="border-b border-[var(--border)] last:border-0">
                    <td className="px-3 py-2 whitespace-nowrap" title={r.label}>{r.label}</td>
                    {r.values.map((v, i) => (
                      <td
                        key={i}
                        className={`px-3 py-2 text-right font-mono tabular-nums ${
                          v === 0 ? "text-[var(--muted-foreground)]/40" : ""
                        }`}
                      >
                        {v === 0 ? "—" : money(v)}
                      </td>
                    ))}
                    <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold">
                      {money(r.total)}
                    </td>
                  </tr>
                ))}
                <tr className="border-t border-[var(--border-strong)] font-semibold">
                  <td className="px-3 py-2.5">Total</td>
                  {grid.colTotals.map((v, i) => (
                    <td key={i} className="px-3 py-2.5 text-right font-mono tabular-nums">{money(v)}</td>
                  ))}
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums">{money(grid.grand)}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <p className="text-[11px] leading-relaxed text-[var(--muted-foreground)]">
            Expenses only, for the selected year. Function is the split each category is mostly
            charged to; the exact program / management / fundraising percentages stay on the
            Statement of Functional Expenses, which is where they are auditable.
          </p>
        </>
      )}
    </div>
  );
}

function ClassifyPanel({ year, onSaved }: { year: number; onSaved: () => void }) {
  const canEdit = useCanEdit("financials");
  const [lines, setLines] = useState<FunctionalLine[]>([]);
  const [totals, setTotals] = useState<FunctionalTotals | null>(null);
  const [gaps, setGaps] = useState<FunctionalGap[]>([]);
  const [org, setOrg] = useState<OrgProfile | null>(null);
  const [orgDraft, setOrgDraft] = useState<OrgProfile | null>(null);
  const [programs, setPrograms] = useState<ProgramConfig[]>([]);
  const [programsDraft, setProgramsDraft] = useState<ProgramConfig[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingOrg, setSavingOrg] = useState(false);
  const [savingPrograms, setSavingPrograms] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/financials/classifications?year=${year}`);
      const data = await res.json();
      setLines(data.lines ?? []);
      setTotals(data.totals ?? null);
      setGaps(data.gaps ?? []);
      setOrg(data.org ?? null);
      setOrgDraft(data.org ?? null);
      setPrograms(data.programs ?? []);
      setProgramsDraft(data.programs ?? []);
    } catch {
      toast.error("Couldn't load the classification");
    } finally {
      setLoading(false);
    }
  }, [year]);

  useEffect(() => {
    load();
  }, [load]);

  const saveOrg = async () => {
    if (!orgDraft) return;
    setSavingOrg(true);
    try {
      const res = await fetch("/api/financials/classifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ org: orgDraft }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Save failed");
      setOrg(data.org);
      setOrgDraft(data.org);
      toast.success("Organization details saved");
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSavingOrg(false);
    }
  };

  const savePrograms = async () => {
    // Drop blank-named rows before saving.
    const clean = programsDraft.filter((p) => p.name.trim().length > 0);
    setSavingPrograms(true);
    try {
      const res = await fetch("/api/financials/classifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ programs: clean }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Save failed");
      setPrograms(data.programs);
      setProgramsDraft(data.programs);
      toast.success("Programs saved");
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSavingPrograms(false);
    }
  };

  const orgDirty = !!org && !!orgDraft && JSON.stringify(org) !== JSON.stringify(orgDraft);
  const programsDirty = JSON.stringify(programs) !== JSON.stringify(programsDraft);
  const noProgram = gaps.filter((g) => g.reason === "no-program");
  const noCode = gaps.filter((g) => g.reason === "no-code");
  const showUnc = !!totals && totals.unclassified > 0;

  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-6">
      {!canEdit && (
        <div className="rounded-lg border border-[var(--border)] bg-surface-alt px-3 py-2 text-[11px] text-[var(--muted-foreground)]">
          You have view-only access to Paperwork — editing is disabled.
        </div>
      )}
      {/* Organization details - still ours to set; nothing in the sheet holds them */}
      <section className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Building2 className="h-4 w-4 text-[var(--muted-foreground)]" />
          Organization details
        </h2>
        <p className="mt-0.5 text-[11px] text-[var(--muted-foreground)]">
          Printed in the header of every statement.
        </p>
        <div className="mt-3 grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(220px,1fr))]">
          {([
            ["name", "Legal name"],
            ["ein", "EIN"],
            ["address", "Address"],
            ["fiscalYearEnd", "Fiscal year end"],
            ["preparedBy", "Prepared by"],
            ["reviewerA", "Reviewer A name"],
            ["reviewerB", "Reviewer B name"],
          ] as const).map(([k, label]) => (
            <label key={k} className="flex flex-col gap-1 text-[11px] text-[var(--muted-foreground)]">
              {label}
              <input
                value={orgDraft?.[k] ?? ""}
                disabled={!canEdit}
                onChange={(e) => setOrgDraft((d) => (d ? { ...d, [k]: e.target.value } : d))}
                className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--foreground)] disabled:opacity-60"
              />
            </label>
          ))}
        </div>
        {orgDirty && canEdit && (
          <button
            onClick={saveOrg}
            disabled={savingOrg}
            className="mt-3 rounded-md bg-[var(--accent-solid)] px-3 py-1.5 text-xs text-[var(--accent-solid-fg)] disabled:opacity-60"
          >
            {savingOrg ? "Saving…" : "Save details"}
          </button>
        )}
      </section>

      {/* Programs - the taxonomy, editable here */}
      <section className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Building2 className="h-4 w-4 text-[var(--muted-foreground)]" />
          Programs
        </h2>
        <p className="mt-0.5 max-w-[80ch] text-[11px] leading-relaxed text-[var(--muted-foreground)]">
          The programs your ledger records in its Program Category column, and how each maps to a
          Form 990 functional column. A program&rsquo;s spend lands in program services, management
          &amp; general, or fundraising accordingly. Indirect-fund spend is always management &amp;
          general regardless. A row whose Program Category matches nothing here is reported as
          unclassified.
        </p>
        <div className="mt-3 space-y-2">
          {programsDraft.length === 0 && (
            <p className="text-[11px] text-[var(--muted-foreground)]">
              No programs configured yet — every row is reported as unclassified until you add them.
            </p>
          )}
          {programsDraft.map((p, i) => (
            <div key={i} className="flex items-center gap-2">
              <input
                value={p.name}
                placeholder="Program name"
                disabled={!canEdit}
                onChange={(e) =>
                  setProgramsDraft((ps) => ps.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))
                }
                className="flex-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--foreground)] disabled:opacity-60"
              />
              <select
                value={p.fn}
                disabled={!canEdit}
                onChange={(e) =>
                  setProgramsDraft((ps) =>
                    ps.map((x, j) => (j === i ? { ...x, fn: e.target.value as ProgramFunction } : x)),
                  )
                }
                className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--foreground)] disabled:opacity-60"
              >
                {PROGRAM_FUNCTIONS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
              {canEdit && (
                <button
                  onClick={() => setProgramsDraft((ps) => ps.filter((_, j) => j !== i))}
                  className="rounded-md px-2 py-1.5 text-[11px] text-[var(--muted-foreground)] hover:text-red-500"
                  aria-label="Remove program"
                >
                  Remove
                </button>
              )}
            </div>
          ))}
        </div>
        <div className="mt-3 flex items-center gap-2">
          {canEdit && (
            <button
              onClick={() => setProgramsDraft((ps) => [...ps, { name: "", fn: "program" }])}
              className="rounded-md border border-[var(--border)] px-3 py-1.5 text-xs text-[var(--foreground)]"
            >
              ＋ Add program
            </button>
          )}
          {programsDirty && canEdit && (
            <button
              onClick={savePrograms}
              disabled={savingPrograms}
              className="rounded-md bg-[var(--accent-solid)] px-3 py-1.5 text-xs text-[var(--accent-solid-fg)] disabled:opacity-60"
            >
              {savingPrograms ? "Saving…" : "Save programs"}
            </button>
          )}
        </div>
      </section>

      {/* How the ledger classifies - natural line derived, function from Programs above */}
      <section className="rounded-lg border border-[var(--border)] bg-[var(--surface)]">
        <div className="border-b border-[var(--border)] p-4">
          <h2 className="text-sm font-semibold">Functional classification — {year}</h2>
          <p className="mt-1 max-w-[80ch] text-[11px] leading-relaxed text-[var(--muted-foreground)]">
            The Form 990 line for each row is the expense code in <strong>column F</strong>. The
            function follows the fund and the Program Category: indirect-fund spend is management
            &amp; general (an indirect pool is by definition the costs not attributable to a
            program), and every other row is classified by its program&rsquo;s function set in
            <strong> Programs</strong> above. A row whose Program Category isn&rsquo;t configured is
            reported as unclassified.
          </p>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-14">
            <Loader2 className="h-5 w-5 animate-spin text-[var(--muted-foreground)]" />
          </div>
        ) : !lines.length ? (
          <p className="p-6 text-xs text-[var(--muted-foreground)]">No expenses for {year}.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] uppercase tracking-wider text-[var(--muted-foreground)]">
                  <th className="px-4 py-3 text-left font-medium">Form 990 line</th>
                  <th className="px-4 py-3 text-right font-medium">Program</th>
                  <th className="px-4 py-3 text-right font-medium">Mgmt &amp; general</th>
                  <th className="px-4 py-3 text-right font-medium">Fundraising</th>
                  {showUnc && <th className="px-4 py-3 text-right font-medium">Unclassified</th>}
                  <th className="px-4 py-3 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.naturalLine} className="border-b border-[var(--border)] last:border-0">
                    <td className="px-4 py-2.5">{l.label}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{money(l.program)}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{money(l.mg)}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{money(l.fundraising)}</td>
                    {showUnc && (
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[var(--amber-500)]">
                        {l.unclassified ? money(l.unclassified) : "—"}
                      </td>
                    )}
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">
                      {money(l.total)}
                    </td>
                  </tr>
                ))}
                {totals && (
                  <tr className="border-t border-[var(--border-strong)] font-semibold">
                    <td className="px-4 py-3">Total</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{money(totals.program)}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{money(totals.mg)}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{money(totals.fundraising)}</td>
                    {showUnc && (
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[var(--amber-500)]">
                        {money(totals.unclassified)}
                      </td>
                    )}
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{money(totals.total)}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* What the sheet cannot answer */}
      {!loading && gaps.length > 0 && (
        <section className="rounded-lg border border-[var(--amber-400)]/40 bg-[var(--amber-400)]/8 p-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <TriangleAlert className="h-4 w-4 text-[var(--amber-500)]" />
            Rows the ledger doesn&rsquo;t classify
          </h2>
          {noProgram.length > 0 && (
            <>
              <p className="mt-2 text-[11px] leading-relaxed text-[var(--muted-foreground)]">
                No <strong>Program Category</strong> (column D), so the book doesn&rsquo;t say which
                function these belong to. They sit in their own column on the statements, and Form 990
                Part IX has nowhere to put them.
              </p>
              <GapList gaps={noProgram} />
            </>
          )}
          {noCode.length > 0 && (
            <>
              <p className="mt-3 text-[11px] leading-relaxed text-[var(--muted-foreground)]">
                No <strong>expense code</strong> (column F), so the 990 line is inferred from the
                category rather than recorded. These are still classified by function.
              </p>
              <GapList gaps={noCode} />
            </>
          )}
        </section>
      )}
    </div>
  );
}

function GapList({ gaps }: { gaps: FunctionalGap[] }) {
  return (
    <ul className="mt-2 space-y-1">
      {gaps.slice(0, 12).map((g) => (
        <li key={`${g.reason}|${g.bucket}|${g.category}`} className="flex items-baseline gap-3 text-[11px]">
          <span className="font-mono tabular-nums text-[var(--muted-foreground)]">{money(g.amount)}</span>
          <span>{g.category || "Uncategorized"}</span>
          <span className="text-[var(--muted-foreground)]">
            {FUND_LABEL[g.bucket] ?? g.bucket} &middot; {g.rows} row{g.rows === 1 ? "" : "s"}
          </span>
        </li>
      ))}
      {gaps.length > 12 && (
        <li className="text-[11px] text-[var(--muted-foreground)]">
          &hellip; and {gaps.length - 12} more
        </li>
      )}
    </ul>
  );
}
