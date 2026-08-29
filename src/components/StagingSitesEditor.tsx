"use client";

/**
 * repeating-row editor for the STAGING_SITES setting (Admin → Integrations,
 * "Site & Staging" group). each row describes a sub-site within the staged
 * repo: label, contentDir, pagesDir, urlBase. on save it serialises the rows to
 * JSON and stores them through the ordinary settings save path; empty-label
 * rows are dropped, and an empty list clears the value (falling back to the
 * single-site default).
 *
 * mirrors the programs editor pattern in FinancialsView's ClassifyPanel.
 */

import { useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import {
  DEFAULT_STAGING_SITES,
  parseStagingSites,
  type StagingSite,
} from "@/lib/staging-sites";

interface Props {
  /** Current saved JSON value (empty string when unset). */
  value: string;
  /** Whether a save is in flight for this key. */
  saving: boolean;
  /** Persist the JSON string through the existing settings save path. */
  onSave: (json: string) => void;
}

export default function StagingSitesEditor({ value, saving, onSave }: Props) {
  // the saved list, parsed. when unset, show the default single row so an admin
  // has something to edit rather than an empty form.
  const saved = useMemo<StagingSite[]>(() => parseStagingSites(value), [value]);
  const [rows, setRows] = useState<StagingSite[]>(saved);

  const dirty = JSON.stringify(rows) !== JSON.stringify(saved);

  const update = (i: number, patch: Partial<StagingSite>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const save = () => {
    const clean = rows
      .map((r) => ({
        label: r.label.trim(),
        contentDir: r.contentDir.trim(),
        pagesDir: r.pagesDir.trim(),
        urlBase: r.urlBase.trim(),
      }))
      .filter((r) => r.label !== "");
    // an empty list clears the setting → the single-site default applies.
    onSave(clean.length === 0 ? "" : JSON.stringify(clean));
  };

  return (
    <div className="flex flex-col gap-2">
      {rows.length === 0 && (
        <p className="text-xs text-muted">
          No sites configured - the default single site (src/content/,
          src/pages/) applies. Add a row to override.
        </p>
      )}

      {rows.map((r, i) => (
        <div
          key={i}
          className="grid min-w-0 grid-cols-1 gap-2 rounded-lg border border-border bg-surface-alt p-2.5 md:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1.4fr)_minmax(0,1fr)_auto]"
        >
          <input
            value={r.label}
            placeholder="Label"
            onChange={(e) => update(i, { label: e.target.value })}
            className="min-w-0 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-sm text-foreground placeholder:text-muted focus:outline-none focus:ring-1 focus:ring-hblue-300"
          />
          <input
            value={r.contentDir}
            placeholder="src/content/"
            onChange={(e) => update(i, { contentDir: e.target.value })}
            className="min-w-0 rounded-lg border border-border bg-surface px-2.5 py-1.5 font-mono text-xs text-foreground placeholder:text-muted focus:outline-none focus:ring-1 focus:ring-hblue-300"
          />
          <input
            value={r.pagesDir}
            placeholder="src/pages/"
            onChange={(e) => update(i, { pagesDir: e.target.value })}
            className="min-w-0 rounded-lg border border-border bg-surface px-2.5 py-1.5 font-mono text-xs text-foreground placeholder:text-muted focus:outline-none focus:ring-1 focus:ring-hblue-300"
          />
          <input
            value={r.urlBase}
            placeholder='"" or /secondary'
            onChange={(e) => update(i, { urlBase: e.target.value })}
            className="min-w-0 rounded-lg border border-border bg-surface px-2.5 py-1.5 font-mono text-xs text-foreground placeholder:text-muted focus:outline-none focus:ring-1 focus:ring-hblue-300"
          />
          <button
            onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
            className="rounded-lg px-2 py-1.5 text-[11px] text-muted hover:text-danger"
            aria-label="Remove site"
          >
            Remove
          </button>
        </div>
      ))}

      <div className="flex flex-wrap items-center gap-2">
        <button
          onClick={() =>
            setRows((rs) => [
              ...rs,
              { label: "", contentDir: "src/content/", pagesDir: "src/pages/", urlBase: "" },
            ])
          }
          className="hud-btn hud-btn--secondary px-3 py-1.5 text-sm"
        >
          ＋ Add site
        </button>
        {rows.length > 0 && (
          <button
            onClick={() => setRows(DEFAULT_STAGING_SITES)}
            className="rounded-lg px-2 py-1.5 text-[11px] text-muted hover:text-foreground"
            title="Reset to the single-site default"
          >
            Reset to default
          </button>
        )}
        {dirty && (
          <button
            onClick={save}
            disabled={saving}
            className="hud-btn hud-btn--primary flex items-center gap-1.5 px-3 py-1.5 text-sm"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Save sites
          </button>
        )}
      </div>
    </div>
  );
}
