"use client";

import { useCallback, useEffect, useState } from "react";
import { useCanEdit } from "@/lib/access-context";
import {
  ShieldCheck,
  Loader2,
  CheckCircle2,
  XCircle,
  ExternalLink,
  TriangleAlert,
  FileQuestion,
  RefreshCw,
  Maximize2,
  X,
} from "lucide-react";

interface ICRow {
  sheet: string;
  row: number;
  date: string;
  amount: number;
  description: string;
  category: string;
  receiptUrl: string | null;
  receiptName: string;
}

type RowStatus = "idle" | "rejecting" | "working" | "done";

interface RowState extends ICRow {
  status: RowStatus;
  reason: string;
  message: string;
}

const YEARS = ["2025", "2026", "2027"];

type ReviewerSlot = "a" | "b";

function fmtAmount(n: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Math.abs(n));
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  if (!text) return {};
  try { return JSON.parse(text); } catch { return { error: text.slice(0, 200) }; }
}

const key = (r: { sheet: string; row: number }) => `${r.sheet}-${r.row}`;

// Render receipts through our origin so HTML blobs (served by Vercel Blob as
// attachments) display inline instead of triggering a download.
const blobView = (url: string) => `/api/receipts/blob-view?url=${encodeURIComponent(url)}`;

const isImage = (name: string) => /\.(png|jpe?g|webp|gif|bmp|svg)(\?|$)/i.test(name);

const isGoogleLink = (url: string) => /(?:drive|docs)\.google\.com/i.test(url);

// Convert a Drive/Docs share URL into its embeddable /preview form.
function googleEmbed(url: string): string {
  const file = url.match(/drive\.google\.com\/file\/d\/([^/?#]+)/i);
  if (file) return `https://drive.google.com/file/d/${file[1]}/preview`;
  const doc = url.match(/docs\.google\.com\/(document|spreadsheets|presentation)\/d\/([^/?#]+)/i);
  if (doc) return `https://docs.google.com/${doc[1]}/d/${doc[2]}/preview`;
  return url;
}

// The right iframe/img source for a receipt URL.
function viewSrc(url: string): string {
  return isGoogleLink(url) ? googleEmbed(url) : blobView(url);
}

export default function ReceiptsInternalControls() {
  const [year, setYear] = useState("2026");
  const [reviewer, setReviewer] = useState<ReviewerSlot | "">("");
  const [labels, setLabels] = useState<{ a: string; b: string }>({ a: "Reviewer A", b: "Reviewer B" });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<RowState[]>([]);
  const [previewRow, setPreviewRow] = useState<RowState | null>(null);

  const reviewers: { id: ReviewerSlot; label: string }[] = [
    { id: "a", label: labels.a },
    { id: "b", label: labels.b },
  ];

  // Load the two configured reviewer display names (Paperwork → Classify).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/financials/classifications");
        const data = await readJson(res);
        const org = data.org as { reviewerA?: string; reviewerB?: string } | undefined;
        if (!cancelled && org) {
          setLabels({ a: org.reviewerA || "Reviewer A", b: org.reviewerB || "Reviewer B" });
        }
      } catch {
        // Keep the defaults if the profile can't be read.
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const load = useCallback(async () => {
    if (!reviewer) {
      setRows([]);
      return;
    }
    setLoading(true);
    setError(null);
    setRows([]);
    try {
      const res = await fetch(`/api/receipts/ic?year=${year}&reviewer=${reviewer}`);
      const data = await readJson(res);
      if (!res.ok) throw new Error((data.error as string) || "Failed to load");
      setRows(
        ((data.rows as ICRow[]) || []).map((r) => ({ ...r, status: "idle", reason: "", message: "" }))
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, [year, reviewer]);

  useEffect(() => { load(); }, [load]);

  const patch = (k: string, fields: Partial<RowState>) =>
    setRows((prev) => prev.map((r) => (key(r) === k ? { ...r, ...fields } : r)));

  const review = async (r: RowState, action: "approve" | "reject") => {
    const k = key(r);
    if (action === "reject" && !r.reason.trim()) {
      patch(k, { status: "rejecting", message: "Enter a reason to reject." });
      return;
    }
    patch(k, { status: "working", message: "" });
    try {
      const res = await fetch("/api/receipts/ic-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          year, reviewer, sheet: r.sheet, row: r.row, action,
          reason: action === "reject" ? r.reason : undefined,
        }),
      });
      const data = await readJson(res);
      if (!res.ok) throw new Error((data.error as string) || "Action failed");
      // Drop the card - it's no longer in this reviewer's queue.
      setRows((prev) => prev.filter((x) => key(x) !== k));
    } catch (e) {
      patch(k, { status: action === "reject" ? "rejecting" : "idle", message: e instanceof Error ? e.message : "Action failed" });
    }
  };

  const reviewerLabel = reviewers.find((x) => x.id === reviewer)?.label || "";

  return (
    <div className="flex h-full">
      <div className="min-w-0 flex-1 overflow-y-auto bg-background">
      <div className="mx-auto max-w-6xl px-4 py-6">
        {/* Header / controls */}
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-hblue-50 text-hblue-600">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-semibold text-foreground">Internal Controls</h1>
              <p className="text-sm text-muted">
                {reviewer ? (
                  <>Receipts awaiting <span className="font-medium text-foreground">{reviewerLabel}</span>&apos;s review.</>
                ) : (
                  <>Select a reviewer to see receipts awaiting review.</>
                )}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={reviewer}
              onChange={(e) => setReviewer(e.target.value as ReviewerSlot | "")}
              className="rounded-lg border border-border bg-surface-alt px-3 py-1.5 text-sm text-foreground"
            >
              <option value="" disabled>Select reviewer…</option>
              {reviewers.map((r) => (<option key={r.id} value={r.id}>Reviewing as {r.label}</option>))}
            </select>
            <select
              value={year}
              onChange={(e) => setYear(e.target.value)}
              className="rounded-lg border border-border bg-surface-alt px-3 py-1.5 text-sm text-foreground"
            >
              {YEARS.map((y) => (<option key={y} value={y}>{y}</option>))}
            </select>
            <button
              onClick={load}
              disabled={loading}
              className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm text-foreground hover:bg-surface-alt disabled:opacity-50"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              Refresh
            </button>
          </div>
        </div>

        {error && (
          <p className="mb-4 flex items-center gap-2 text-sm text-red-600">
            <TriangleAlert className="h-4 w-4" /> {error}
          </p>
        )}

        {!loading && !error && !reviewer && (
          <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-border bg-surface py-16 text-center">
            <ShieldCheck className="h-8 w-8 text-hblue-500" />
            <p className="text-sm font-medium text-foreground">Choose a reviewer</p>
            <p className="text-xs text-muted">Select {labels.a} or {labels.b} above to load receipts awaiting review.</p>
          </div>
        )}

        {!loading && !error && reviewer && rows.length === 0 && (
          <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-border bg-surface py-16 text-center">
            <CheckCircle2 className="h-8 w-8 text-emerald-500" />
            <p className="text-sm font-medium text-foreground">All caught up</p>
            <p className="text-xs text-muted">No receipts awaiting {reviewerLabel}&apos;s review in {year}.</p>
          </div>
        )}

        {loading && (
          <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted">
            <Loader2 className="h-5 w-5 animate-spin" /> Loading receipts…
          </div>
        )}

        {/* Grid */}
        {rows.length > 0 && (
          <>
            <p className="mb-3 text-xs text-muted">{rows.length} awaiting review</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {rows.map((r) => (
                <ICCard key={key(r)} r={r} onReview={review} onPatch={patch} onExpand={setPreviewRow} />
              ))}
            </div>
          </>
        )}
      </div>
      </div>

      {/* Full preview panel */}
      {previewRow?.receiptUrl && (
        <aside className="flex w-[58%] min-w-[420px] max-w-[900px] shrink-0 flex-col border-l border-border bg-surface">
          <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2.5">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-foreground" title={previewRow.description}>
                {previewRow.description}
              </p>
              <p className="text-xs text-muted">
                {fmtAmount(previewRow.amount)} · {previewRow.date}
                {previewRow.category ? ` · ${previewRow.category}` : ""}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <a
                href={isGoogleLink(previewRow.receiptUrl) ? previewRow.receiptUrl : blobView(previewRow.receiptUrl)}
                target="_blank"
                rel="noreferrer"
                title="Open in new tab"
                className="rounded-md p-1.5 text-muted hover:bg-surface-alt hover:text-foreground"
              >
                <ExternalLink className="h-4 w-4" />
              </a>
              <button
                onClick={() => setPreviewRow(null)}
                title="Close preview"
                className="rounded-md p-1.5 text-muted hover:bg-surface-alt hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
          {!isGoogleLink(previewRow.receiptUrl) && isImage(previewRow.receiptName || previewRow.receiptUrl) ? (
            <div className="flex-1 overflow-auto bg-white p-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={blobView(previewRow.receiptUrl)} alt="Receipt" className="mx-auto h-auto max-w-full" />
            </div>
          ) : (
            <iframe
              key={key(previewRow)}
              src={viewSrc(previewRow.receiptUrl)}
              title="Receipt preview"
              className="h-full w-full flex-1 bg-white"
            />
          )}
        </aside>
      )}
    </div>
  );
}

function ICCard({
  r,
  onReview,
  onPatch,
  onExpand,
}: {
  r: RowState;
  onReview: (r: RowState, action: "approve" | "reject") => void;
  onPatch: (k: string, fields: Partial<RowState>) => void;
  onExpand: (r: RowState) => void;
}) {
  const k = key(r);
  const canEdit = useCanEdit("receipts");
  const busy = r.status === "working";
  const gdoc = r.receiptUrl ? isGoogleLink(r.receiptUrl) : false;
  const img = r.receiptUrl ? !gdoc && isImage(r.receiptName || r.receiptUrl) : false;
  return (
    <div className="flex flex-col overflow-hidden rounded-xl border border-border bg-surface">
      {/* Meta */}
      <div className="border-b border-border px-3 py-2">
        <div className="flex items-baseline justify-between gap-2">
          <span className="font-semibold text-foreground tabular-nums">{fmtAmount(r.amount)}</span>
          <span className="text-xs text-muted">{r.date}</span>
        </div>
        <p className="mt-0.5 truncate text-xs text-foreground" title={r.description}>{r.description}</p>
        <p className="truncate text-[11px] text-muted" title={r.category}>
          {r.category || "—"} · {r.sheet} row {r.row}
        </p>
      </div>

      {/* Receipt preview - scaled to fit the card width */}
      <div className="relative h-52 overflow-hidden bg-white">
        {r.receiptUrl ? (
          gdoc ? (
            // Drive/Docs viewer is responsive - fits the card on its own.
            <iframe src={viewSrc(r.receiptUrl)} title={`Receipt ${r.row}`} className="h-full w-full" />
          ) : img ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={blobView(r.receiptUrl)} alt={`Receipt ${r.row}`} className="h-full w-full object-contain" />
          ) : (
            // Give the iframe a wider logical viewport, then scale it down so
            // wide receipts/emails fit the card width with no horizontal scroll.
            <iframe
              src={blobView(r.receiptUrl)}
              title={`Receipt ${r.row}`}
              scrolling="no"
              style={{ width: "160%", height: "160%", transform: "scale(0.625)", transformOrigin: "top left", border: 0 }}
            />
          )
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-1 bg-surface-alt px-3 text-center text-muted">
            <FileQuestion className="h-6 w-6" />
            <p className="text-[11px]">No linked file — logged by filename only</p>
            <p className="break-all text-[11px] font-medium text-foreground">{r.receiptName}</p>
            <p className="text-[10px]">Stored outside the sheet (e.g. a Drive folder)</p>
          </div>
        )}
        {r.receiptUrl && (
          <div className="absolute right-1.5 top-1.5 flex items-center gap-1">
            <button
              onClick={() => onExpand(r)}
              title="Expand preview"
              className="rounded-md bg-surface/90 p-1 text-muted shadow hover:text-hblue-600"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
            <a
              href={gdoc ? r.receiptUrl : blobView(r.receiptUrl)}
              target="_blank"
              rel="noreferrer"
              title="Open receipt in new tab"
              className="rounded-md bg-surface/90 p-1 text-muted shadow hover:text-hblue-600"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        )}
      </div>

      {/* Actions */}
      <div className="border-t border-border p-2">
        {r.status === "rejecting" ? (
          <div className="space-y-1.5">
            <textarea
              value={r.reason}
              onChange={(e) => onPatch(k, { reason: e.target.value })}
              placeholder="Reason for rejection…"
              rows={2}
              className="w-full resize-none rounded-md border border-border bg-surface px-2 py-1 text-xs text-foreground"
            />
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => onReview(r, "reject")}
                disabled={busy || !canEdit}
                className="flex flex-1 items-center justify-center gap-1 rounded-md bg-red-500 px-2 py-1 text-xs font-medium text-white hover:bg-red-600 disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <XCircle className="h-3.5 w-3.5" />}
                Confirm reject
              </button>
              <button
                onClick={() => onPatch(k, { status: "idle", reason: "", message: "" })}
                disabled={busy}
                className="rounded-md border border-border px-2 py-1 text-xs text-foreground hover:bg-surface-alt"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => onReview(r, "approve")}
              disabled={busy || !canEdit}
              className="flex flex-1 items-center justify-center gap-1 rounded-md bg-emerald-500 px-2 py-1 text-xs font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
              Approve
            </button>
            <button
              onClick={() => onPatch(k, { status: "rejecting", message: "" })}
              disabled={busy || !canEdit}
              className="flex items-center justify-center gap-1 rounded-md border border-border px-2 py-1 text-xs text-foreground hover:bg-surface-alt disabled:opacity-50"
            >
              <XCircle className="h-3.5 w-3.5" /> Reject
            </button>
          </div>
        )}
        {r.message && <p className="mt-1 text-[11px] text-red-600">{r.message}</p>}
      </div>
    </div>
  );
}
