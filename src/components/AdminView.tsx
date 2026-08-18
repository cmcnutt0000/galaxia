"use client";

/**
 * Admin tab — manage who can sign in to Galaxia and which tabs they see.
 *
 * Backed by /api/admin/users (admin-only). Sign-in is allowlist-based: an
 * an allowed-domain account can only log in once it has a row
 * here. Per-view checkboxes control which tabs render for that user;
 * admins implicitly get everything.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { ShieldCheck, Trash2, UserPlus, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { MANAGEABLE_VIEWS, ALL_MANAGEABLE_VIEW_IDS, type ViewMode } from "@/types/views";
import { useMemberAvatars } from "@/hooks/useMemberAvatars";
import IntegrationsSettings from "./IntegrationsSettings";
import AccessSyncPanel from "./AccessSyncPanel";

interface HudUser {
  email: string;
  name: string;
  role: "admin" | "member";
  allowedViews: ViewMode[];
  editableViews: ViewMode[];
  createdAt: string;
  updatedAt: string;
}

const VIEW_GROUPS = MANAGEABLE_VIEWS.reduce<{ group: string; views: typeof MANAGEABLE_VIEWS }[]>(
  (acc, v) => {
    const g = acc.find((x) => x.group === v.group);
    if (g) g.views.push(v);
    else acc.push({ group: v.group, views: [v] });
    return acc;
  },
  []
);

export default function AdminView({ selfEmail }: { selfEmail: string }) {
  const avatarFor = useMemberAvatars();
  const [users, setUsers] = useState<HudUser[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  // Configured sign-in domain ("" = any Google account allowed).
  const [domain, setDomain] = useState("");

  useEffect(() => {
    fetch("/api/admin/settings")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { items?: { key: string; value?: string }[] } | null) => {
        const d = data?.items?.find((i) => i.key === "ALLOWED_DOMAIN")?.value ?? "";
        setDomain(d.trim().toLowerCase());
      })
      .catch(() => {});
  }, []);

  // Add-user form
  const [newName, setNewName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [adding, setAdding] = useState(false);

  const self = selfEmail.toLowerCase();

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/users");
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Failed to load users (${res.status})`);
      }
      setUsers(await res.json());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load users");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const patchUser = useCallback(
    async (
      email: string,
      patch: Partial<Pick<HudUser, "role" | "allowedViews" | "editableViews" | "name">>
    ) => {
      // Optimistic update; revert by reloading on failure.
      setUsers((prev) =>
        prev ? prev.map((u) => (u.email === email ? { ...u, ...patch } : u)) : prev
      );
      setSaving(email);
      try {
        const res = await fetch("/api/admin/users", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, ...patch }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || "Update failed");
        }
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Update failed");
        load();
      } finally {
        setSaving(null);
      }
    },
    [load]
  );

  const toggleView = useCallback(
    (u: HudUser, view: ViewMode) => {
      if (u.allowedViews.includes(view)) {
        // dropping access drops the matching edit right too.
        patchUser(u.email, {
          allowedViews: u.allowedViews.filter((v) => v !== view),
          editableViews: u.editableViews.filter((v) => v !== view),
        });
      } else {
        // a newly granted tab is editable by default; toggle it to view-only below.
        patchUser(u.email, {
          allowedViews: [...u.allowedViews, view],
          editableViews: [...u.editableViews, view],
        });
      }
    },
    [patchUser]
  );

  const toggleEdit = useCallback(
    (u: HudUser, view: ViewMode) => {
      if (!u.allowedViews.includes(view)) return;
      const has = u.editableViews.includes(view);
      patchUser(u.email, {
        editableViews: has
          ? u.editableViews.filter((v) => v !== view)
          : [...u.editableViews, view],
      });
    },
    [patchUser]
  );

  const addUser = useCallback(async () => {
    let email = newEmail.trim().toLowerCase();
    if (!email) return;
    // With a configured domain, allow a bare username and validate the domain.
    // With no domain (any account allowed), require a full email address.
    if (domain) {
      if (!email.includes("@")) email = `${email}@${domain}`;
      if (!email.endsWith(`@${domain}`)) {
        toast.error(`Email must be @${domain}`);
        return;
      }
    } else if (!email.includes("@")) {
      toast.error("Enter a full email address");
      return;
    }
    setAdding(true);
    try {
      const res = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, name: newName.trim(), allowedViews: [] }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to add user");
      setNewName("");
      setNewEmail("");
      toast.success(`${email} can now sign in — grant them some tabs below`);
      load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to add user");
    } finally {
      setAdding(false);
    }
  }, [newEmail, newName, load]);

  const removeUser = useCallback(
    async (email: string) => {
      if (!confirm(`Remove ${email}? They won't be able to sign in to Galaxia anymore.`)) return;
      try {
        const res = await fetch(`/api/admin/users?email=${encodeURIComponent(email)}`, {
          method: "DELETE",
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "Failed to remove user");
        toast.success(`${email} removed`);
        setUsers((prev) => (prev ? prev.filter((u) => u.email !== email) : prev));
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Failed to remove user");
      }
    },
    []
  );

  const sorted = useMemo(() => users ?? [], [users]);

  if (error) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <p className="text-sm text-muted">{error}</p>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-4xl space-y-6 p-4 sm:p-6">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold text-foreground">
            <ShieldCheck className="h-5 w-5 text-hblue-500" />
            Users &amp; access
          </h2>
          <p className="mt-1 text-sm text-muted">
            Only people listed here can sign in
            {domain ? <> with a @{domain} Google account</> : " with a Google account"}.
            Checkboxes control which tabs each person sees; admins see everything
            including this tab.
          </p>
        </div>

        {/* Add user */}
        <div className="rounded-xl border border-border bg-surface p-4">
          <div className="mb-3 text-sm font-semibold text-foreground">Add a user</div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Name"
              className="w-full rounded-lg border border-border bg-surface-alt px-3 py-2 text-sm text-foreground placeholder:text-muted focus:outline-none focus:ring-1 focus:ring-hblue-300 sm:w-48"
            />
            <div className="flex w-full items-center rounded-lg border border-border bg-surface-alt focus-within:ring-1 focus-within:ring-hblue-300">
              <input
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addUser()}
                placeholder={domain ? "username" : "email address"}
                className="min-w-0 flex-1 bg-transparent px-3 py-2 text-sm text-foreground placeholder:text-muted focus:outline-none"
              />
              {domain && !newEmail.includes("@") && (
                <span className="shrink-0 pr-3 text-sm text-muted">@{domain}</span>
              )}
            </div>
            <button
              onClick={addUser}
              disabled={adding || !newEmail.trim()}
              className="hud-btn hud-btn--primary flex shrink-0 items-center justify-center gap-1.5 px-4 py-2 text-sm"
            >
              {adding ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
              Add
            </button>
          </div>
          <p className="mt-2 text-xs text-muted">
            New users start with no tabs at all — enable some for them below after
            adding, or they&apos;ll see an empty &quot;ask an admin&quot; screen.
          </p>
        </div>

        {/* Sync from Google Sheet */}
        <AccessSyncPanel onApplied={load} />

        {/* User list */}
        {users === null ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="h-5 w-5 animate-spin text-muted" />
          </div>
        ) : sorted.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted">No users yet.</p>
        ) : (
          <div className="space-y-4">
            {sorted.map((u) => {
              const isSelf = u.email.toLowerCase() === self;
              const isAdminRow = u.role === "admin";
              return (
                <div key={u.email} className="rounded-xl border border-border bg-surface p-4">
                  <div className="flex flex-wrap items-center gap-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={avatarFor(u.email, 64)}
                      alt=""
                      className="h-8 w-8 rounded-full"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-foreground">
                          {u.name || u.email.split("@")[0]}
                        </span>
                        {isSelf && (
                          <span className="rounded-full bg-hblue-50 px-2 py-0.5 text-[10px] font-semibold text-hblue-600">
                            you
                          </span>
                        )}
                      </div>
                      <div className="truncate text-xs text-muted">{u.email}</div>
                    </div>
                    <div className="ml-auto flex items-center gap-2">
                      {saving === u.email && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-muted" />
                      )}
                      <select
                        value={u.role}
                        disabled={isSelf}
                        onChange={(e) =>
                          patchUser(u.email, { role: e.target.value as "admin" | "member" })
                        }
                        className="rounded-lg border border-border bg-surface-alt px-2 py-1.5 text-xs font-medium text-foreground focus:outline-none disabled:opacity-60"
                        title={isSelf ? "You can't change your own role" : "Role"}
                      >
                        <option value="member">Member</option>
                        <option value="admin">Admin</option>
                      </select>
                      {!isSelf && (
                        <button
                          onClick={() => removeUser(u.email)}
                          className="rounded-lg p-1.5 text-muted transition-colors hover:bg-danger-light hover:text-danger"
                          title="Remove user (revokes sign-in)"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {isAdminRow ? (
                    <p className="mt-3 text-xs text-muted">
                      Admins have access to every tab.
                    </p>
                  ) : (
                    <div className="mt-3 space-y-2.5">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-semibold text-muted/60">
                          Tabs
                        </span>
                        <button
                          onClick={() =>
                            patchUser(u.email, {
                              allowedViews: [...ALL_MANAGEABLE_VIEW_IDS],
                              editableViews: [...ALL_MANAGEABLE_VIEW_IDS],
                            })
                          }
                          className="rounded px-1.5 py-0.5 text-hblue-600 hover:bg-hblue-50"
                        >
                          All
                        </button>
                        <button
                          onClick={() => patchUser(u.email, { allowedViews: [], editableViews: [] })}
                          className="rounded px-1.5 py-0.5 text-muted hover:bg-surface-alt"
                        >
                          None
                        </button>
                      </div>
                      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                        {VIEW_GROUPS.map(({ group, views }) => (
                          <div key={group} className="rounded-lg border border-border-light bg-surface-alt/50 p-2.5">
                            <div className="pb-1.5 text-[10px] font-semibold text-muted/60">
                              {group}
                            </div>
                            <div className="space-y-1">
                              {views.map((v) => {
                                const allowed = u.allowedViews.includes(v.id);
                                const editable = u.editableViews.includes(v.id);
                                return (
                                  <div
                                    key={v.id}
                                    className="flex items-center justify-between gap-2 rounded px-1 py-0.5 text-sm text-foreground/90 hover:bg-surface-alt"
                                  >
                                    <label className="flex flex-1 cursor-pointer items-center gap-2">
                                      <input
                                        type="checkbox"
                                        checked={allowed}
                                        onChange={() => toggleView(u, v.id)}
                                        className="h-3.5 w-3.5 accent-hblue-500"
                                      />
                                      {v.label}
                                    </label>
                                    {allowed && (
                                      <button
                                        type="button"
                                        onClick={() => toggleEdit(u, v.id)}
                                        title={
                                          editable
                                            ? "Can edit — click to make view-only"
                                            : "View only — click to allow editing"
                                        }
                                        className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                          editable
                                            ? "bg-hblue-500/15 text-hblue-600"
                                            : "bg-surface-alt text-muted"
                                        }`}
                                      >
                                        {editable ? "can edit" : "view only"}
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Integrations — API keys and service config */}
        <IntegrationsSettings />
      </div>
    </div>
  );
}
