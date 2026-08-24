"use client";

/**
 * Admin → Integrations. Set the API keys and ids the app's integrations use,
 * stored in the database (app_settings) so they take effect without a redeploy.
 *
 * Backed by /api/admin/settings (admin-only). Secret values are never sent to
 * the browser — a secret field only shows whether one is saved; typing a new
 * value overwrites it, and Clear removes the saved override (falling back to
 * the environment variable or default).
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Plug, Check, X, Upload } from "lucide-react";
import { toast } from "sonner";
import { SETTING_DEFS, SETTING_GROUPS, type SettingGroup } from "@/lib/settings-schema";
import StagingSitesEditor from "./StagingSitesEditor";

interface SettingStatus {
  key: string;
  isSet: boolean;
  source: "database" | "environment" | "unset";
  value?: string;
}

export default function IntegrationsSettings() {
  const [status, setStatus] = useState<Record<string, SettingStatus>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<Record<string, { ok: boolean; message: string }>>({});
  // One hidden file input per image-type setting (currently just the logo).
  const fileInputs = useRef<Record<string, HTMLInputElement | null>>({});

  /** Read an uploaded image into the draft as a data: URI (saved on Save). */
  const handleImageFile = useCallback((key: string, file: File) => {
    // The value is stored in a settings row and injected into every page's HTML
    // before hydration, so keep it small. ~400KB of image ≈ ~550KB base64.
    if (file.size > 400 * 1024) {
      toast.error("Image is too large — keep it under 400KB (SVG or a small PNG works best)");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setDrafts((d) => ({ ...d, [key]: String(reader.result || "") }));
      toast.success("Image loaded — click Save to apply");
    };
    reader.onerror = () => toast.error("Couldn't read that file");
    reader.readAsDataURL(file);
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/settings");
      if (!res.ok) throw new Error(`Failed to load settings (${res.status})`);
      const data = (await res.json()) as { items: SettingStatus[] };
      const map: Record<string, SettingStatus> = {};
      const initialDrafts: Record<string, string> = {};
      for (const it of data.items) {
        map[it.key] = it;
        initialDrafts[it.key] = it.value ?? "";
      }
      setStatus(map);
      setDrafts(initialDrafts);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to load settings");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const save = useCallback(
    async (key: string, value: string) => {
      setSaving(key);
      try {
        const res = await fetch("/api/admin/settings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ key, value }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "Save failed");
        toast.success(value.trim() ? "Saved" : "Cleared");
        await load();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Save failed");
      } finally {
        setSaving(null);
      }
    },
    [load]
  );

  const runTest = useCallback(async (test: string) => {
    setTesting(test);
    setTestResult((r) => {
      const next = { ...r };
      delete next[test];
      return next;
    });
    try {
      const res = await fetch("/api/admin/settings/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ test }),
      });
      const data = (await res.json()) as { ok?: boolean; message?: string; error?: string };
      const result = { ok: !!data.ok, message: data.message || data.error || "No response" };
      setTestResult((r) => ({ ...r, [test]: result }));
    } catch (e) {
      setTestResult((r) => ({
        ...r,
        [test]: { ok: false, message: e instanceof Error ? e.message : "Test failed" },
      }));
    } finally {
      setTesting(null);
    }
  }, []);

  return (
    <div>
      <div className="mb-3">
        <h2 className="flex items-center gap-2 text-lg font-bold text-foreground">
          <Plug className="h-5 w-5 text-hblue-500" />
          Appearance &amp; integrations
        </h2>
        <p className="mt-1 text-sm text-muted">
          Name your instance and connect the services each tab uses. A saved value
          overrides the matching environment variable and takes effect immediately.
          Secrets are stored in the database and never shown again once saved.
        </p>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="h-5 w-5 animate-spin text-muted" />
        </div>
      ) : (
        <div className="space-y-5">
          {SETTING_GROUPS.map((group) => {
            const defs = SETTING_DEFS.filter((d) => d.group === (group as SettingGroup));
            if (defs.length === 0) return null;
            return (
              <div key={group} className="rounded-xl border border-border bg-surface p-4">
                <div className="mb-3 text-sm font-semibold text-foreground">{group}</div>
                <div className="space-y-4">
                  {defs.map((def) => {
                    const st = status[def.key];
                    const isSet = st?.isSet ?? false;
                    const draft = drafts[def.key] ?? "";
                    const busy = saving === def.key;

                    // The staging site map gets a repeating-row editor instead
                    // of the default text field.
                    if (def.key === "STAGING_SITES") {
                      return (
                        <div key={def.key} className="flex flex-col gap-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <label className="text-sm font-medium text-foreground">
                              {def.label}
                            </label>
                            {isSet && st?.source === "database" && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-green-50 px-2 py-0.5 text-[10px] font-semibold text-green-700">
                                <Check className="h-3 w-3" />
                                Saved
                              </span>
                            )}
                          </div>
                          {def.help && <p className="text-xs text-muted">{def.help}</p>}
                          <StagingSitesEditor
                            key={st?.value ?? ""}
                            value={st?.value ?? ""}
                            saving={busy}
                            onSave={(json) => save(def.key, json)}
                          />
                        </div>
                      );
                    }

                    return (
                      <div key={def.key} className="flex flex-col gap-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="text-sm font-medium text-foreground">
                            {def.label}
                          </label>
                          {isSet ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-green-50 px-2 py-0.5 text-[10px] font-semibold text-green-700">
                              <Check className="h-3 w-3" />
                              {st?.source === "database" ? "Saved" : "From environment"}
                            </span>
                          ) : (
                            <span className="rounded-full bg-surface-alt px-2 py-0.5 text-[10px] font-semibold text-muted">
                              Not set
                            </span>
                          )}
                        </div>
                        {def.help && <p className="text-xs text-muted">{def.help}</p>}
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
                          {def.inputType === "color" ? (
                            <div className="flex items-center gap-2">
                              <input
                                type="color"
                                value={/^#[0-9a-fA-F]{6}$/.test(draft) ? draft : "#0b5e73"}
                                onChange={(e) => setDrafts((d) => ({ ...d, [def.key]: e.target.value }))}
                                className="h-9 w-12 cursor-pointer rounded border border-border bg-surface-alt p-0.5"
                                title="Pick a color"
                              />
                              <input
                                type="text"
                                value={draft}
                                onChange={(e) => setDrafts((d) => ({ ...d, [def.key]: e.target.value }))}
                                placeholder="#0b5e73 (default)"
                                className="w-32 rounded-lg border border-border bg-surface-alt px-3 py-2 text-sm text-foreground placeholder:text-muted focus:outline-none focus:ring-1 focus:ring-hblue-300"
                              />
                            </div>
                          ) : def.inputType === "image" ? (
                            <div className="flex min-w-0 flex-1 items-center gap-2">
                              {draft && (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={draft}
                                  alt="Logo preview"
                                  className="h-9 w-9 shrink-0 rounded border border-border bg-surface-alt object-contain p-1"
                                />
                              )}
                              <input
                                type="text"
                                value={draft}
                                onChange={(e) => setDrafts((d) => ({ ...d, [def.key]: e.target.value }))}
                                placeholder={def.placeholder}
                                autoComplete="off"
                                className="min-w-0 flex-1 rounded-lg border border-border bg-surface-alt px-3 py-2 text-sm text-foreground placeholder:text-muted focus:outline-none focus:ring-1 focus:ring-hblue-300"
                              />
                              <input
                                ref={(el) => { fileInputs.current[def.key] = el; }}
                                type="file"
                                accept="image/*"
                                className="hidden"
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  if (f) handleImageFile(def.key, f);
                                  e.target.value = "";
                                }}
                              />
                              <button
                                onClick={() => fileInputs.current[def.key]?.click()}
                                className="hud-btn hud-btn--secondary flex shrink-0 items-center gap-1.5 px-3 py-2 text-sm"
                                title="Upload an image file (stored inline, max 400KB)"
                              >
                                <Upload className="h-4 w-4" />
                                Upload
                              </button>
                            </div>
                          ) : def.options ? (
                            <select
                              value={draft}
                              onChange={(e) => setDrafts((d) => ({ ...d, [def.key]: e.target.value }))}
                              className="min-w-0 flex-1 rounded-lg border border-border bg-surface-alt px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-hblue-300"
                            >
                              {def.options.map((o) => (
                                <option key={o.value} value={o.value}>{o.label}</option>
                              ))}
                            </select>
                          ) : def.multiline ? (
                            <textarea
                              value={draft}
                              onChange={(e) => setDrafts((d) => ({ ...d, [def.key]: e.target.value }))}
                              placeholder={
                                def.secret && isSet ? "•••••••• (saved — type to replace)" : def.placeholder
                              }
                              rows={3}
                              className="min-w-0 flex-1 rounded-lg border border-border bg-surface-alt px-3 py-2 font-mono text-xs text-foreground placeholder:text-muted focus:outline-none focus:ring-1 focus:ring-hblue-300"
                            />
                          ) : (
                            <input
                              type={def.secret ? "password" : "text"}
                              value={draft}
                              onChange={(e) => setDrafts((d) => ({ ...d, [def.key]: e.target.value }))}
                              placeholder={
                                def.secret && isSet ? "•••••••• (saved — type to replace)" : def.placeholder
                              }
                              autoComplete="off"
                              className="min-w-0 flex-1 rounded-lg border border-border bg-surface-alt px-3 py-2 text-sm text-foreground placeholder:text-muted focus:outline-none focus:ring-1 focus:ring-hblue-300"
                            />
                          )}
                          <div className="flex shrink-0 items-center gap-2">
                            <button
                              onClick={() => save(def.key, draft)}
                              disabled={busy}
                              className="hud-btn hud-btn--primary flex items-center gap-1.5 px-3 py-2 text-sm"
                            >
                              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                              Save
                            </button>
                            {st?.source === "database" && (
                              <button
                                onClick={() => {
                                  setDrafts((d) => ({ ...d, [def.key]: "" }));
                                  save(def.key, "");
                                }}
                                disabled={busy}
                                className="hud-btn hud-btn--secondary px-3 py-2 text-sm"
                                title="Remove the saved value (fall back to environment/default)"
                              >
                                Clear
                              </button>
                            )}
                            {def.test && (
                              <button
                                onClick={() => runTest(def.test!)}
                                disabled={testing === def.test}
                                className="hud-btn hud-btn--secondary flex items-center gap-1.5 px-3 py-2 text-sm"
                                title="Run a live connection check with the saved value"
                              >
                                {testing === def.test ? (
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                ) : null}
                                Test
                              </button>
                            )}
                          </div>
                        </div>
                        {def.test && testResult[def.test] && (
                          <div
                            className={`flex items-center gap-1.5 text-xs ${
                              testResult[def.test].ok ? "text-green-700" : "text-danger"
                            }`}
                          >
                            {testResult[def.test].ok ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <X className="h-3.5 w-3.5" />
                            )}
                            {testResult[def.test].message}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
