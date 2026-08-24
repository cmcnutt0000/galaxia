"use client";

import { useCallback, useRef, useState } from "react";
import {
  ReceiptText,
  Upload,
  Loader2,
  CheckCircle2,
  XCircle,
  RefreshCw,
  ExternalLink,
  TriangleAlert,
  FileText,
  Trash2,
  Mail,
  ListChecks,
  Search,
  PanelRightOpen,
  X,
  Pencil,
  ShieldCheck,
  HardDrive,
} from "lucide-react";
import ReceiptsInternalControls from "./ReceiptsInternalControls";

// ---------------------------------------------------------------------------
// Types - a unified match "candidate" from either source. NOTHING is stored
// server-side until the user approves; manual files live in the browser, Gmail
// matches are descriptors the server re-fetches on approval.
// ---------------------------------------------------------------------------

interface MatchSuggestion {
  sheet: string;
  row: number;
  confidence: "high" | "medium" | "low";
  reason: string;
}

interface Candidate {
  id: string;
  source: "manual" | "gmail" | "drive";
  fileName: string;
  vendor: string;
  amount: number;
  receiptDate: string;
  bestMatch: MatchSuggestion | null;
  alternates: { sheet: string; row: number; reason: string }[];
  alreadyApproved: boolean;
  vendorMatch?: boolean;
  notes: string;
  error?: string | null;
  // gmail-only descriptor
  messageId?: string;
  mode?: "attachment" | "body";
  attachmentId?: string | null;
  // Gusto payroll: one email covering many rows - approving links them all.
  group?: { sheet: string; row: number; date: string; amount: number; name: string }[];
  // drive-only descriptor
  fileId?: string;
}

interface DriveSkipped {
  id: string;
  name: string;
  path: string;
  note: string;
}

type ClientStatus = "idle" | "approving" | "approved" | "rejected" | "rematching";

interface ResultItem extends Candidate {
  status: ClientStatus;
  targetSheet: string;
  targetRow: number | "";
  hint: string;
  message: string;
  needsForce: boolean;
  previewUrl?: string;
}

interface MissingRow {
  sheet: string;
  row: number;
  date: string;
  amount: number;
  description: string;
}

const YEARS = ["2025", "2026", "2027"];
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const CONFIDENCE_BADGE: Record<string, string> = {
  high: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300",
  medium: "bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300",
  low: "bg-red-100 text-red-700 dark:bg-red-500/20 dark:text-red-300",
};

function fmtAmount(n: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  if (!text) return {};
  try { return JSON.parse(text); } catch { return { error: text.slice(0, 200) }; }
}

function gmailPreviewUrl(c: Candidate): string {
  const p = new URLSearchParams({ messageId: c.messageId || "", mode: c.mode || "body" });
  if (c.attachmentId) p.set("attachmentId", c.attachmentId);
  return `/api/receipts/preview?${p.toString()}`;
}

function drivePreviewUrl(c: Candidate): string {
  return `/api/receipts/preview?source=drive&fileId=${encodeURIComponent(c.fileId || "")}`;
}

function toItem(c: Candidate, previewUrl?: string): ResultItem {
  return {
    ...c,
    status: "idle",
    targetSheet: c.bestMatch?.sheet || "",
    targetRow: c.bestMatch?.row ?? "",
    hint: "",
    message: "",
    needsForce: false,
    previewUrl,
  };
}

export default function ReceiptsView() {
  const [tab, setTab] = useState<"entry" | "ic">("entry");
  const [year, setYear] = useState("2026");
  const [files, setFiles] = useState<File[]>([]);
  const [processing, setProcessing] = useState(false);
  const [items, setItems] = useState<ResultItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // Manual files held in the browser until approved (keyed by candidate id).
  const filesById = useRef<Map<string, File>>(new Map());

  // Gmail scan
  const [scanMonth, setScanMonth] = useState("January");
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [needsReconsent, setNeedsReconsent] = useState(false);
  const [missing, setMissing] = useState<MissingRow[]>([]);
  const [scanSummary, setScanSummary] = useState<string | null>(null);
  const [scanProgress, setScanProgress] = useState<{ index: number; total: number; label: string } | null>(null);
  const [previewItem, setPreviewItem] = useState<ResultItem | null>(null);

  // Google Drive scan
  const [driveScanning, setDriveScanning] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [driveSummary, setDriveSummary] = useState<string | null>(null);
  const [driveProgress, setDriveProgress] = useState<{ index: number; total: number; label: string } | null>(null);
  const [driveSkipped, setDriveSkipped] = useState<DriveSkipped[]>([]);

  const addFiles = useCallback((list: FileList | null) => {
    if (!list) return;
    setFiles((prev) => {
      const merged = [...prev];
      for (const f of Array.from(list)) {
        if (!merged.some((m) => m.name === f.name && m.size === f.size)) merged.push(f);
      }
      return merged.slice(0, 20);
    });
  }, []);

  const removeFile = (idx: number) => setFiles((prev) => prev.filter((_, i) => i !== idx));

  const patch = (id: string, fields: Partial<ResultItem>) =>
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...fields } : it)));

  // -------------------------------------------------------------------------
  // Manual upload → match only (no storage)
  // -------------------------------------------------------------------------
  const process = async () => {
    if (!files.length) return;
    setProcessing(true);
    setError(null);
    setItems([]);
    setMissing([]);
    setScanSummary(null);
    setDriveSummary(null);
    setDriveSkipped([]);
    try {
      const fd = new FormData();
      fd.append("year", year);
      for (const f of files) fd.append("files", f);
      const res = await fetch("/api/receipts", { method: "POST", body: fd });
      const data = await readJson(res);
      if (!res.ok) throw new Error((data.error as string) || "Processing failed");
      const results = (data.results as Candidate[]) || [];
      results.forEach((c, i) => { if (files[i]) filesById.current.set(c.id, files[i]); });
      setItems(results.map((c, i) => toItem(c, files[i] ? URL.createObjectURL(files[i]) : undefined)));
      setFiles([]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Processing failed");
    } finally {
      setProcessing(false);
    }
  };

  // -------------------------------------------------------------------------
  // Gmail scan (streams descriptors)
  // -------------------------------------------------------------------------
  const scanGmail = async () => {
    setScanning(true);
    setScanError(null);
    setNeedsReconsent(false);
    setError(null);
    setItems([]);
    setMissing([]);
    setScanSummary(null);
    setScanProgress(null);
    setDriveSummary(null);
    setDriveSkipped([]);
    try {
      const res = await fetch("/api/receipts/gmail-scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ year, month: scanMonth }),
      });
      if (!res.ok || !res.body) {
        const data = await readJson(res);
        if (data.needsReconsent) setNeedsReconsent(true);
        throw new Error((data.error as string) || "Scan failed");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      let streamErr: string | null = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const chunks = buf.split("\n\n");
        buf = chunks.pop() || "";
        for (const chunk of chunks) {
          const line = chunk.replace(/^data: /, "").trim();
          if (!line) continue;
          let ev: Record<string, unknown>;
          try { ev = JSON.parse(line); } catch { continue; }

          if (ev.type === "start") {
            setScanProgress({ index: 0, total: Number(ev.total), label: "" });
          } else if (ev.type === "progress") {
            setScanProgress({ index: Number(ev.index), total: Number(ev.total), label: String(ev.label) });
          } else if (ev.type === "found") {
            const c = ev.candidate as Candidate;
            setItems((prev) => [...prev, toItem(c, gmailPreviewUrl(c))]);
          } else if (ev.type === "missing") {
            setMissing((prev) => [...prev, ev.row as MissingRow]);
          } else if (ev.type === "done") {
            setScanSummary(
              `Scanned ${ev.scanned} missing row${ev.scanned === 1 ? "" : "s"} in ${scanMonth} ${year}: ` +
                `found ${ev.foundCount}, ${ev.missingCount} still missing.`
            );
          } else if (ev.type === "error") {
            if (ev.needsReconsent) setNeedsReconsent(true);
            streamErr = String(ev.error || "Scan failed");
          }
        }
      }
      if (streamErr) setScanError(streamErr);
    } catch (e) {
      setScanError(e instanceof Error ? e.message : "Scan failed");
    } finally {
      setScanning(false);
      setScanProgress(null);
    }
  };

  // -------------------------------------------------------------------------
  // Google Drive scan (streams descriptors; extraction is cached server-side)
  // -------------------------------------------------------------------------
  const scanDrive = async () => {
    setDriveScanning(true);
    setDriveError(null);
    setError(null);
    setItems([]);
    setMissing([]);
    setScanSummary(null);
    setDriveSummary(null);
    setDriveSkipped([]);
    setDriveProgress(null);
    try {
      const res = await fetch("/api/receipts/drive-scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ year }),
      });
      if (!res.ok || !res.body) {
        const data = await readJson(res);
        throw new Error((data.error as string) || "Drive scan failed");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      let streamErr: string | null = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const chunks = buf.split("\n\n");
        buf = chunks.pop() || "";
        for (const chunk of chunks) {
          const line = chunk.replace(/^data: /, "").trim();
          if (!line) continue;
          let ev: Record<string, unknown>;
          try { ev = JSON.parse(line); } catch { continue; }

          if (ev.type === "start") {
            setDriveProgress({ index: 0, total: Number(ev.total), label: "" });
          } else if (ev.type === "progress") {
            setDriveProgress({ index: Number(ev.index), total: Number(ev.total), label: String(ev.label) });
          } else if (ev.type === "found") {
            const c = ev.candidate as Candidate;
            setItems((prev) => [...prev, toItem(c, drivePreviewUrl(c))]);
          } else if (ev.type === "skipped") {
            const f = ev.file as DriveSkipped;
            setDriveSkipped((prev) => [...prev, f]);
          } else if (ev.type === "done") {
            const cachedNote = Number(ev.cachedCount) ? `, ${ev.cachedCount} from cache` : "";
            const linkedNote = Number(ev.linkedCount) ? `, ${ev.linkedCount} already had a receipt` : "";
            setDriveSummary(
              `Scanned ${ev.scanned} file${ev.scanned === 1 ? "" : "s"} in Drive for ${year}: ` +
                `found ${ev.foundCount}${cachedNote}${linkedNote}` +
                `${Number(ev.skippedCount) ? `, ${ev.skippedCount} unreadable` : ""}.`
            );
          } else if (ev.type === "error") {
            streamErr = String(ev.error || "Drive scan failed");
          }
        }
      }
      if (streamErr) setDriveError(streamErr);
    } catch (e) {
      setDriveError(e instanceof Error ? e.message : "Drive scan failed");
    } finally {
      setDriveScanning(false);
      setDriveProgress(null);
    }
  };

  // -------------------------------------------------------------------------
  // Approve (the only thing that persists) / reject / search again
  // -------------------------------------------------------------------------
  const approve = async (it: ResultItem, force = false) => {
    if (!it.targetSheet || !it.targetRow) {
      patch(it.id, { message: "Choose a sheet and row first." });
      return;
    }
    patch(it.id, { status: "approving", message: "", needsForce: false });
    try {
      let res: Response;
      if (it.source === "manual") {
        const file = filesById.current.get(it.id);
        if (!file) throw new Error("File no longer in memory — re-upload it.");
        const fd = new FormData();
        fd.append("file", file);
        fd.append("year", year);
        fd.append("sheet", it.targetSheet);
        fd.append("row", String(it.targetRow));
        fd.append("label", it.vendor || "Receipt");
        fd.append("vendor", it.vendor);
        fd.append("amount", String(it.amount));
        if (it.receiptDate) fd.append("receiptDate", it.receiptDate);
        fd.append("force", String(force));
        res = await fetch("/api/receipts/approve", { method: "POST", body: fd });
      } else {
        const driveFields = it.source === "drive"
          ? { source: "drive", fileId: it.fileId }
          : { source: "gmail", messageId: it.messageId, mode: it.mode, attachmentId: it.attachmentId };
        res = await fetch("/api/receipts/approve", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...driveFields,
            fileName: it.fileName,
            year,
            sheet: it.targetSheet,
            row: it.targetRow,
            label: it.vendor || "Receipt",
            vendor: it.vendor,
            amount: it.amount,
            receiptDate: it.receiptDate || null,
            force,
            ...(it.group?.length ? { group: it.group } : {}),
          }),
        });
      }
      const data = await readJson(res);
      if (res.status === 409 && data.needsForce) {
        patch(it.id, { status: "idle", needsForce: true, message: "That row already has a receipt. Overwrite?" });
        return;
      }
      if (!res.ok) throw new Error((data.error as string) || "Approve failed");
      filesById.current.delete(it.id);
      if (Array.isArray(data.linked)) {
        const linked = data.linked as { sheet: string; row: number }[];
        const skipped = (data.skipped as { sheet: string; row: number }[]) || [];
        patch(it.id, {
          status: "approved",
          message:
            `Linked ${linked.length} row${linked.length === 1 ? "" : "s"}` +
            (skipped.length
              ? ` · skipped ${skipped.length} that already had a receipt (rows ${skipped.map((s) => s.row).join(", ")})`
              : ""),
        });
      } else {
        patch(it.id, { status: "approved", message: `Linked to ${data.sheet} row ${data.row}` });
      }
    } catch (e) {
      patch(it.id, { status: "idle", message: e instanceof Error ? e.message : "Approve failed" });
    }
  };

  const reject = (it: ResultItem) => {
    // Nothing was stored - just drop it from the list.
    filesById.current.delete(it.id);
    setItems((prev) => prev.filter((x) => x.id !== it.id));
  };

  const searchAgain = async (it: ResultItem) => {
    const file = filesById.current.get(it.id);
    if (!file) return;
    patch(it.id, { status: "rematching", message: "" });
    try {
      const fd = new FormData();
      fd.append("year", year);
      fd.append("files", file);
      if (it.hint) fd.append("hint", it.hint);
      const res = await fetch("/api/receipts", { method: "POST", body: fd });
      const data = await readJson(res);
      if (!res.ok) throw new Error((data.error as string) || "Re-match failed");
      const c = ((data.results as Candidate[]) || [])[0];
      if (!c) throw new Error("No result");
      patch(it.id, {
        status: "idle",
        vendor: c.vendor,
        amount: c.amount,
        receiptDate: c.receiptDate,
        bestMatch: c.bestMatch,
        alternates: c.alternates,
        notes: c.notes,
        targetSheet: c.bestMatch?.sheet || "",
        targetRow: c.bestMatch?.row ?? "",
      });
    } catch (e) {
      patch(it.id, { status: "idle", message: e instanceof Error ? e.message : "Re-match failed" });
    }
  };

  const approveAll = async () => {
    // Skip vendor-mismatch matches - those need a deliberate individual approve.
    const pending = items.filter(
      (it) =>
        it.status === "idle" && !it.error && it.targetSheet && it.targetRow &&
        !it.needsForce && it.vendorMatch !== false
    );
    for (const it of pending) await approve(it);
  };

  const pendingCount = items.filter(
    (it) => it.status === "idle" && !it.error && it.targetSheet && it.targetRow
  ).length;

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------
  const tabBtn = (id: "entry" | "ic", label: string, Icon: typeof Pencil) => (
    <button
      onClick={() => setTab(id)}
      className={`flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium transition-colors ${
        tab === id
          ? "border-hblue-500 text-hblue-600"
          : "border-transparent text-muted hover:text-foreground"
      }`}
    >
      <Icon className="h-4 w-4" /> {label}
    </button>
  );

  return (
    <div className="flex h-full flex-col">
      {/* Tabs */}
      <div className="flex shrink-0 items-center gap-1 border-b border-border bg-surface px-3">
        {tabBtn("entry", "Entry", Pencil)}
        {tabBtn("ic", "Internal Controls", ShieldCheck)}
      </div>

      {tab === "ic" ? (
        <div className="min-h-0 flex-1">
          <ReceiptsInternalControls />
        </div>
      ) : (
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto xl:flex-row xl:overflow-hidden">
      <div className="min-w-0 flex-1 overflow-y-auto bg-background">
      <div className="mx-auto max-w-4xl px-4 py-6">
        {/* Header */}
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-hblue-50 text-hblue-600">
            <ReceiptText className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm text-muted">
              Nothing is saved until you approve.
            </p>
          </div>
        </div>

        {/* Gmail scan */}
        <div className="mb-4 rounded-xl border border-border bg-surface p-4">
          <div className="mb-3 flex items-center gap-2">
            <Mail className="h-4 w-4 text-hblue-500" />
            <h2 className="text-sm font-semibold text-foreground">Scan Gmail for a whole month</h2>
          </div>
          <p className="mb-3 text-xs text-muted">
            Finds every expense missing a receipt and searches your Gmail for the exact amount.
            Matches are previewed for review — approving pulls the receipt and links it.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={scanMonth}
              onChange={(e) => setScanMonth(e.target.value)}
              className="rounded-lg border border-border bg-surface-alt px-3 py-1.5 text-sm text-foreground"
            >
              {MONTHS.map((m) => (<option key={m} value={m}>{m}</option>))}
            </select>
            <select
              value={year}
              onChange={(e) => setYear(e.target.value)}
              className="rounded-lg border border-border bg-surface-alt px-3 py-1.5 text-sm text-foreground"
            >
              {YEARS.map((y) => (<option key={y} value={y}>{y}</option>))}
            </select>
            <button
              onClick={scanGmail}
              disabled={scanning}
              className="hud-btn hud-btn--primary flex items-center gap-2 px-4 py-1.5 text-sm"
            >
              {scanning ? (
                <><Loader2 className="h-4 w-4 animate-spin" /> Scanning {scanMonth}…</>
              ) : (
                <><Search className="h-4 w-4" /> Scan Gmail</>
              )}
            </button>
          </div>
          {scanning && scanProgress && (
            <div className="mt-3">
              <div className="mb-1.5 flex items-center justify-between text-xs text-muted">
                <span className="flex items-center gap-1.5 truncate">
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                  {scanProgress.total > 0
                    ? `Checking ${scanProgress.index}/${scanProgress.total}: ${scanProgress.label}`
                    : "Reading budget rows…"}
                </span>
                <span className="shrink-0 tabular-nums">{items.length} found · {missing.length} missing</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-alt">
                <div
                  className="h-full rounded-full bg-hblue-500 transition-all"
                  style={{ width: scanProgress.total ? `${(scanProgress.index / scanProgress.total) * 100}%` : "5%" }}
                />
              </div>
            </div>
          )}
          {scanSummary && <p className="mt-3 text-sm text-foreground">{scanSummary}</p>}
          {scanError && (
            <div className="mt-3 text-sm text-red-600">
              <p className="flex items-center gap-2"><TriangleAlert className="h-4 w-4" /> {scanError}</p>
              {needsReconsent && (
                <p className="mt-1 text-xs text-muted">
                  Gmail access needs to be granted. Sign out and back in, then approve the Gmail permission.
                </p>
              )}
            </div>
          )}
        </div>

        {/* Google Drive scan */}
        <div className="mb-4 rounded-xl border border-border bg-surface p-4">
          <div className="mb-3 flex items-center gap-2">
            <HardDrive className="h-4 w-4 text-hblue-500" />
            <h2 className="text-sm font-semibold text-foreground">Scan the receipts Google Drive folder</h2>
          </div>
          <p className="mb-3 text-xs text-muted">
            Reads every receipt in the Drive folder for {year}, matches each to a budget row, and remembers
            what it read so re-scans are fast. Linked receipts drop off the list.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={year}
              onChange={(e) => setYear(e.target.value)}
              className="rounded-lg border border-border bg-surface-alt px-3 py-1.5 text-sm text-foreground"
            >
              {YEARS.map((y) => (<option key={y} value={y}>{y}</option>))}
            </select>
            <button
              onClick={scanDrive}
              disabled={driveScanning}
              className="hud-btn hud-btn--primary flex items-center gap-2 px-4 py-1.5 text-sm"
            >
              {driveScanning ? (
                <><Loader2 className="h-4 w-4 animate-spin" /> Scanning Drive…</>
              ) : (
                <><Search className="h-4 w-4" /> Scan Drive</>
              )}
            </button>
          </div>
          {driveScanning && driveProgress && (
            <div className="mt-3">
              <div className="mb-1.5 flex items-center justify-between text-xs text-muted">
                <span className="flex items-center gap-1.5 truncate">
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                  {driveProgress.total > 0
                    ? `Reading ${driveProgress.index}/${driveProgress.total}: ${driveProgress.label}`
                    : "Listing Drive files…"}
                </span>
                <span className="shrink-0 tabular-nums">{items.length} found · {driveSkipped.length} skipped</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-alt">
                <div
                  className="h-full rounded-full bg-hblue-500 transition-all"
                  style={{ width: driveProgress.total ? `${(driveProgress.index / driveProgress.total) * 100}%` : "5%" }}
                />
              </div>
            </div>
          )}
          {driveSummary && <p className="mt-3 text-sm text-foreground">{driveSummary}</p>}
          {driveError && (
            <p className="mt-3 flex items-center gap-2 text-sm text-red-600">
              <TriangleAlert className="h-4 w-4" /> {driveError}
            </p>
          )}
        </div>

        {/* Uploader */}
        <div className="mb-6 rounded-xl border border-border bg-surface p-4">
          <div className="mb-3 flex items-center gap-3">
            <label className="text-sm font-medium text-foreground">Budget year</label>
            <select
              value={year}
              onChange={(e) => setYear(e.target.value)}
              className="rounded-lg border border-border bg-surface-alt px-3 py-1.5 text-sm text-foreground"
            >
              {YEARS.map((y) => (<option key={y} value={y}>{y}</option>))}
            </select>
          </div>

          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); addFiles(e.dataTransfer.files); }}
            onClick={() => fileInput.current?.click()}
            className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-border py-8 text-center transition-colors hover:border-hblue-300 hover:bg-surface-alt"
          >
            <Upload className="h-6 w-6 text-muted" />
            <p className="text-sm text-foreground">Drag receipts here or click to browse</p>
            <p className="text-xs text-muted">Images or PDFs · up to 20 at a time</p>
            <input
              ref={fileInput}
              type="file"
              multiple
              accept="image/png,image/jpeg,image/webp,image/gif,application/pdf"
              className="hidden"
              onChange={(e) => addFiles(e.target.files)}
            />
          </div>

          {files.length > 0 && (
            <div className="mt-3 space-y-1">
              {files.map((f, i) => (
                <div key={`${f.name}-${i}`} className="flex items-center justify-between rounded-lg bg-surface-alt px-3 py-1.5 text-sm">
                  <span className="flex items-center gap-2 text-foreground">
                    <FileText className="h-3.5 w-3.5 text-muted" />
                    {f.name}
                  </span>
                  <button onClick={(e) => { e.stopPropagation(); removeFile(i); }} className="text-muted hover:text-red-500">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <button
            onClick={process}
            disabled={!files.length || processing}
            className="hud-btn hud-btn--primary mt-3 flex items-center gap-2 px-4 py-2 text-sm"
          >
            {processing ? (
              <><Loader2 className="h-4 w-4 animate-spin" /> Reading {files.length} receipt{files.length === 1 ? "" : "s"}…</>
            ) : (
              <>Process {files.length || ""} receipt{files.length === 1 ? "" : "s"}</>
            )}
          </button>

          {error && (
            <p className="mt-3 flex items-center gap-2 text-sm text-red-600">
              <TriangleAlert className="h-4 w-4" /> {error}
            </p>
          )}
        </div>

        {/* Approve all */}
        {pendingCount > 1 && (
          <div className="sticky top-0 z-10 mb-2 flex items-center justify-between rounded-lg border border-border bg-surface px-3 py-2">
            <span className="text-sm font-medium text-foreground">{pendingCount} matches ready to approve</span>
            <button
              onClick={approveAll}
              className="flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-600"
            >
              <ListChecks className="h-4 w-4" /> Approve all
            </button>
          </div>
        )}

        {/* Results */}
        {items.length > 0 && (
          <div className="space-y-2">
            {items.map((it) => (
              <ResultCard
                key={it.id}
                it={it}
                onApprove={approve}
                onReject={reject}
                onSearchAgain={searchAgain}
                onPatch={patch}
                onPreview={setPreviewItem}
                isPreviewing={previewItem?.id === it.id}
              />
            ))}
          </div>
        )}

        {/* Still missing after Gmail scan */}
        {missing.length > 0 && (
          <div className="mt-6 rounded-xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-500/30 dark:bg-amber-500/10">
            <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-amber-700 dark:text-amber-300">
              <TriangleAlert className="h-4 w-4" /> Still missing a receipt ({missing.length})
            </div>
            <p className="mb-3 text-xs text-amber-700/80 dark:text-amber-300/80">
              No matching email found — upload these manually above.
            </p>
            <div className="space-y-1">
              {missing.map((m) => (
                <div key={`${m.sheet}-${m.row}`} className="flex items-center justify-between rounded-lg bg-surface px-3 py-1.5 text-sm">
                  <span className="text-foreground">{m.description}</span>
                  <span className="text-muted">{fmtAmount(Math.abs(m.amount))} · {m.date} · {m.sheet} row {m.row}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Drive files the scanner couldn't read */}
        {driveSkipped.length > 0 && (
          <div className="mt-6 rounded-xl border border-border bg-surface p-4">
            <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-foreground">
              <HardDrive className="h-4 w-4 text-muted" /> Drive files we couldn&apos;t read ({driveSkipped.length})
            </div>
            <p className="mb-3 text-xs text-muted">
              No amount could be read (too large, blank, or not a receipt). Upload these manually if needed.
            </p>
            <div className="space-y-1">
              {driveSkipped.map((f) => (
                <div key={f.id} className="flex items-center justify-between gap-3 rounded-lg bg-surface-alt px-3 py-1.5 text-sm">
                  <span className="min-w-0 truncate text-foreground">{f.path ? `${f.path}/` : ""}{f.name}</span>
                  <span className="shrink-0 text-xs text-muted">{f.note}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
      </div>

      {/* Preview panel - docked beside the list, swaps when you click another card */}
      {previewItem && previewItem.previewUrl && (
        <aside className="flex h-[60dvh] min-h-[28rem] w-full max-w-none shrink-0 flex-col border-t border-border bg-surface xl:h-auto xl:min-h-0 xl:w-[44%] xl:min-w-[400px] xl:max-w-[680px] xl:border-l xl:border-t-0">
          <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2.5">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-foreground">
                {previewItem.vendor || previewItem.fileName}
              </p>
              <p className="text-xs text-muted">
                {fmtAmount(previewItem.amount)}
                {previewItem.receiptDate ? ` · ${previewItem.receiptDate}` : ""}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <a
                href={previewItem.previewUrl}
                target="_blank"
                rel="noreferrer"
                title="Open in new tab"
                className="rounded-md p-1.5 text-muted hover:bg-surface-alt hover:text-foreground"
              >
                <ExternalLink className="h-4 w-4" />
              </a>
              <button
                onClick={() => setPreviewItem(null)}
                title="Close preview"
                className="rounded-md p-1.5 text-muted hover:bg-surface-alt hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
          <iframe
            key={previewItem.id}
            src={previewItem.previewUrl}
            title="Receipt preview"
            className="h-full w-full flex-1 bg-white"
          />
        </aside>
      )}
      </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Result card
// ---------------------------------------------------------------------------

function ResultCard({
  it,
  onApprove,
  onReject,
  onSearchAgain,
  onPatch,
  onPreview,
  isPreviewing,
}: {
  it: ResultItem;
  onApprove: (it: ResultItem, force?: boolean) => void;
  onReject: (it: ResultItem) => void;
  onSearchAgain: (it: ResultItem) => void;
  onPatch: (id: string, fields: Partial<ResultItem>) => void;
  onPreview: (it: ResultItem) => void;
  isPreviewing: boolean;
}) {
  const m = it;
  const done = it.status === "approved";
  const busy = it.status === "approving" || it.status === "rematching";
  const [showSearch, setShowSearch] = useState(false);

  return (
    <div className={`flex overflow-hidden rounded-lg border bg-surface ${done ? "border-emerald-300" : "border-border"}`}>
      <div className="min-w-0 flex-1 px-3 py-2">
      {/* Header line */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2 text-sm">
          <span className="shrink-0 font-semibold text-foreground tabular-nums">{fmtAmount(m.amount)}</span>
          {m.receiptDate && <span className="shrink-0 text-xs text-muted">{m.receiptDate}</span>}
          {m.vendor && <span className="truncate text-muted">{m.vendor}</span>}
          {it.source === "gmail" && it.messageId && (
            <a
              href={`https://mail.google.com/mail/u/0/#all/${it.messageId}`}
              target="_blank"
              rel="noreferrer"
              className="flex shrink-0 items-center gap-1 rounded border border-border px-1.5 py-0.5 text-[10px] font-medium text-muted hover:bg-surface-alt hover:text-hblue-500"
              title="Open the original email in Gmail"
            >
              <Mail className="h-3 w-3" /> Email
            </a>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {it.group?.length ? (
            !done && (
              <span className="flex items-center gap-1.5 text-xs">
                <span className="text-foreground">{it.group.length} rows</span>
                <span className={`rounded px-1 py-0.5 text-[9px] font-semibold ${CONFIDENCE_BADGE.high}`}>
                  payroll run
                </span>
              </span>
            )
          ) : m.bestMatch && !done ? (
            <span className="flex items-center gap-1.5 text-xs">
              <span className="text-foreground">{m.bestMatch.sheet} {m.bestMatch.row}</span>
              <span className={`rounded px-1 py-0.5 text-[9px] font-semibold ${CONFIDENCE_BADGE[m.bestMatch.confidence]}`}>
                {m.bestMatch.confidence}
              </span>
            </span>
          ) : !m.bestMatch && !done && !it.error ? (
            <span className="text-xs text-amber-600 dark:text-amber-400">no match</span>
          ) : null}
          {done && <CheckCircle2 className="h-4 w-4 text-emerald-500" />}
        </div>
      </div>

      {/* Gusto payroll group - every line this one email pays for */}
      {it.group && it.group.length > 0 && !done && (
        <div className="mt-1.5 rounded-md border border-border bg-surface-alt/40 px-2.5 py-1.5">
          {it.group.map((g) => (
            <div key={`${g.sheet}-${g.row}`} className="flex items-center justify-between gap-3 py-0.5 text-xs">
              <span className="min-w-0 truncate text-foreground">{g.name || "Payroll line"}</span>
              <span className="flex shrink-0 items-center gap-2 text-muted">
                <span className="tabular-nums">{fmtAmount(g.amount)}</span>
                <span>{g.sheet} {g.row}</span>
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Reason + warnings */}
      {!done && !it.error && (m.bestMatch?.reason || (m.notes && !m.bestMatch)) && (
        <p className="mt-0.5 line-clamp-1 text-xs text-muted" title={m.bestMatch?.reason || m.notes}>
          {m.bestMatch?.reason || m.notes}
        </p>
      )}
      {it.error && (
        <p className="mt-1 flex items-center gap-1.5 text-xs text-red-600">
          <TriangleAlert className="h-3.5 w-3.5 shrink-0" /> {it.error}
        </p>
      )}
      {!done && !it.error && it.bestMatch && it.vendorMatch === false && (
        <p className="mt-1 flex items-center gap-1.5 rounded bg-amber-50 px-2 py-1 text-xs font-medium text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
          <TriangleAlert className="h-3.5 w-3.5 shrink-0" /> Vendor may not match — matched mainly on amount. Verify before approving.
        </p>
      )}
      {!done && it.alreadyApproved && (
        <p className="mt-1 flex items-center gap-1.5 text-xs text-amber-600 dark:text-amber-400">
          <TriangleAlert className="h-3.5 w-3.5 shrink-0" /> This exact file was already approved before.
        </p>
      )}

      {/* Actions */}
      {!done && !it.error && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {it.needsForce ? (
            <button
              onClick={() => onApprove(it, true)}
              disabled={busy}
              className="flex items-center gap-1 rounded-md bg-amber-500 px-2.5 py-1 text-xs font-medium text-white hover:bg-amber-600 disabled:opacity-50"
            >
              <TriangleAlert className="h-3.5 w-3.5" /> Overwrite
            </button>
          ) : (
            <button
              onClick={() => onApprove(it)}
              disabled={busy}
              className="flex items-center gap-1 rounded-md bg-emerald-500 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
            >
              {it.status === "approving" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
              Approve
            </button>
          )}
          <button
            onClick={() => onReject(it)}
            disabled={busy}
            className="flex items-center gap-1 rounded-md border border-border px-2.5 py-1 text-xs text-foreground hover:bg-surface-alt disabled:opacity-50"
          >
            <XCircle className="h-3.5 w-3.5" /> Reject
          </button>

          {/* A payroll group's targets are its listed rows - no single retarget */}
          {!it.group?.length && (
            <>
              <span className="mx-1 h-4 w-px bg-border" />

              <input
                value={it.targetSheet}
                onChange={(e) => onPatch(it.id, { targetSheet: e.target.value })}
                placeholder="Month"
                className="w-24 rounded-md border border-border bg-surface px-2 py-1 text-xs text-foreground"
              />
              <input
                type="number"
                value={it.targetRow}
                onChange={(e) => onPatch(it.id, { targetRow: e.target.value ? Number(e.target.value) : "" })}
                placeholder="row"
                className="w-16 rounded-md border border-border bg-surface px-2 py-1 text-xs text-foreground"
              />
            </>
          )}

          {it.source === "manual" && (
            <button
              onClick={() => setShowSearch((s) => !s)}
              className="ml-auto flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted hover:bg-surface-alt hover:text-foreground"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Search again
            </button>
          )}
        </div>
      )}

      {/* Search again (manual only, collapsed) */}
      {showSearch && !done && !it.error && it.source === "manual" && (
        <div className="mt-1.5 flex items-center gap-1.5">
          <input
            value={it.hint}
            onChange={(e) => onPatch(it.id, { hint: e.target.value })}
            placeholder="e.g. 'this is the Zoom subscription, not Adobe'"
            className="flex-1 rounded-md border border-border bg-surface px-2 py-1 text-xs text-foreground"
          />
          <button
            onClick={() => onSearchAgain(it)}
            disabled={busy}
            className="flex items-center gap-1 rounded-md border border-border px-2.5 py-1 text-xs text-foreground hover:bg-surface-alt disabled:opacity-50"
          >
            {it.status === "rematching" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            Re-run
          </button>
        </div>
      )}

      {/* Status / approved message */}
      {it.message && (
        <p className={`mt-1 text-xs ${done ? "text-emerald-600" : "text-muted"}`}>{it.message}</p>
      )}
      </div>

      {/* Full-height preview button on the right edge */}
      {it.previewUrl && (
        <button
          onClick={() => onPreview(it)}
          title="Preview the receipt"
          className={`flex shrink-0 flex-col items-center justify-center gap-1 border-l px-3 transition-colors ${
            isPreviewing
              ? "border-hblue-200 bg-hblue-50 text-hblue-600"
              : "border-border bg-surface-alt/40 text-muted hover:bg-hblue-50 hover:text-hblue-600"
          }`}
        >
          <PanelRightOpen className="h-4 w-4" />
          <span className="text-[10px] font-medium">Preview</span>
        </button>
      )}
    </div>
  );
}
