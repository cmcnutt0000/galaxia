"use client";

/**
 * Admin → Users: sync the allowlist from the access Google Sheet.
 *
 * Two parts: a one-time SETUP (create a sheet, share it with the service
 * account, generate the template tabs), then the recurring PREVIEW → APPLY.
 * Nothing is written to Galaxia until an admin clicks Apply. Admins are never
 * changed by the sheet; new people land view-only. A daily cron applies the
 * same diff automatically, unless it would revoke an implausible share.
 */

import { useCallback, useEffect, useState } from "react";
import {
  RefreshCw,
  Loader2,
  UserPlus,
  UserMinus,
  Pencil,
  ShieldCheck,
  TriangleAlert,
  FileText,
  Copy,
} from "lucide-react";
import { toast } from "sonner";
import { MANAGEABLE_VIEWS, type ViewMode } from "@/types/views";

const VIEW_LABEL = new Map<string, string>(MANAGEABLE_VIEWS.map((v) => [v.id, v.label]));
const labelFor = (v: ViewMode) => VIEW_LABEL.get(v) ?? v;
const viewList = (views: ViewMode[]) =>
  views.length ? views.map(labelFor).join(", ") : "no tabs";

interface AccessDiff {
  creates: { email: string; views: ViewMode[] }[];
  updates: { email: string; from: ViewMode[]; to: ViewMode[] }[];
  deletes: { email: string; views: ViewMode[] }[];
  skippedAdmins: string[];
  recognizedTabs: { title: string; view: ViewMode; emailCount: number }[];
  unknownTabs: string[];
  rejectedByDomain: string[];
  memberCount: number;
}

export default function AccessSyncPanel({ onApplied }: { onApplied: () => void }) {
  const [serviceEmail, setServiceEmail] = useState("");
  const [sheetId, setSheetId] = useState("");
  const [sheetConfigured, setSheetConfigured] = useState(false);
  const [savingSheetId, setSavingSheetId] = useState(false);

  const [diff, setDiff] = useState<AccessDiff | null>(null);
  const [changeCount, setChangeCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/admin/settings")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { items?: { key: string; value?: string }[] } | null) => {
        const items = data?.items ?? [];
        setServiceEmail(items.find((i) => i.key === "GOOGLE_SERVICE_ACCOUNT_EMAIL")?.value ?? "");
        const id = items.find((i) => i.key === "GOOGLE_SHEETS_ACCESS_ID")?.value ?? "";
        setSheetId(id);
        setSheetConfigured(Boolean(id));
      })
      .catch(() => {});
  }, []);

  const saveSheetId = useCallback(async () => {
    setSavingSheetId(true);
    try {
      const res = await fetch("/api/admin/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: "GOOGLE_SHEETS_ACCESS_ID", value: sheetId.trim() }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Save failed (${res.status})`);
      }
      setSheetConfigured(Boolean(sheetId.trim()));
      toast.success("Access sheet saved");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSavingSheetId(false);
    }
  }, [sheetId]);

  const generateTemplate = useCallback(async () => {
    setGenerating(true);
    try {
      const res = await fetch("/api/admin/access-sync/template", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Template failed (${res.status})`);
      if (data.alreadyComplete) {
        toast.success("Sheet already has every tab — nothing to add");
      } else {
        toast.success(`Added tabs: ${(data.createdTabs as string[]).join(", ")}`);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Template failed");
    } finally {
      setGenerating(false);
    }
  }, []);

  const preview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/access-sync");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Preview failed (${res.status})`);
      setDiff(data.diff as AccessDiff);
      setChangeCount(data.changeCount as number);
    } catch (e) {
      setDiff(null);
      setError(e instanceof Error ? e.message : "Preview failed");
    } finally {
      setLoading(false);
    }
  }, []);

  const apply = useCallback(async () => {
    setApplying(true);
    try {
      const res = await fetch("/api/admin/access-sync", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Apply failed (${res.status})`);
      const r = data.result as {
        created: number;
        updated: number;
        deleted: number;
        errors: { email: string; error: string }[];
      };
      toast.success(`Synced: ${r.created} added, ${r.updated} updated, ${r.deleted} removed`);
      if (r.errors.length) {
        toast.error(`${r.errors.length} row(s) failed: ${r.errors[0].email} — ${r.errors[0].error}`);
      }
      setDiff(null);
      setChangeCount(0);
      onApplied();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Apply failed");
    } finally {
      setApplying(false);
    }
  }, [onApplied]);

  return (
    <div className="rounded-xl border border-border bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm font-semibold text-foreground">Sync from Google Sheet</div>
        <button
          onClick={preview}
          disabled={loading || applying}
          className="hud-btn flex shrink-0 items-center gap-1.5 px-3 py-1.5 text-sm"
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          Preview changes
        </button>
      </div>
      <p className="mt-2 text-xs text-muted">
        Keep the user list in a Google Sheet. Each sheet tab is named after a
        Galaxia tab and lists who can open it; syncing updates Galaxia to match.
        Admins aren&apos;t affected, and new people start view-only. Changes
        apply when you review them here — or on a schedule, if your host runs
        the included cron (set up automatically on Vercel).
      </p>

      {/* One-time setup */}
      <details className="mt-3 rounded-lg border border-border bg-surface-alt p-3">
        <summary className="cursor-pointer text-sm font-medium text-foreground">
          First time? Set up the sheet
        </summary>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-xs text-muted">
          <li>Create a blank Google Sheet in your own Drive.</li>
          <li>
            Share it as <span className="font-medium text-foreground">Editor</span> with the service account
            {serviceEmail ? (
              <>
                {" "}
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(serviceEmail);
                    toast.success("Service account email copied");
                  }}
                  className="inline-flex items-center gap-1 rounded bg-surface px-1.5 py-0.5 font-mono text-[11px] text-foreground"
                >
                  {serviceEmail}
                  <Copy className="h-3 w-3" />
                </button>
              </>
            ) : (
              " (set the service account in Integrations first)"
            )}
            .
          </li>
          <li>
            Paste the sheet&apos;s id (the long string in its URL) here and save
            {sheetConfigured && <span className="text-emerald-500"> — done ✓</span>}:
            <div className="mt-1.5 flex items-center gap-2">
              <input
                value={sheetId}
                onChange={(e) => setSheetId(e.target.value)}
                placeholder="docs.google.com/spreadsheets/d/⟨this part⟩/edit"
                className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 py-1.5 font-mono text-[11px] text-foreground placeholder:text-muted focus:outline-none focus:ring-1 focus:ring-hblue-300"
              />
              <button
                onClick={saveSheetId}
                disabled={savingSheetId}
                className="hud-btn flex shrink-0 items-center gap-1.5 px-3 py-1.5 text-xs"
              >
                {savingSheetId ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                Save
              </button>
            </div>
          </li>
          <li>Click <span className="font-medium text-foreground">Generate template</span> below to create the tabs, seeded with current access.</li>
        </ol>
        <button
          onClick={generateTemplate}
          disabled={generating}
          className="hud-btn mt-3 flex items-center gap-1.5 px-3 py-1.5 text-sm"
        >
          {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}
          Generate template
        </button>
      </details>

      {error && (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-border bg-surface-alt p-3 text-xs text-foreground">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
          <span>{error}</span>
        </div>
      )}

      {diff && (
        <div className="mt-3 space-y-3">
          {changeCount === 0 ? (
            <p className="rounded-lg border border-border bg-surface-alt p-3 text-sm text-muted">
              Everything is already in sync — no changes.
            </p>
          ) : (
            <div className="space-y-2">
              {diff.creates.map((c) => (
                <Row key={`c-${c.email}`} icon={<UserPlus className="h-4 w-4 text-emerald-500" />} email={c.email}>
                  add — {viewList(c.views)}
                </Row>
              ))}
              {diff.updates.map((u) => (
                <Row key={`u-${u.email}`} icon={<Pencil className="h-4 w-4 text-hblue-500" />} email={u.email}>
                  {viewList(u.from)} → {viewList(u.to)}
                </Row>
              ))}
              {diff.deletes.map((d) => (
                <Row key={`d-${d.email}`} icon={<UserMinus className="h-4 w-4 text-red-500" />} email={d.email}>
                  remove — revokes {viewList(d.views)}
                </Row>
              ))}
            </div>
          )}

          {diff.skippedAdmins.length > 0 && (
            <Note icon={<ShieldCheck className="h-3.5 w-3.5" />}>
              Left untouched (admins): {diff.skippedAdmins.join(", ")}
            </Note>
          )}
          {diff.unknownTabs.length > 0 && (
            <Note icon={<TriangleAlert className="h-3.5 w-3.5" />}>
              Tabs that match no Galaxia tab (ignored): {diff.unknownTabs.join(", ")}
            </Note>
          )}
          {diff.rejectedByDomain.length > 0 && (
            <Note icon={<TriangleAlert className="h-3.5 w-3.5" />}>
              Skipped (wrong sign-in domain): {diff.rejectedByDomain.join(", ")}
            </Note>
          )}

          {changeCount > 0 && (
            <button
              onClick={apply}
              disabled={applying}
              className="hud-btn hud-btn--primary flex items-center gap-1.5 px-4 py-2 text-sm"
            >
              {applying ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              Apply {changeCount} change{changeCount === 1 ? "" : "s"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Row({ icon, email, children }: { icon: React.ReactNode; email: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-border bg-surface-alt px-3 py-2 text-sm">
      {icon}
      <span className="font-medium text-foreground">{email}</span>
      <span className="text-muted">{children}</span>
    </div>
  );
}

function Note({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2 text-xs text-muted">
      <span className="mt-0.5 shrink-0">{icon}</span>
      <span>{children}</span>
    </div>
  );
}
