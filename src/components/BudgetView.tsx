"use client";

import { useState, useMemo, useEffect, useCallback } from "react";
import { toast } from "sonner";
import {
  Search,
  ChevronDown,
  ExternalLink,
  RefreshCw,
  AlertTriangle,
  CircleAlert,
  FileText,
  Loader2,
  TriangleAlert,
  CheckCircle2,
  Info,
  TrendingUp,
  Shield,
  Wallet,
  DollarSign,
  LayoutDashboard,
  Bot,
} from "lucide-react";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type Bucket = "direct" | "indirect" | "general";

interface Transaction {
  id: string;
  date: string;
  description: string;
  category: string;
  amount: number;
  type: "income" | "expense";
  bucket: Bucket;
  transferReference?: string;
}

interface BucketSummary {
  bucket: Bucket;
  label: string;
  allocated: number;
  spent: number;
  remaining: number;
}

// A confirmed-projection line from the "Confirmed Projected" tab.
// credit = expected inflow, debit = expected outflow, date = estimated month it lands.
interface ConfirmedProjection {
  description: string;
  date: string;
  credit: number;
  debit: number;
}

// Total bank balance at a point in time, from the Balances history.
interface BalanceHistoryPoint {
  date: string;
  balance: number;
}

// Components behind the General Fund "current" balance.
interface GeneralFundDetail {
  accountBalance: number; // total bank balance across accounts
  accountBalances: { account: string; balance: number }[];
}

// ---------------------------------------------------------------------------
// Mock data - will be replaced with Google Sheets API
// ---------------------------------------------------------------------------

// Empty fallbacks when Google Sheets isn't connected
const EMPTY_BUCKETS: BucketSummary[] = [
  { bucket: "direct", label: "Direct Funds", allocated: 0, spent: 0, remaining: 0 },
  { bucket: "indirect", label: "Indirect Funds", allocated: 0, spent: 0, remaining: 0 },
  { bucket: "general", label: "General Funds", allocated: 0, spent: 0, remaining: 0 },
];

const BUCKET_LABELS: Record<Bucket, string> = {
  direct: "Direct",
  indirect: "Indirect",
  general: "General",
};

const BUCKET_COLORS: Record<Bucket, { bg: string; fill: string; text: string; ring: string; badge: string }> = {
  direct: {
    bg: "bg-violet-50 dark:bg-violet-950/20",
    fill: "bg-violet-500",
    text: "text-violet-700 dark:text-violet-300",
    ring: "ring-violet-200 dark:ring-violet-800",
    badge: "bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-300",
  },
  indirect: {
    bg: "bg-sky-50 dark:bg-sky-950/20",
    fill: "bg-sky-500",
    text: "text-sky-700 dark:text-sky-300",
    ring: "ring-sky-200 dark:ring-sky-800",
    badge: "bg-sky-100 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300",
  },
  general: {
    bg: "bg-amber-50 dark:bg-amber-950/20",
    fill: "bg-amber-500",
    text: "text-amber-700 dark:text-amber-300",
    ring: "ring-amber-200 dark:ring-amber-800",
    badge: "bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300",
  },
};

const CATEGORIES = ["All", "Payroll", "Events", "Supplies", "Program Materials", "Software", "Restricted Grant", "Grants", "Donations", "Travel"];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fmt(n: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(n);
}

function fmtExact(n: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2 }).format(n);
}

// ---------------------------------------------------------------------------
// General fund projection model (shared by the card + the projection chart so
// the "projected balance" number is identical in both). Projects 12 months of
// general-fund balance from today, BURN-ONLY:
//   - subtract general-fund BURN (general bucket expenses only), spread evenly
//     as a flat 1/12 of the annual total each month,
//   - add dated confirmed items (sheet Confirmed Projected + awarded grants + won deals).
// Recurring general income is intentionally NOT assumed - this is a drain-down
// view ("how fast does the general fund deplete at our spending rate?").
// ---------------------------------------------------------------------------

function projectGeneralFund(
  transactions: Transaction[],
  currentBalance: number,
  confirmedProjections: ConfirmedProjection[],
) {
  const general = transactions.filter((t) => t.bucket === "general");
  const months = new Set<string>();
  for (const t of general) {
    const mo = t.date.slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(mo)) months.add(mo);
  }
  const moCount = Math.max(months.size, 1);
  // Burn includes general-fund expenses only, never direct or indirect funds.
  const totalBurn = general.filter((t) => t.type === "expense").reduce((s, t) => s + Math.abs(t.amount), 0);
  const avgBurn = totalBurn / moCount;

  const confirmedByMonth = new Map<string, number>();
  for (const p of confirmedProjections) {
    if (!/^\d{4}-\d{2}/.test(p.date)) continue;
    const mo = p.date.slice(0, 7);
    confirmedByMonth.set(mo, (confirmedByMonth.get(mo) || 0) + p.credit - p.debit);
  }

  // Flat monthly burn: spread the annual total evenly across the 12 months.
  const annualBurn = avgBurn * 12;
  const now = new Date();
  const deltas = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const monthBurn = annualBurn / 12;
    return {
      label: d.toLocaleDateString("en-US", { month: "short", year: "2-digit" }),
      delta: -monthBurn + (confirmedByMonth.get(key) || 0),
    };
  });
  const points = deltas.map((m, i) => ({
    month: m.label,
    balance: currentBalance + deltas.slice(0, i + 1).reduce((s, x) => s + x.delta, 0),
  }));
  return {
    points,
    avgBurn,
    endBalance: points.length ? points[points.length - 1].balance : currentBalance,
    goesNegativeIdx: points.findIndex((p) => p.balance < 0),
    recoversIdx: points.findIndex((p) => p.balance >= 0),
  };
}

// ---------------------------------------------------------------------------
// General fund card - balance-oriented (current → confirmed → burn → projected).
// The headline "projected balance" is the 12-month forward figure, so it bakes
// in the general-fund burn rate, not just confirmed one-off items.
// ---------------------------------------------------------------------------

function GeneralFundCard({ data, transactions, confirmedProjections, detail }: {
  data: BucketSummary;
  transactions: Transaction[];
  confirmedProjections: ConfirmedProjection[];
  detail?: GeneralFundDetail;
}) {
  const c = BUCKET_COLORS.general;
  const current = data.remaining;              // account balance
  const confirmedNet = data.allocated - current;
  const proj = useMemo(
    () => projectGeneralFund(transactions, current, confirmedProjections),
    [transactions, current, confirmedProjections],
  );
  const projected = proj.endBalance;           // 12-month forward balance (burn-only)
  const projNeg = projected < 0;
  const curNeg = current < 0;

  return (
    <div className={`rounded-xl border border-border bg-surface p-5 ${projNeg ? "ring-1 ring-red-200 dark:ring-red-900" : ""}`}>
      <div className="mb-1 flex items-center justify-between">
        <span className={`text-xs font-semibold  ${c.text}`}>{data.label}</span>
        {projNeg && <AlertTriangle className="h-3.5 w-3.5 text-red-500" />}
      </div>
      <p className={`text-2xl font-bold ${projNeg ? "text-red-500 dark:text-red-400" : "text-foreground"}`}>{fmt(projected)}</p>
      <p className="mt-0.5 text-xs text-muted">projected balance (12 mo)</p>
      <div className="mt-3 space-y-1 border-t border-border/50 pt-2 text-xs">
        {detail && (
          <>
            <div className="flex justify-between">
              <span className="text-muted">Account balance</span>
              <span className="font-mono text-foreground">{fmt(detail.accountBalance)}</span>
            </div>
            {detail.accountBalances.length > 1 && detail.accountBalances.map((a) => (
              <div key={a.account} className="flex justify-between pl-3 text-[11px] text-muted/70">
                <span className="truncate">{a.account}</span>
                <span className="font-mono">{fmt(a.balance)}</span>
              </div>
            ))}
          </>
        )}
        <div className="flex justify-between font-medium">
          <span className="text-muted">Current balance</span>
          <span className={`font-mono ${curNeg ? "text-red-500 dark:text-red-400" : "text-foreground"}`}>{fmt(current)}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted">Confirmed (net)</span>
          <span className={`font-mono ${confirmedNet >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-500 dark:text-red-400"}`}>
            {confirmedNet >= 0 ? "+" : "−"}{fmt(Math.abs(confirmedNet))}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted">General burn</span>
          <span className="font-mono text-red-500 dark:text-red-400">−{fmt(proj.avgBurn)}/mo</span>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// General fund deep-dive
// ---------------------------------------------------------------------------

function GeneralFundSection({ transactions, confirmedProjections = [] }: { transactions: Transaction[]; confirmedProjections?: ConfirmedProjection[] }) {
  const general = transactions.filter((t) => t.bucket === "general");

  // Confirmed upcoming outflows from the "Confirmed Projected" tab (one-off known expenses).
  const confirmedDebit = confirmedProjections.reduce((s, p) => s + p.debit, 0);

  // Group by month - only valid YYYY-MM dates
  const byMonth = useMemo(() => {
    const map = new Map<string, { income: number; expense: number }>();
    for (const t of general) {
      const mo = t.date.slice(0, 7); // YYYY-MM
      if (!/^\d{4}-\d{2}$/.test(mo)) continue;
      const entry = map.get(mo) || { income: 0, expense: 0 };
      if (t.type === "income") entry.income += t.amount;
      else entry.expense += Math.abs(t.amount);
      map.set(mo, entry);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [general]);

  const monthCount = Math.max(byMonth.length, 1);
  const totalIncome = general.filter((t) => t.type === "income").reduce((s, t) => s + t.amount, 0);
  const totalExpense = general.filter((t) => t.type === "expense").reduce((s, t) => s + Math.abs(t.amount), 0);
  const avgRevenue = totalIncome / monthCount;
  const avgBurn = totalExpense / monthCount;
  const netMonthly = avgRevenue - avgBurn;
  // 12 months of run-rate burn plus any confirmed one-off outflows already on the books.
  const projected12 = avgBurn * 12 + confirmedDebit;

  // Category breakdowns
  const expenseByCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of general) {
      if (t.type === "expense") map.set(t.category, (map.get(t.category) || 0) + Math.abs(t.amount));
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [general]);

  const incomeByCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of general) {
      if (t.type === "income") map.set(t.category, (map.get(t.category) || 0) + t.amount);
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [general]);

  const expenseTotal = expenseByCategory.reduce((s, [, v]) => s + v, 0);

  // Monthly bar chart max
  const chartMax = Math.max(...byMonth.flatMap(([, d]) => [d.income, d.expense]), 1);

  return (
    <div className="rounded-xl border border-border bg-surface">
      <div className="border-b border-border px-5 py-3">
        <h3 className="text-xs font-semibold text-amber-700 dark:text-amber-400">General Fund Analysis</h3>
      </div>

      <div className="p-5">
        {/* Stat row */}
        <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <MiniStat label="Avg Monthly Revenue" value={fmt(avgRevenue)} color="emerald" />
          <MiniStat label="Avg Monthly Burn" value={fmt(avgBurn)} color="red" />
          <MiniStat
            label="Net Monthly"
            value={`${netMonthly >= 0 ? "+" : ""}${fmt(netMonthly)}`}
            color={netMonthly >= 0 ? "emerald" : "red"}
          />
          <MiniStat label="Projected 12-Mo Cost" value={fmt(projected12)} color="amber" />
        </div>

        {/* Monthly trend chart */}
        <div className="mb-5">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold text-muted">Monthly Trend</span>
            <div className="flex items-center gap-4 text-xs text-muted">
              <span className="flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-sm bg-emerald-400" /> Revenue</span>
              <span className="flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-sm bg-red-300" /> Expenses</span>
              <span className="flex items-center gap-1"><span className="inline-block h-1.5 w-3 border-t-2 border-dashed border-muted/40" /> Net</span>
            </div>
          </div>
          <div className="flex items-end gap-2" style={{ height: 100 }}>
            {byMonth.map(([mo, d]) => {
              const net = d.income - d.expense;
              const label = new Date(mo + "-15").toLocaleDateString("en-US", { month: "short" });
              return (
                <div key={mo} className="flex flex-1 flex-col items-center gap-0.5">
                  <div className="flex w-full items-end justify-center gap-0.5" style={{ height: 76 }}>
                    <div
                      className="w-4 rounded-t bg-emerald-400/80 dark:bg-emerald-500/70"
                      style={{ height: `${(d.income / chartMax) * 100}%`, minHeight: 2 }}
                      title={`Revenue: ${fmt(d.income)}`}
                    />
                    <div
                      className="w-4 rounded-t bg-red-300/80 dark:bg-red-400/70"
                      style={{ height: `${(d.expense / chartMax) * 100}%`, minHeight: 2 }}
                      title={`Expenses: ${fmt(d.expense)}`}
                    />
                  </div>
                  <span className={`text-xs font-mono font-medium ${net >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-500 dark:text-red-400"}`}>
                    {net >= 0 ? "+" : ""}{fmt(net)}
                  </span>
                  <span className="text-xs text-muted">{label}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Category breakdowns side by side */}
        <div className="grid grid-cols-2 gap-6">
          <div>
            <span className="mb-2.5 block text-xs font-semibold text-emerald-600 dark:text-emerald-400">Revenue Sources</span>
            <div className="space-y-2">
              {incomeByCategory.map(([cat, amount]) => {
                const pct = totalIncome > 0 ? (amount / totalIncome) * 100 : 0;
                return (
                  <div key={cat}>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-foreground">{cat}</span>
                      <div className="flex items-baseline gap-2">
                        <span className="text-xs text-muted">{pct.toFixed(0)}%</span>
                        <span className="font-mono font-medium text-emerald-600 dark:text-emerald-400">{fmt(amount)}</span>
                      </div>
                    </div>
                    <div className="mt-1 h-1 overflow-hidden rounded-full bg-surface-alt">
                      <div className="h-full rounded-full bg-emerald-400 dark:bg-emerald-500" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
              <div className="mt-1 flex items-center justify-between border-t border-border/50 pt-2 text-xs">
                <span className="font-medium text-foreground">Total</span>
                <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">{fmt(totalIncome)}</span>
              </div>
            </div>
          </div>
          <div>
            <span className="mb-2.5 block text-xs font-semibold text-amber-600 dark:text-amber-400">Expense Categories</span>
            <div className="space-y-2">
              {expenseByCategory.map(([cat, amount]) => {
                const pct = expenseTotal > 0 ? (amount / expenseTotal) * 100 : 0;
                return (
                  <div key={cat}>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-foreground">{cat}</span>
                      <div className="flex items-baseline gap-2">
                        <span className="text-xs text-muted">{pct.toFixed(0)}%</span>
                        <span className="font-mono font-medium text-amber-600 dark:text-amber-400">{fmt(amount)}</span>
                      </div>
                    </div>
                    <div className="mt-1 h-1 overflow-hidden rounded-full bg-amber-100 dark:bg-amber-900/30">
                      <div className="h-full rounded-full bg-amber-400 dark:bg-amber-500" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
              <div className="mt-1 flex items-center justify-between border-t border-border/50 pt-2 text-xs">
                <span className="font-medium text-foreground">Total</span>
                <span className="font-mono font-bold text-red-500 dark:text-red-400">{fmt(expenseTotal)}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function MiniStat({ label, value, color }: { label: string; value: string; color: "emerald" | "red" | "amber" }) {
  const styles = {
    emerald: { bg: "bg-emerald-50 border-emerald-200 dark:bg-emerald-950/20 dark:border-emerald-800", text: "text-emerald-600 dark:text-emerald-400" },
    red: { bg: "bg-red-50 border-red-200 dark:bg-red-950/20 dark:border-red-800", text: "text-red-500 dark:text-red-400" },
    amber: { bg: "bg-amber-50 border-amber-200 dark:bg-amber-950/20 dark:border-amber-800", text: "text-amber-600 dark:text-amber-400" },
  };
  const s = styles[color];
  return (
    <div className={`rounded-lg border px-3 py-2.5 ${s.bg}`}>
      <span className="block text-xs font-semibold text-muted">{label}</span>
      <span className={`block text-lg font-bold ${s.text}`}>{value}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Confirmed projections - why the General Funds "projected" number differs
// ---------------------------------------------------------------------------

function ConfirmedProjectionsPanel({ items, currentBalance }: { items: ConfirmedProjection[]; currentBalance: number }) {
  // Sort by est. date and carry a running balance forward from today's balance.
  const rows = useMemo(() => {
    const sorted = [...items]
      .filter((p) => p.credit > 0 || p.debit > 0)
      .sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999"));
    const nets = sorted.map((p) => p.credit - p.debit);
    return sorted.map((p, i) => ({
      ...p,
      net: nets[i],
      running: currentBalance + nets.slice(0, i + 1).reduce((s, n) => s + n, 0),
    }));
  }, [items, currentBalance]);

  const totalCredit = items.reduce((s, p) => s + p.credit, 0);
  const totalDebit = items.reduce((s, p) => s + p.debit, 0);
  const projected = currentBalance + totalCredit - totalDebit;

  if (rows.length === 0) return null;

  return (
    <div className="rounded-xl border border-border bg-surface">
      <div className="flex items-center justify-between border-b border-border px-5 py-3">
        <h3 className="text-xs font-semibold text-muted">Confirmed Projections</h3>
        <span className="text-xs text-muted">General fund &middot; why projected differs from current</span>
      </div>
      <div className="p-5">
        {/* Bridge: current → +in → −out → projected */}
        <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <MiniStat label="Current Balance" value={fmt(currentBalance)} color={currentBalance < 0 ? "red" : "emerald"} />
          <MiniStat label="Confirmed In" value={`+${fmt(totalCredit)}`} color="emerald" />
          <MiniStat label="Confirmed Out" value={`−${fmt(totalDebit)}`} color="red" />
          <MiniStat label="Projected" value={fmt(projected)} color={projected < 0 ? "red" : "amber"} />
        </div>
        <div className="overflow-x-auto">
        <table className="min-w-[560px] w-full text-sm">
          <thead>
            <tr className="border-b border-border text-xs font-semibold text-muted">
              <th className="py-2 text-left">Est. Date</th>
              <th className="py-2 text-left">Description</th>
              <th className="py-2 text-right">Amount</th>
              <th className="py-2 text-right">Running Balance</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p, i) => (
              <tr key={i} className="border-b border-border/40 last:border-0">
                <td className="py-2 text-muted">
                  {p.date ? new Date(p.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", year: "numeric" }) : "-"}
                </td>
                <td className="py-2 font-medium text-foreground">{p.description}</td>
                <td className={`py-2 text-right font-mono ${p.net >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-500 dark:text-red-400"}`}>
                  {p.net >= 0 ? "+" : "−"}{fmt(Math.abs(p.net))}
                </td>
                <td className={`py-2 text-right font-mono font-medium ${p.running < 0 ? "text-red-500 dark:text-red-400" : "text-foreground"}`}>
                  {fmt(p.running)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// General fund projection - forward balance trajectory from today's balance,
// applying average monthly general cash flow + dated confirmed items. Answers
// "how long does the general fund last at our current spending?"
// ---------------------------------------------------------------------------

function GeneralFundProjection({ transactions, generalBucket, confirmedProjections }: {
  transactions: Transaction[];
  generalBucket: BucketSummary;
  confirmedProjections: ConfirmedProjection[];
}) {
  const forecast = useMemo(
    () => projectGeneralFund(transactions, generalBucket.remaining, confirmedProjections),
    [transactions, generalBucket, confirmedProjections],
  );

  if (forecast.points.length === 0) return null;
  const startNeg = generalBucket.remaining < 0;
  const maxAbs = Math.max(...forecast.points.map((p) => Math.abs(p.balance)), 1);

  return (
    <div className="rounded-xl border border-border bg-surface p-5">
      <div className="mb-1 flex items-center justify-between">
        <h3 className="text-xs font-semibold text-muted">General Fund Projection</h3>
        <span className="text-xs text-muted">12 months &middot; monthly burn + confirmed items</span>
      </div>
      <div className="mb-3 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-xs text-muted">
        <span>Start <span className={`font-mono font-semibold ${startNeg ? "text-red-500 dark:text-red-400" : "text-foreground"}`}>{fmt(generalBucket.remaining)}</span></span>
        <span>General burn <span className="font-mono font-semibold text-red-500 dark:text-red-400">−{fmt(forecast.avgBurn)}/mo</span></span>
      </div>
      <div className="flex items-end gap-1.5" style={{ height: 120 }}>
        {forecast.points.map((p, i) => {
          const isNeg = p.balance < 0;
          const h = (Math.abs(p.balance) / maxAbs) * 100;
          return (
            <div key={i} className="flex flex-1 flex-col items-center gap-0.5">
              <div className="flex w-full items-end justify-center" style={{ height: 88 }}>
                <div
                  className={`w-full max-w-6 rounded-t ${isNeg ? "bg-red-300 dark:bg-red-400/70" : "bg-emerald-400/80 dark:bg-emerald-500/70"}`}
                  style={{ height: `${h}%`, minHeight: 2 }}
                  title={`${p.month}: ${fmt(p.balance)}`}
                />
              </div>
              <span className={`font-mono text-[10px] ${isNeg ? "text-red-500" : "text-emerald-600 dark:text-emerald-400"}`}>{fmt(p.balance)}</span>
              <span className="text-[10px] text-muted">{p.month}</span>
            </div>
          );
        })}
      </div>
      {startNeg && forecast.recoversIdx >= 0 ? (
        <p className="mt-3 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-400">
          Recovers to positive in {forecast.points[forecast.recoversIdx].month} with confirmed income.
        </p>
      ) : !startNeg && forecast.goesNegativeIdx >= 0 ? (
        <p className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-400">
          Projected to go negative in {forecast.points[forecast.goesNegativeIdx].month} at the current spending rate.
        </p>
      ) : startNeg ? (
        <p className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-400">
          Stays negative for the next 12 months without additional revenue.
        </p>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Balance history - total bank balance over time (from Balances)
// ---------------------------------------------------------------------------

function BalanceHistoryChart({ history }: { history: BalanceHistoryPoint[] }) {
  const points = useMemo(
    () => history.filter((p) => /^\d{4}-\d{2}-\d{2}/.test(p.date)).sort((a, b) => a.date.localeCompare(b.date)),
    [history],
  );
  if (points.length < 2) return null;

  const W = 800;
  const H = 200;
  const PAD = 8;
  const balances = points.map((p) => p.balance);
  const min = Math.min(...balances, 0);
  const max = Math.max(...balances, 1);
  const span = max - min || 1;
  const x = (i: number) => PAD + (i / (points.length - 1)) * (W - PAD * 2);
  const y = (v: number) => PAD + (1 - (v - min) / span) * (H - PAD * 2);
  const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.balance).toFixed(1)}`).join(" ");
  const area = `${line} L${x(points.length - 1).toFixed(1)},${(H - PAD).toFixed(1)} L${x(0).toFixed(1)},${(H - PAD).toFixed(1)} Z`;
  const zeroY = y(0);

  const first = points[0];
  const last = points[points.length - 1];
  const delta = last.balance - first.balance;

  return (
    <div className="rounded-xl border border-border bg-surface p-5">
      <div className="mb-1 flex items-center justify-between">
        <h3 className="text-xs font-semibold text-muted">Bank Balance Over Time</h3>
        <span className="text-xs text-muted">All accounts</span>
      </div>
      <div className="mb-3 flex items-baseline gap-3">
        <span className="text-2xl font-bold text-foreground">{fmt(last.balance)}</span>
        <span className={`text-xs font-medium ${delta >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-500 dark:text-red-400"}`}>
          {delta >= 0 ? "▲" : "▼"} {fmt(Math.abs(delta))} since {new Date(first.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", year: "numeric" })}
        </span>
      </div>
      <div className="w-full overflow-x-auto">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-40 w-full" role="img" aria-label="Bank balance over time">
          <defs>
            <linearGradient id="balFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="rgb(16 185 129)" stopOpacity="0.25" />
              <stop offset="100%" stopColor="rgb(16 185 129)" stopOpacity="0" />
            </linearGradient>
          </defs>
          {min < 0 && <line x1={PAD} y1={zeroY} x2={W - PAD} y2={zeroY} stroke="rgb(239 68 68)" strokeWidth="1" strokeDasharray="4 4" opacity="0.5" />}
          <path d={area} fill="url(#balFill)" />
          <path d={line} fill="none" stroke="rgb(16 185 129)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        </svg>
      </div>
      <div className="mt-1 flex justify-between text-xs text-muted">
        <span>{new Date(first.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", year: "numeric" })}</span>
        <span>{new Date(last.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", year: "numeric" })}</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Funding Explorer - map + revenue projections
// ---------------------------------------------------------------------------

interface FundingSource {
  id: string;
  name: string;
  location: string;
  amount: number;
  description: string;
  years: string;
}

interface EnrichedFunding extends FundingSource {
  state: string;
  city: string;
  type: "federal" | "foundation" | "individual" | "district" | "international" | "other";
  status: "confirmed" | "likely" | "exploratory";
  summary: string;
}

interface FundingAnalysis {
  sources: EnrichedFunding[];
  insights: {
    totalProjected: number;
    byType: { type: string; total: number; count: number }[];
    byYear: { year: string; total: number }[];
    recommendations: string[];
  };
  generatedAt: string;
}

const TYPE_COLORS: Record<string, { dot: string; badge: string }> = {
  federal: { dot: "#6366f1", badge: "bg-indigo-100 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300" },
  foundation: { dot: "#14b8a6", badge: "bg-teal-100 text-teal-700 dark:bg-teal-500/20 dark:text-teal-300" },
  individual: { dot: "#f59e0b", badge: "bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300" },
  district: { dot: "#ec4899", badge: "bg-pink-100 text-pink-700 dark:bg-pink-500/20 dark:text-pink-300" },
  international: { dot: "#3b82f6", badge: "bg-hblue-100 text-hblue-700 dark:bg-hblue-500/20 dark:text-hblue-300" },
  other: { dot: "#94a3b8", badge: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300" },
};

const STATUS_COLORS: Record<string, { badge: string; bg: string; text: string; border: string }> = {
  confirmed: {
    badge: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300",
    bg: "bg-emerald-50 dark:bg-emerald-950/20",
    text: "text-emerald-700 dark:text-emerald-400",
    border: "border-emerald-200 dark:border-emerald-800",
  },
  likely: {
    badge: "bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300",
    bg: "bg-amber-50 dark:bg-amber-950/20",
    text: "text-amber-700 dark:text-amber-400",
    border: "border-amber-200 dark:border-amber-800",
  },
  exploratory: {
    badge: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
    bg: "bg-slate-50 dark:bg-slate-950/20",
    text: "text-slate-600 dark:text-slate-400",
    border: "border-slate-200 dark:border-slate-800",
  },
};

function FundingExplorer() {
  const [rawSources, setRawSources] = useState<FundingSource[]>([]);
  const [analysis, setAnalysis] = useState<FundingAnalysis | null>(null);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sheetError, setSheetError] = useState<string | null>(null);

  // Fetch raw sources from sheet
  const fetchSources = useCallback(async (refresh = false) => {
    try {
      setSheetError(null);
      const res = await fetch(`/api/budget/funding${refresh ? "?refresh=1" : ""}`);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Failed (${res.status})`);
      }
      const data = await res.json();
      setRawSources(data.sources || []);
      return data.sources || [];
    } catch (e) {
      setSheetError(e instanceof Error ? e.message : "Failed to load");
      return [];
    }
  }, []);

  // Sync: fetch from the sheet, then enrich with the configured fast model.
  const syncAndAnalyze = useCallback(async () => {
    setSyncing(true);
    setError(null);
    try {
      const sources = await fetchSources(true);
      if (!sources.length) {
        setError("No funding sources found in spreadsheet");
        setSyncing(false);
        return;
      }

      const res = await fetch("/api/budget/funding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sources }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Analysis failed (${res.status})`);
      }
      setAnalysis(await res.json());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to analyze funding");
    } finally {
      setSyncing(false);
    }
  }, [fetchSources]);

  // Load raw sources on mount
  useEffect(() => {
    setLoading(true);
    fetchSources().finally(() => setLoading(false));
  }, [fetchSources]);

  const sources = analysis?.sources || [];
  const insights = analysis?.insights;

  return (
    <div className="rounded-xl border border-border bg-surface">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-border px-5 py-3">
        <div className="flex items-center gap-2">
          <TrendingUp className="h-5 w-5 text-teal-500" />
          <h3 className="text-lg font-bold text-teal-700 dark:text-teal-400">
            Funding Explorer
          </h3>
          {analysis && (
            <span className="text-xs text-muted">
              {sources.length} sources &middot; {fmt(insights?.totalProjected || 0)} projected
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {analysis && (
            <>
              <span className="text-xs text-muted">
                {new Date(analysis.generatedAt).toLocaleString("en-US", {
                  month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
                })}
              </span>
              <button
                onClick={syncAndAnalyze}
                disabled={syncing}
                className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted hover:bg-surface-alt hover:text-foreground"
              >
                <RefreshCw className={`h-3 w-3 ${syncing ? "animate-spin" : ""}`} /> Refresh
              </button>
            </>
          )}
        </div>
      </div>

      {/* Loading / empty states */}
      {loading && !analysis && (
        <div className="flex items-center justify-center py-10">
          <Loader2 className="h-5 w-5 animate-spin text-muted" />
        </div>
      )}

      {!loading && !analysis && !syncing && (
        <div className="flex flex-col items-center gap-3 py-10 text-center">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-teal-100 dark:bg-teal-900/30">
            <TrendingUp className="h-5 w-5 text-teal-600 dark:text-teal-400" />
          </div>
          <div>
            <p className="text-base font-bold text-foreground">Funding Sources</p>
            <p className="mt-1 max-w-sm text-xs text-muted">
              {rawSources.length > 0
                ? `${rawSources.length} sources loaded from spreadsheet. Hit "Sync & Analyze" to map them.`
                : sheetError
                  ? `Sheet: ${sheetError}`
                  : "Add a \"Funding\" tab to your budget spreadsheet with columns: Name, Location, Amount, Description, Year(s)."}
            </p>
          </div>
          {rawSources.length > 0 && (
            <button
              onClick={syncAndAnalyze}
              disabled={syncing}
              className="mt-1 flex items-center gap-2 rounded-lg border-2 border-teal-300 bg-teal-50 px-4 py-2 text-xs font-semibold text-teal-700 transition-colors hover:bg-teal-100 dark:border-teal-700 dark:bg-teal-950/30 dark:text-teal-300"
            >
              <FileText className="h-3.5 w-3.5" />
              Sync & Analyze
            </button>
          )}
        </div>
      )}

      {error && (
        <div className="mx-5 mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 dark:border-red-900 dark:bg-red-950/30">
          <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-500" />
          <p className="text-xs text-red-700 dark:text-red-400">{error}</p>
        </div>
      )}

      {/* Main content - only when analyzed */}
      {analysis && (
        <div className="p-5">
          {/* At-a-glance confidence level cards */}
          {(() => {
            const byStatus = { confirmed: [] as EnrichedFunding[], likely: [] as EnrichedFunding[], exploratory: [] as EnrichedFunding[] };
            for (const s of sources) byStatus[s.status].push(s);
            const statusEntries = [
              { key: "confirmed" as const, label: "Confirmed", desc: "Awarded or currently funded" },
              { key: "likely" as const, label: "Likely", desc: "Applied, strong prospect" },
              { key: "exploratory" as const, label: "Exploratory", desc: "Researching, planning to apply" },
            ];

            return (
              <>
                {/* Summary row */}
                <div className="mb-5 grid grid-cols-3 gap-4">
                  {statusEntries.map(({ key, label, desc }) => {
                    const items = byStatus[key];
                    const total = items.reduce((s, f) => s + f.amount, 0);
                    const sc = STATUS_COLORS[key];
                    return (
                      <div key={key} className={`rounded-xl border ${sc.border} ${sc.bg} p-4`}>
                        <div className="mb-1 flex items-center justify-between">
                          <span className={`text-xs font-semibold  ${sc.text}`}>{label}</span>
                          <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${sc.badge}`}>
                            {items.length} source{items.length !== 1 ? "s" : ""}
                          </span>
                        </div>
                        <p className="text-2xl font-bold text-foreground">{fmt(total)}</p>
                        <p className="mt-0.5 text-xs text-muted">{desc}</p>
                      </div>
                    );
                  })}
                </div>

                {/* Stats row */}
                <div className="mb-5 grid grid-cols-2 gap-4">
                  <div className="rounded-lg border border-border/60 bg-surface-alt/20 p-4">
                    <span className="block text-xs font-semibold text-muted">Total Projected</span>
                    <span className="block text-2xl font-bold text-foreground">{fmt(insights?.totalProjected || 0)}</span>
                    <span className="text-xs text-muted">{sources.length} funding sources</span>
                  </div>
                  <div className="rounded-lg border border-border/60 bg-surface-alt/20 p-4">
                    <span className="mb-2 block text-xs font-semibold text-muted">By Type</span>
                    <div className="space-y-1.5">
                      {insights?.byType.map((t) => (
                        <div key={t.type} className="flex items-center justify-between text-xs">
                          <span className="flex items-center gap-1.5">
                            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: TYPE_COLORS[t.type]?.dot || "#94a3b8" }} />
                            <span className="capitalize text-foreground">{t.type}</span>
                            <span className="text-muted">({t.count})</span>
                          </span>
                          <span className="font-mono font-medium text-foreground">{fmt(t.total)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Revenue projection line graph */}
                {insights && insights.byYear.length > 0 && (() => {
                  // Build projection lines by confidence tier per year
                  const confirmedByYear = new Map<string, number>();
                  const likelyByYear = new Map<string, number>();
                  const exploratoryByYear = new Map<string, number>();
                  for (const s of sources) {
                    // Parse years from the source - split ranges like "2026-2028"
                    const yearMatch = s.years?.match(/\d{4}/g) || [];
                    const firstYr = yearMatch[0] || "";
                    const lastYr = yearMatch[yearMatch.length - 1] || firstYr;
                    const years = yearMatch.length >= 2
                      ? Array.from({ length: parseInt(lastYr) - parseInt(firstYr) + 1 }, (_, i) => String(parseInt(firstYr) + i))
                      : yearMatch.length === 1 ? [firstYr] : [];
                    const perYear = years.length > 0 ? s.amount / years.length : s.amount;
                    for (const yr of years) {
                      if (s.status === "confirmed") confirmedByYear.set(yr, (confirmedByYear.get(yr) || 0) + perYear);
                      if (s.status === "likely") likelyByYear.set(yr, (likelyByYear.get(yr) || 0) + perYear);
                      if (s.status === "exploratory") exploratoryByYear.set(yr, (exploratoryByYear.get(yr) || 0) + perYear);
                    }
                  }

                  // Use the byYear data from insights as a fallback for year list
                  const allYears = [...new Set([
                    ...insights.byYear.map((y) => y.year),
                    ...confirmedByYear.keys(),
                    ...likelyByYear.keys(),
                    ...exploratoryByYear.keys(),
                  ])].sort();

                  if (allYears.length === 0) return null;

                  const mainGoal = 750000;

                  const dataPoints = allYears.map((yr) => {
                    const confirmed = confirmedByYear.get(yr) || 0;
                    const likely = likelyByYear.get(yr) || 0;
                    const exploratory = exploratoryByYear.get(yr) || 0;
                    return { year: yr, confirmed, confirmedPlusLikely: confirmed + likely, all: confirmed + likely + exploratory };
                  });

                  const maxVal = Math.max(mainGoal, ...dataPoints.map((d) => d.all)) * 1.1;
                  const chartW = 800;
                  const chartH = 400;
                  const padL = 0;
                  const padR = 10;
                  const padT = 20;
                  const padB = 35;
                  const plotW = chartW - padL - padR;
                  const plotH = chartH - padT - padB;

                  const x = (i: number) => padL + (dataPoints.length > 1 ? (i / (dataPoints.length - 1)) * plotW : plotW / 2);
                  const y = (val: number) => padT + plotH - (val / maxVal) * plotH;

                  const line = (pts: { x: number; y: number }[]) =>
                    pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");

                  const confirmedLine = line(dataPoints.map((d, i) => ({ x: x(i), y: y(d.confirmed) })));
                  const likelyLine = line(dataPoints.map((d, i) => ({ x: x(i), y: y(d.confirmedPlusLikely) })));
                  const allLine = line(dataPoints.map((d, i) => ({ x: x(i), y: y(d.all) })));

                  return (
                    <div className="mb-5 rounded-lg border border-border/60 bg-surface-alt/20 p-4">
                      <span className="mb-1 block text-sm font-semibold text-foreground">Revenue Projections vs. Goals</span>
                      <div className="mb-3 flex flex-wrap items-center gap-4 text-xs text-muted">
                        <span className="flex items-center gap-1.5"><span className="inline-block h-0.5 w-4 bg-emerald-500" /> Confirmed</span>
                        <span className="flex items-center gap-1.5"><span className="inline-block h-0.5 w-4 bg-amber-500" /> + Likely</span>
                        <span className="flex items-center gap-1.5"><span className="inline-block h-0.5 w-4 bg-sky-400" /> + Exploratory</span>
                        <span className="flex items-center gap-1.5"><span className="inline-block h-0.5 w-4 border-t-2 border-dashed border-violet-400" /> $750K Goal</span>
                      </div>
                      <svg viewBox={`0 0 ${chartW} ${chartH}`} className="w-full" style={{ maxHeight: 440 }}>
                        {/* Goal line */}
                        <line x1={padL} y1={y(mainGoal)} x2={chartW - padR} y2={y(mainGoal)} stroke="currentColor" strokeWidth="1.5" strokeDasharray="6 4" className="text-violet-400" />
                        <text x={chartW - padR - 2} y={y(mainGoal) - 4} textAnchor="end" className="fill-violet-500 text-[10px]">$750K</text>

                        {/* Fill areas */}
                        {dataPoints.length > 1 && (
                          <>
                            <path d={`${allLine} L ${x(dataPoints.length - 1).toFixed(1)} ${(padT + plotH).toFixed(1)} L ${x(0).toFixed(1)} ${(padT + plotH).toFixed(1)} Z`} fill="currentColor" className="text-sky-400/10" />
                            <path d={`${likelyLine} L ${x(dataPoints.length - 1).toFixed(1)} ${(padT + plotH).toFixed(1)} L ${x(0).toFixed(1)} ${(padT + plotH).toFixed(1)} Z`} fill="currentColor" className="text-amber-400/15" />
                            <path d={`${confirmedLine} L ${x(dataPoints.length - 1).toFixed(1)} ${(padT + plotH).toFixed(1)} L ${x(0).toFixed(1)} ${(padT + plotH).toFixed(1)} Z`} fill="currentColor" className="text-emerald-400/20" />
                          </>
                        )}

                        {/* Lines */}
                        <path d={allLine} fill="none" stroke="currentColor" strokeWidth="2" className="text-sky-400" />
                        <path d={likelyLine} fill="none" stroke="currentColor" strokeWidth="2" className="text-amber-500" />
                        <path d={confirmedLine} fill="none" stroke="currentColor" strokeWidth="2.5" className="text-emerald-500" />

                        {/* Dots + labels */}
                        {dataPoints.map((d, i) => (
                          <g key={d.year}>
                            <circle cx={x(i)} cy={y(d.confirmed)} r="4" className="fill-emerald-500" />
                            <circle cx={x(i)} cy={y(d.confirmedPlusLikely)} r="3" className="fill-amber-500" />
                            <circle cx={x(i)} cy={y(d.all)} r="3" className="fill-sky-400" />
                            <text x={x(i)} y={chartH - 6} textAnchor="middle" className="fill-muted text-xs">{d.year}</text>
                            <text x={x(i)} y={y(d.confirmed) - 8} textAnchor="middle" className="fill-emerald-600 dark:fill-emerald-400 text-[10px] font-medium">{fmt(d.confirmed)}</text>
                          </g>
                        ))}
                      </svg>
                    </div>
                  );
                })()}

                {/* Recommendations */}
                {insights && insights.recommendations.length > 0 && (
                  <div className="mb-5">
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-4 dark:border-emerald-900 dark:bg-emerald-950/20">
                      <div className="mb-2.5 flex items-center gap-2">
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                        <span className="text-xs font-bold  text-emerald-700 dark:text-emerald-400">Recommendations</span>
                      </div>
                      <ul className="space-y-1.5">
                        {insights.recommendations.map((r, i) => (
                          <li key={i} className="flex items-start gap-2 text-xs leading-relaxed text-emerald-800 dark:text-emerald-300">
                            <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-emerald-400" />{r}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                )}

                {/* Source cards grouped by confidence level */}
                {statusEntries.map(({ key, label }) => {
                  const items = byStatus[key];
                  if (!items.length) return null;
                  const sc = STATUS_COLORS[key];
                  return (
                    <div key={key} className="mb-5 last:mb-0">
                      <div className="mb-3 flex items-center gap-2">
                        <span className={`text-xs font-semibold  ${sc.text}`}>{label}</span>
                        <span className="text-xs text-muted">({items.length})</span>
                        <div className="flex-1 border-t border-border/40" />
                        <span className="text-xs font-mono font-medium text-foreground">{fmt(items.reduce((s, f) => s + f.amount, 0))}</span>
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        {items.map((s) => {
                          const tc = TYPE_COLORS[s.type] || TYPE_COLORS.other;
                          return (
                            <div key={s.id} className="rounded-lg border border-border/60 bg-surface p-3.5">
                              <div className="mb-1.5 flex items-start justify-between">
                                <div>
                                  <h4 className="text-xs font-bold text-foreground">{s.name}</h4>
                                  <p className="text-xs text-muted">{s.city ? `${s.city}, ` : ""}{s.state} &middot; {s.years}</p>
                                </div>
                                <span className={`rounded-full px-1.5 py-0.5 text-xs font-semibold ${tc.badge}`}>{s.type}</span>
                              </div>
                              <p className="mb-2 text-xs leading-relaxed text-muted">{s.summary}</p>
                              <div className="flex items-center justify-between">
                                <span className="text-lg font-bold text-foreground">{fmt(s.amount)}</span>
                                {s.description && (
                                  <span className="max-w-[60%] truncate text-xs text-muted" title={s.description}>{s.description}</span>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </>
            );
          })()}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// AI Budget Report
// ---------------------------------------------------------------------------

interface ReportSection {
  title: string;
  items: string[];
}

interface BudgetReportData {
  summary: string;
  sections: ReportSection[];
  alerts: string[];
  generatedAt: string;
}

const SECTION_ICONS: Record<string, typeof Info> = {
  "Spending Overview": DollarSign,
  "Grant Health": Shield,
  "General Fund": Wallet,
  "Action Items": CheckCircle2,
};

function BudgetReport({
  transactions,
  buckets,
}: {
  transactions: Transaction[];
  buckets: BucketSummary[];
}) {
  const [report, setReport] = useState<BudgetReportData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const generate = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/budget/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ buckets, transactions }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Failed (${res.status})`);
      }
      setReport(await res.json());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to generate report");
    } finally {
      setLoading(false);
    }
  }, [transactions, buckets]);

  if (!report && !loading && !error) {
    return (
      <div className="rounded-xl border border-border bg-surface p-6">
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-violet-100 dark:bg-violet-900/30">
            <FileText className="h-5 w-5 text-violet-600 dark:text-violet-400" />
          </div>
          <div>
            <h3 className="text-base font-bold text-foreground">AI Spending Report</h3>
            <p className="mt-1 max-w-md text-xs text-muted">
              Generate an AI analysis of your spending patterns, revenue health, and items needing attention.
            </p>
          </div>
          <button
            onClick={generate}
            className="mt-1 flex items-center gap-2 rounded-lg border-2 border-violet-300 bg-violet-50 px-4 py-2 text-xs font-semibold text-violet-700 transition-colors hover:bg-violet-100 dark:border-violet-700 dark:bg-violet-950/30 dark:text-violet-300 dark:hover:bg-violet-900/40"
          >
            <FileText className="h-3.5 w-3.5" />
            Generate Report
          </button>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="rounded-xl border border-border bg-surface p-6">
        <div className="flex flex-col items-center gap-3 py-10 text-center">
          <Loader2 className="h-6 w-6 animate-spin text-violet-500" />
          <p className="text-xs text-muted">Analyzing transactions...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl border border-border bg-surface p-6">
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <CircleAlert className="h-6 w-6 text-red-500" />
          <p className="text-xs text-red-600 dark:text-red-400">{error}</p>
          <button
            onClick={generate}
            className="flex items-center gap-2 rounded-md px-3 py-1.5 text-xs text-muted hover:bg-surface-alt hover:text-foreground"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!report) return null;

  return (
    <div className="rounded-xl border border-border bg-surface">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-border px-5 py-3">
        <div className="flex items-center gap-2">
          <FileText className="h-5 w-5 text-violet-500" />
          <h3 className="text-lg font-bold text-violet-700 dark:text-violet-400">
            AI Spending Report
          </h3>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted">
            {new Date(report.generatedAt).toLocaleString("en-US", {
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
            })}
          </span>
          <button
            onClick={generate}
            disabled={loading}
            className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted hover:bg-surface-alt hover:text-foreground"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      <div className="p-5">
        {/* Executive summary */}
        <p className="mb-5 rounded-lg border border-violet-200 bg-violet-50/50 px-4 py-3 text-xs leading-relaxed text-foreground dark:border-violet-800 dark:bg-violet-950/20">
          {report.summary}
        </p>

        {/* Alerts */}
        {report.alerts.length > 0 && (
          <div className="mb-5 space-y-2">
            {report.alerts.map((alert, i) => (
              <div
                key={i}
                className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 dark:border-red-900 dark:bg-red-950/30"
              >
                <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-500" />
                <p className="text-xs font-medium leading-relaxed text-red-800 dark:text-red-300">
                  {alert}
                </p>
              </div>
            ))}
          </div>
        )}

        {/* Sections */}
        <div className="grid grid-cols-2 gap-4">
          {report.sections.map((section, i) => {
            const Icon = SECTION_ICONS[section.title] || Info;
            return (
              <div
                key={i}
                className="rounded-lg border border-border/60 bg-surface-alt/20 p-4"
              >
                <div className="mb-2.5 flex items-center gap-2">
                  <Icon className="h-3.5 w-3.5 text-muted" />
                  <h4 className="text-xs font-bold  text-foreground">
                    {section.title}
                  </h4>
                </div>
                <ul className="space-y-1.5">
                  {section.items.map((item, j) => (
                    <li
                      key={j}
                      className="flex items-start gap-2 text-xs leading-relaxed text-muted"
                    >
                      <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-violet-400" />
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Spending Audit - AI oddity detector for indirect + general expenses
// ---------------------------------------------------------------------------

interface AuditItem {
  description: string;
  amount: string;
  date: string;
  flag: "odd" | "duplicate" | "review" | "unused";
  reason: string;
}

interface SpendingAuditData {
  items: AuditItem[];
  clean: string;
  generatedAt: string;
}

const FLAG_STYLES: Record<string, { label: string; bg: string; text: string }> = {
  odd: { label: "Odd", bg: "bg-amber-500/15 dark:bg-amber-500/20", text: "text-amber-700 dark:text-amber-400" },
  duplicate: { label: "Duplicate", bg: "bg-red-500/15 dark:bg-red-500/20", text: "text-red-700 dark:text-red-400" },
  review: { label: "Review", bg: "bg-sky-500/15 dark:bg-sky-500/20", text: "text-sky-700 dark:text-sky-400" },
  unused: { label: "Unused?", bg: "bg-slate-500/15 dark:bg-slate-500/20", text: "text-slate-700 dark:text-slate-400" },
};

function SpendingAudit({ transactions }: { transactions: Transaction[] }) {
  const [audit, setAudit] = useState<SpendingAuditData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/budget/audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transactions }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Failed (${res.status})`);
      }
      setAudit(await res.json());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to run audit");
    } finally {
      setLoading(false);
    }
  }, [transactions]);

  if (!audit && !loading && !error) {
    return (
      <div className="rounded-xl border border-border bg-surface p-6">
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-amber-100 dark:bg-amber-500/20">
            <Search className="h-5 w-5 text-amber-600 dark:text-amber-400" />
          </div>
          <div>
            <h3 className="text-base font-bold text-foreground">Spending Audit</h3>
            <p className="mt-1 max-w-md text-xs text-muted">
              Scan indirect and general fund expenses for oddities, duplicates, or forgotten subscriptions.
            </p>
          </div>
          <button
            onClick={run}
            className="mt-1 flex items-center gap-2 rounded-lg border-2 border-amber-300 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-700 transition-colors hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-300 dark:hover:bg-amber-900/40"
          >
            <Search className="h-3.5 w-3.5" />
            Run Audit
          </button>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="rounded-xl border border-border bg-surface p-6">
        <div className="flex flex-col items-center gap-3 py-10 text-center">
          <Loader2 className="h-6 w-6 animate-spin text-amber-500" />
          <p className="text-xs text-muted">Scanning expenses...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl border border-border bg-surface p-6">
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <CircleAlert className="h-6 w-6 text-red-500" />
          <p className="text-xs text-red-600 dark:text-red-400">{error}</p>
          <button onClick={run} className="flex items-center gap-2 rounded-md px-3 py-1.5 text-xs text-muted hover:bg-surface-alt hover:text-foreground">
            <RefreshCw className="h-3.5 w-3.5" /> Retry
          </button>
        </div>
      </div>
    );
  }

  if (!audit) return null;

  return (
    <div className="rounded-xl border border-border bg-surface">
      <div className="flex items-center justify-between border-b border-border px-5 py-3">
        <div className="flex items-center gap-2">
          <Search className="h-5 w-5 text-amber-500" />
          <h3 className="text-lg font-bold text-amber-700 dark:text-amber-400">Spending Audit</h3>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted">
            {new Date(audit.generatedAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
          </span>
          <button onClick={run} disabled={loading} className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted hover:bg-surface-alt hover:text-foreground">
            <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} /> Refresh
          </button>
        </div>
      </div>

      <div className="p-5">
        <p className="mb-4 text-sm text-foreground">{audit.clean}</p>

        {audit.items.length === 0 ? (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/20 dark:text-emerald-300">
            No oddities found - spending looks clean.
          </div>
        ) : (
          <div className="space-y-2">
            {audit.items.map((item, i) => {
              const style = FLAG_STYLES[item.flag] || FLAG_STYLES.review;
              return (
                <div key={i} className="flex items-start gap-3 rounded-lg border border-border/60 bg-surface-alt/20 px-4 py-3">
                  <span className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${style.bg} ${style.text}`}>
                    {style.label}
                  </span>
                  <div className="flex-1">
                    <div className="flex items-baseline justify-between">
                      <span className="text-sm font-medium text-foreground">{item.description}</span>
                      <span className="ml-2 shrink-0 font-mono text-sm font-medium text-foreground">{item.amount}</span>
                    </div>
                    <p className="mt-0.5 text-xs text-muted">{item.reason}</p>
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
// Main
// ---------------------------------------------------------------------------

type BudgetTab = "overview" | "ai-tools";

const BUDGET_TABS: { id: BudgetTab; label: string; icon: typeof LayoutDashboard }[] = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "ai-tools", label: "AI Tools", icon: Bot },
];

export default function BudgetView({ isAdmin = false }: { isAdmin?: boolean }) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All");
  const [bucketFilter, setBucketFilter] = useState<"all" | Bucket>("all");
  const [typeFilter, setTypeFilter] = useState<"all" | "income" | "expense">("all");
  const [activeTab, setActiveTab] = useState<BudgetTab>("overview");
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);

  // Live data from Google Sheets, falls back to mock
  const [liveData, setLiveData] = useState<{
    buckets: BucketSummary[];
    transactions: Transaction[];
    confirmedProjections?: ConfirmedProjection[];
    balanceHistory?: BalanceHistoryPoint[];
    generalFund?: GeneralFundDetail;
    sheetId?: string;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchData = useCallback(async (refresh = false) => {
    try {
      if (refresh) setSyncing(true);
      const res = await fetch(`/api/budget${refresh ? "?refresh=1" : ""}`);
      if (!res.ok) throw new Error(await res.text());
      const data = await res.json();
      if (data.transactions?.length) {
        setLiveData(data);
        setError(null);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
      setSyncing(false);
    }
  }, []);

  useEffect(() => { fetchData(); }, [fetchData]);

  const generateTemplate = useCallback(async () => {
    setGenerating(true);
    try {
      const res = await fetch("/api/budget/template", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Template failed (${res.status})`);
      if (data.alreadyComplete) {
        toast.success("The sheet already has a Ledger tab - nothing to add");
      } else {
        toast.success("Added a Ledger tab with the template layout - fill it in, then Sync");
      }
      fetchData(true);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Template failed");
    } finally {
      setGenerating(false);
    }
  }, [fetchData]);

  const isLive = !!liveData;
  const transactions = liveData?.transactions || [];
  const buckets = liveData?.buckets || EMPTY_BUCKETS;
  const confirmedProjections = liveData?.confirmedProjections || [];
  const balanceHistory = liveData?.balanceHistory || [];
  const generalFund = liveData?.generalFund;

  const filtered = useMemo(() => {
    return transactions.filter((t) => {
      if (bucketFilter !== "all" && t.bucket !== bucketFilter) return false;
      if (category !== "All" && t.category !== category) return false;
      if (typeFilter !== "all" && t.type !== typeFilter) return false;
      if (search && !t.description.toLowerCase().includes(search.toLowerCase())) return false;
      return true;
    });
  }, [transactions, search, category, bucketFilter, typeFilter]);

  // Reset to the first page whenever the filtered set or page size changes.
  useEffect(() => { setPage(1); }, [search, category, bucketFilter, typeFilter, pageSize]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const paged = useMemo(
    () => filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize),
    [filtered, currentPage, pageSize],
  );

  const sheetUrl = liveData?.sheetId
    ? `https://docs.google.com/spreadsheets/d/${liveData.sheetId}/edit`
    : null;

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-6 sm:py-4">
        <div className="flex items-center gap-3">
          <div>
            <p className="text-xs text-muted">
              {isLive ? (
                <>Google Sheets &middot; {transactions.length} transactions</>
              ) : loading ? (
                "Loading from Google Sheets..."
              ) : (
                <>Mock data {error ? `- ${error.slice(0, 60)}` : "- connect Google Sheets for live data"}</>
              )}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {isAdmin && !isLive && !loading && (
            <button
              onClick={generateTemplate}
              disabled={generating}
              className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs text-muted hover:bg-surface-alt hover:text-foreground disabled:opacity-50"
              title="Create a Ledger tab with the template layout in the linked budget sheet"
            >
              {generating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
              Generate template
            </button>
          )}
          <button
            onClick={() => fetchData(true)}
            disabled={syncing}
            className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs text-muted hover:bg-surface-alt hover:text-foreground disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
            Sync
          </button>
          {sheetUrl && (
            <a
              href={sheetUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs text-muted hover:bg-surface-alt hover:text-foreground"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Open Sheet
            </a>
          )}
        </div>
      </div>

      {/* Tab bar */}
      <div className="overflow-x-auto border-b border-border px-4 sm:px-6">
        <div className="flex min-w-max gap-1">
          {BUDGET_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-xs font-medium transition-colors ${
                  isActive
                    ? "border-hblue-500 text-hblue-600 dark:border-hblue-400 dark:text-hblue-400"
                    : "border-transparent text-muted hover:text-foreground"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1400px] px-4 py-4 sm:px-6 sm:py-6">

          {/* ============================================================= */}
          {/* OVERVIEW TAB                                                    */}
          {/* ============================================================= */}
          {activeTab === "overview" && (
            <>
              {/* Summary card: General fund balance */}
              <div className="mb-6 sm:max-w-sm">
                <GeneralFundCard data={buckets.find((b) => b.bucket === "general") || buckets[2]} transactions={transactions} confirmedProjections={confirmedProjections} detail={generalFund} />
              </div>

              {/* Bank balance history */}
              <div className="mb-6">
                <BalanceHistoryChart history={balanceHistory} />
              </div>

              {/* Confirmed projections - explains the General Funds projected figure */}
              <div className="mb-6">
                <ConfirmedProjectionsPanel
                  items={confirmedProjections}
                  currentBalance={(buckets.find((b) => b.bucket === "general") || buckets[2]).remaining}
                />
              </div>

              {/* General fund forward projection - balance trajectory & runway */}
              <div className="mb-6">
                <GeneralFundProjection
                  transactions={transactions}
                  generalBucket={buckets.find((b) => b.bucket === "general") || buckets[2]}
                  confirmedProjections={confirmedProjections}
                />
              </div>

              {/* General fund deep-dive */}
              <div className="mb-6">
                <GeneralFundSection transactions={transactions} confirmedProjections={confirmedProjections} />
              </div>

              {/* Transaction ledger */}
              <div className="rounded-xl border border-border bg-surface">
                <div className="flex items-center justify-between border-b border-border px-4 py-3">
                  <h3 className="text-xs font-semibold text-foreground">All Transactions</h3>
                  <div className="flex items-center gap-2">
                    <div className="flex rounded-md border border-border text-xs">
                      {(["all", "direct", "indirect", "general"] as const).map((b) => (
                        <button
                          key={b}
                          onClick={() => setBucketFilter(b)}
                          className={`px-2.5 py-1 first:rounded-l-md last:rounded-r-md ${
                            bucketFilter === b
                              ? "bg-hblue-50 font-medium text-hblue-600 dark:bg-hblue-950/30 dark:text-hblue-400"
                              : "text-muted hover:text-foreground"
                          }`}
                        >
                          {b === "all" ? "All" : b === "direct" ? "Direct" : b === "indirect" ? "Indirect" : "General"}
                        </button>
                      ))}
                    </div>
                    <div className="flex rounded-md border border-border text-xs">
                      {(["all", "income", "expense"] as const).map((t) => (
                        <button
                          key={t}
                          onClick={() => setTypeFilter(t)}
                          className={`px-2.5 py-1 capitalize first:rounded-l-md last:rounded-r-md ${
                            typeFilter === t
                              ? "bg-hblue-50 font-medium text-hblue-600 dark:bg-hblue-950/30 dark:text-hblue-400"
                              : "text-muted hover:text-foreground"
                          }`}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                    <div className="relative">
                      <select
                        value={category}
                        onChange={(e) => setCategory(e.target.value)}
                        className="appearance-none rounded-md border border-border bg-surface py-1 pl-2.5 pr-7 text-xs text-foreground outline-none focus:border-hblue-400"
                      >
                        {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                      </select>
                      <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted" />
                    </div>
                    <div className="relative">
                      <Search className="absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted" />
                      <input
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Search..."
                        className="w-40 rounded-md border border-border bg-surface py-1 pl-7 pr-3 text-xs text-foreground outline-none focus:border-hblue-400"
                      />
                    </div>
                  </div>
                </div>
                <div className="overflow-x-auto">
                <table className="min-w-[760px] w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-xs font-semibold text-muted">
                      <th className="px-4 py-2.5 text-left">Date</th>
                      <th className="px-4 py-2.5 text-left">Description</th>
                      <th className="px-4 py-2.5 text-left">Category</th>
                      <th className="px-4 py-2.5 text-left">Bucket</th>
                      <th className="px-4 py-2.5 text-left">Transfer</th>
                      <th className="px-4 py-2.5 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paged.map((t) => {
                      const c = BUCKET_COLORS[t.bucket];
                      return (
                        <tr key={t.id} className="border-b border-border/50 last:border-0 hover:bg-surface-alt/50">
                          <td className="px-4 py-2.5 text-muted">
                            {new Date(t.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                          </td>
                          <td className="px-4 py-2.5 font-medium text-foreground">{t.description}</td>
                          <td className="px-4 py-2.5">
                            <span className="rounded-full bg-surface-alt px-2 py-0.5 text-xs font-medium text-muted">{t.category}</span>
                          </td>
                          <td className="px-4 py-2.5">
                            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${c.badge}`}>{BUCKET_LABELS[t.bucket]}</span>
                          </td>
                          <td className="px-4 py-2.5 font-mono text-xs text-muted">{t.transferReference || "-"}</td>
                          <td className={`px-4 py-2.5 text-right font-mono font-medium ${
                            t.type === "income" ? "text-emerald-600 dark:text-emerald-400" : "text-red-500 dark:text-red-400"
                          }`}>
                            {t.type === "income" ? "+" : "−"}{fmtExact(Math.abs(t.amount))}
                          </td>
                        </tr>
                      );
                    })}
                    {filtered.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-xs text-muted">No transactions match your filters</td>
                      </tr>
                    )}
                  </tbody>
                </table>
                </div>

                {/* Pagination */}
                {filtered.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3 text-xs">
                    <div className="flex items-center gap-2 text-muted">
                      <span>Rows per page</span>
                      <div className="relative">
                        <select
                          value={pageSize}
                          onChange={(e) => setPageSize(Number(e.target.value))}
                          className="appearance-none rounded-md border border-border bg-surface py-1 pl-2.5 pr-7 text-xs text-foreground outline-none focus:border-hblue-400"
                        >
                          {[10, 25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
                        </select>
                        <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted" />
                      </div>
                      <span className="ml-1">
                        {(currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, filtered.length)} of {filtered.length}
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => setPage(1)}
                        disabled={currentPage === 1}
                        className="rounded-md border border-border px-2 py-1 text-muted hover:text-foreground disabled:opacity-40 disabled:hover:text-muted"
                      >
                        « First
                      </button>
                      <button
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        disabled={currentPage === 1}
                        className="rounded-md border border-border px-2 py-1 text-muted hover:text-foreground disabled:opacity-40 disabled:hover:text-muted"
                      >
                        ‹ Prev
                      </button>
                      <span className="px-2 text-muted">Page {currentPage} of {pageCount}</span>
                      <button
                        onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
                        disabled={currentPage === pageCount}
                        className="rounded-md border border-border px-2 py-1 text-muted hover:text-foreground disabled:opacity-40 disabled:hover:text-muted"
                      >
                        Next ›
                      </button>
                      <button
                        onClick={() => setPage(pageCount)}
                        disabled={currentPage === pageCount}
                        className="rounded-md border border-border px-2 py-1 text-muted hover:text-foreground disabled:opacity-40 disabled:hover:text-muted"
                      >
                        Last »
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {/* ============================================================= */}
          {/* AI TOOLS TAB                                                    */}
          {/* ============================================================= */}
          {activeTab === "ai-tools" && (
            <>
              <div className="mb-6">
                <BudgetReport transactions={transactions} buckets={buckets} />
              </div>

              <div className="mb-6">
                <SpendingAudit transactions={transactions} />
              </div>

              <div className="mb-6">
                <FundingExplorer />
              </div>
            </>
          )}

          {/* Footer */}
          {!isLive && (
            <p className="mt-4 text-center text-xs text-muted/60">
              Showing mock data - Google Sheets integration loading or not configured
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
