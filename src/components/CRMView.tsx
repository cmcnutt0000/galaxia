"use client";

import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import {
  Plus,
  Search,
  Save,
  Users,
  X,
  ChevronDown,
  RefreshCw,
  Loader2,
  Check,
  Mail,
  Wand2,
  UserPlus,
  Download,
} from "lucide-react";
import type { CRMContact, ContactType, PMProject, PMMember } from "@/types/pm";
import * as store from "@/lib/pm-client";
import { memberAvatar } from "@/lib/avatar";
import { useUnsavedWarning, confirmDiscardUnsaved, fieldsDiffer } from "@/lib/unsaved";
import { useRealtimeData } from "@/lib/use-realtime";
import {
  TableProvider,
  TableHeader,
  TableHeaderGroup,
  TableHead,
  TableColumnHeader,
  TableBody,
  type ColumnDef,
} from "@/components/kibo-ui/table";
import {
  TableRow as TableRowRaw,
  TableCell as TableCellRaw,
} from "@/components/ui/table";
import { flexRender } from "@tanstack/react-table";
import { Badge } from "@/components/ui/badge";
import { ConfirmDelete } from "@/components/ui/confirm-delete";
import { DateInput } from "@/components/ui/date-input";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const CONTACT_TYPES: { value: ContactType; label: string; variant: "info" | "success" | "secondary" | "warning" | "danger" | "muted" | "default" }[] = [
  { value: "partner", label: "Partner", variant: "info" },
  { value: "school", label: "School", variant: "success" },
  { value: "speaker", label: "Speaker", variant: "secondary" },
  { value: "donor", label: "Donor", variant: "warning" },
  { value: "press", label: "Press", variant: "danger" },
  { value: "vendor", label: "Vendor", variant: "muted" },
  { value: "other", label: "Board", variant: "muted" },
];

const TYPE_MAP = Object.fromEntries(CONTACT_TYPES.map((t) => [t.value, t]));

// ---------------------------------------------------------------------------
// Google Contacts CSV export
// ---------------------------------------------------------------------------

// Split a display name into first / last for the Google import columns. First
// token is the first name, everything after is the last name (so "Mary Anne
// Smith" → first "Mary", last "Anne Smith").
function splitName(full: string): { first: string; last: string } {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { first: "", last: "" };
  if (parts.length === 1) return { first: parts[0], last: "" };
  return { first: parts[0], last: parts.slice(1).join(" ") };
}

function csvEscape(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

// Build a CSV in Google Contacts' import format from the CRM contacts and
// trigger a download. Email + aliases become E-mail 1..N; type/cohort become
// Google labels so imported contacts land in matching groups.
function exportGoogleContactsCsv(contacts: CRMContact[]): void {
  const maxEmails = Math.max(
    1,
    ...contacts.map((c) => (c.email ? 1 : 0) + c.aliases.filter(Boolean).length)
  );

  const emailCols: string[] = [];
  for (let i = 1; i <= maxEmails; i++) {
    emailCols.push(`E-mail ${i} - Label`, `E-mail ${i} - Value`);
  }

  const header = [
    "Name Prefix", "First Name", "Middle Name", "Last Name", "Name Suffix",
    "Phonetic First Name", "Phonetic Middle Name", "Phonetic Last Name", "Nickname", "File As",
    ...emailCols,
    "Phone 1 - Label", "Phone 1 - Value",
    "Address 1 - Label", "Address 1 - Country", "Address 1 - Street", "Address 1 - Extended Address",
    "Address 1 - City", "Address 1 - Region", "Address 1 - Postal Code", "Address 1 - PO Box",
    "Organization Name", "Organization Title", "Organization Department",
    "Birthday", "Event 1 - Label", "Event 1 - Value", "Relation 1 - Label", "Relation 1 - Value",
    "Website 1 - Label", "Website 1 - Value", "Custom Field 1 - Label", "Custom Field 1 - Value",
    "Notes", "Labels",
  ];

  const rows = contacts.map((c) => {
    const row: Record<string, string> = {};
    const { first, last } = splitName(c.name);
    row["First Name"] = first;
    row["Last Name"] = last;
    row["File As"] = c.name;

    const emails = [c.email, ...c.aliases].filter(Boolean);
    emails.forEach((email, idx) => {
      row[`E-mail ${idx + 1} - Label`] = idx === 0 ? "Work" : "Other";
      row[`E-mail ${idx + 1} - Value`] = email;
    });

    if (c.phone) {
      row["Phone 1 - Label"] = "Work";
      row["Phone 1 - Value"] = c.phone;
    }
    if (c.state) row["Address 1 - Region"] = c.state;

    row["Organization Name"] = c.organization;
    row["Organization Title"] = c.role;

    const noteParts: string[] = [];
    if (c.notes) noteParts.push(c.notes);
    if (c.lastContactDate) noteParts.push(`Last contacted ${c.lastContactDate}`);
    row["Notes"] = noteParts.join("\n");

    // Google uses " ::: " to separate multiple labels in one cell.
    const labels = ["Contacts", TYPE_MAP[c.type]?.label || "Other"];
    if (c.cohort) labels.push(c.cohort);
    row["Labels"] = labels.join(" ::: ");

    return header.map((col) => csvEscape(row[col] ?? "")).join(",");
  });

  const csv = "﻿" + [header.map(csvEscape).join(","), ...rows].join("\r\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "contacts-google-import.csv";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// The fields a contact row actually edits - dirty is measured over these only,
// so realtime-bumped server fields (updatedAt, version) don't look like edits.
const EDITABLE_CONTACT_KEYS: (keyof CRMContact)[] = [
  "name", "organization", "role", "email", "phone", "type", "aliases",
  "projectIds", "state", "cohort", "lastContactBy", "lastContactDate", "notes",
];

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export default function CRMView() {
  const { data: contacts, loading: contactsLoading, mutate } = useRealtimeData<CRMContact>("contacts", store.listContacts);
  const [projects, setProjects] = useState<PMProject[]>([]);
  const [members, setMembers] = useState<PMMember[]>([]);
  const [ready, setReady] = useState(false);
  const [search, setSearch] = useState("");
  const [filterType, setFilterType] = useState<ContactType | "all">("all");
  const [filterProject, setFilterProject] = useState<string | "all">("all");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [showSync, setShowSync] = useState(false);

  // Editing form state, lifted up so cell renderers can access it
  const [editForm, setEditForm] = useState<CRMContact | null>(null);

  // Refs mirror the editing state so the `columns` memo below never has to
  // depend on it. If `columns` were rebuilt on every keystroke, react-table
  // would hand `flexRender` a brand-new cell function each time and React would
  // remount the cell - blurring the input after a single character.
  const editingIdRef = useRef<string | null>(null);
  editingIdRef.current = editingId;
  const editFormRef = useRef<CRMContact | null>(null);
  editFormRef.current = editForm;

  // Warn before an in-progress row edit is lost (cancel, row switch, tab
  // switch, browser unload) - only when the form actually differs. Mirrored
  // into a ref so cancelEdit stays referentially stable (see comment above).
  const editedContact = editingId ? contacts.find((c) => c.id === editingId) : null;
  const editDirty = Boolean(
    editForm && editedContact && fieldsDiffer(editForm, editedContact, EDITABLE_CONTACT_KEYS)
  );
  useUnsavedWarning("crm-edit", editDirty);
  const editDirtyRef = useRef(false);
  editDirtyRef.current = editDirty;

  const loadRefData = useCallback(async () => {
    await store.seedDemoData();
    const [p, m] = await Promise.all([
      store.listProjects(),
      store.listMembers(),
    ]);
    setProjects(p);
    setMembers(m);
    setReady(true);
  }, []);

  useEffect(() => { loadRefData(); }, [loadRefData]);

  // Create a project inline (shared across Galaxia - Gantt, Wiki, CRM). Derives
  // a unique identifier from the name and picks the next palette color.
  const handleCreateProject = useCallback(async (name: string): Promise<PMProject | null> => {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const base = trimmed.replace(/[^a-zA-Z0-9]/g, "").slice(0, 4).toUpperCase() || "PROJ";
    const taken = new Set(projects.map((p) => p.identifier));
    let identifier = base;
    let n = 2;
    while (taken.has(identifier)) identifier = `${base}${n++}`;
    const PALETTE = ["#0ea5e9", "#22c55e", "#a855f7", "#f59e0b", "#ef4444", "#14b8a6", "#ec4899", "#6366f1"];
    const color = PALETTE[projects.length % PALETTE.length];
    const project = await store.createProject({ name: trimmed, identifier, color });
    setProjects((prev) => [...prev, project].sort((a, b) => a.name.localeCompare(b.name)));
    return project;
  }, [projects]);

  // Start editing a row
  const startEdit = useCallback((contact: CRMContact) => {
    setEditingId(contact.id);
    setEditForm({ ...contact });
  }, []);

  // Save the edited row
  const saveEdit = useCallback(async () => {
    const ef = editFormRef.current;
    if (!ef) return;
    const { id: _, createdAt: _c, updatedAt: _u, ...editable } = ef;
    await store.updateContact(ef.id, editable);
    setEditingId(null);
    setEditForm(null);
    await mutate();
  }, [mutate]);

  // Cancel editing (dirty read via ref so this callback stays stable)
  const cancelEdit = useCallback(() => {
    if (editDirtyRef.current && !confirmDiscardUnsaved()) return;
    setEditingId(null);
    setEditForm(null);
  }, []);

  // Delete handler
  const handleDelete = useCallback(async (id: string) => {
    await store.deleteContact(id);
    await mutate();
  }, [mutate]);

  // Sync edit form when underlying data changes (but not while actively editing)
  useEffect(() => {
    if (editingId && editForm) {
      const current = contacts.find((c) => c.id === editingId);
      // Don't overwrite form while editing
      if (!current) {
        setEditingId(null);
        setEditForm(null);
      }
    }
  }, [contacts, editingId, editForm]);

  const filtered = useMemo(() => contacts.filter((c) => {
    if (filterType !== "all" && c.type !== filterType) return false;
    if (filterProject !== "all" && !c.projectIds.includes(filterProject)) return false;
    if (search) {
      const q = search.toLowerCase();
      return (
        c.name.toLowerCase().includes(q) ||
        c.organization.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.aliases.some((a) => a.toLowerCase().includes(q)) ||
        c.role.toLowerCase().includes(q)
      );
    }
    return true;
  }), [contacts, filterType, filterProject, search]);

  // ---------------------------------------------------------------------------
  // Column definitions
  // ---------------------------------------------------------------------------

  const columns = useMemo<ColumnDef<CRMContact, unknown>[]>(() => [
    {
      accessorKey: "name",
      size: 140,
      header: ({ column }) => <TableColumnHeader column={column} title="Name" />,
      cell: ({ row }) => {
        const contact = row.original;
        if (editingIdRef.current === contact.id && editFormRef.current) {
          return (
            <input
              value={editFormRef.current!.name}
              onChange={(e) => setEditForm({ ...editFormRef.current!, name: e.target.value })}
              className="w-full rounded border border-border-light bg-surface px-1.5 py-1 text-xs focus:border-hblue-300 focus:outline-none"
              onClick={(e) => e.stopPropagation()}
            />
          );
        }
        return <span className="font-medium text-foreground">{contact.name}</span>;
      },
    },
    {
      accessorKey: "organization",
      size: 130,
      header: ({ column }) => <TableColumnHeader column={column} title="Organization" />,
      cell: ({ row }) => {
        const contact = row.original;
        if (editingIdRef.current === contact.id && editFormRef.current) {
          return (
            <input
              value={editFormRef.current!.organization}
              onChange={(e) => setEditForm({ ...editFormRef.current!, organization: e.target.value })}
              className="w-full rounded border border-border-light bg-surface px-1.5 py-1 text-xs focus:border-hblue-300 focus:outline-none"
              onClick={(e) => e.stopPropagation()}
            />
          );
        }
        return <span className="text-foreground/80">{contact.organization}</span>;
      },
    },
    {
      accessorKey: "type",
      size: 80,
      header: ({ column }) => <TableColumnHeader column={column} title="Type" />,
      cell: ({ row }) => {
        const contact = row.original;
        if (editingIdRef.current === contact.id && editFormRef.current) {
          return (
            <select
              value={editFormRef.current!.type}
              onChange={(e) => setEditForm({ ...editFormRef.current!, type: e.target.value as ContactType })}
              className="rounded border border-border-light bg-surface px-1 py-1 text-xs"
              onClick={(e) => e.stopPropagation()}
            >
              {CONTACT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          );
        }
        const typeInfo = TYPE_MAP[contact.type] || TYPE_MAP.other;
        return <Badge variant={typeInfo.variant} className="text-[9px]">{typeInfo.label}</Badge>;
      },
    },
    {
      id: "projects",
      accessorKey: "projectIds",
      size: 100,
      header: ({ column }) => <TableColumnHeader column={column} title="Projects" />,
      // Sort by the contact's project identifiers (alphabetical, joined)
      sortingFn: (a, b) => {
        const key = (ids: string[]) =>
          ids
            .map((id) => projects.find((p) => p.id === id)?.identifier ?? "")
            .sort()
            .join(",");
        return key(a.original.projectIds).localeCompare(key(b.original.projectIds));
      },
      cell: ({ row }) => {
        const contact = row.original;
        if (editingIdRef.current === contact.id && editFormRef.current) {
          return (
            <div onClick={(e) => e.stopPropagation()}>
              <ProjectMultiSelect
                projects={projects}
                selected={editFormRef.current!.projectIds}
                onChange={(ids) => setEditForm({ ...editFormRef.current!, projectIds: ids })}
                onCreateProject={handleCreateProject}
              />
            </div>
          );
        }
        return (
          <div className="flex flex-wrap gap-0.5">
            {contact.projectIds.map((pid) => {
              const proj = projects.find((p) => p.id === pid);
              return proj ? (
                <span key={pid} className="rounded px-1 py-0.5 text-[9px] font-semibold text-white" style={{ backgroundColor: proj.color }}>
                  {proj.identifier}
                </span>
              ) : null;
            })}
          </div>
        );
      },
    },
    {
      accessorKey: "state",
      size: 70,
      header: ({ column }) => <TableColumnHeader column={column} title="State" />,
      cell: ({ row }) => {
        const contact = row.original;
        if (editingIdRef.current === contact.id && editFormRef.current) {
          return (
            <input
              value={editFormRef.current!.state}
              onChange={(e) => setEditForm({ ...editFormRef.current!, state: e.target.value })}
              className="w-full rounded border border-border-light bg-surface px-1.5 py-1 text-xs focus:border-hblue-300 focus:outline-none"
              onClick={(e) => e.stopPropagation()}
            />
          );
        }
        return contact.state ? (
          <span className="text-foreground/70">{contact.state}</span>
        ) : <span className="text-muted/40">{"-"}</span>;
      },
    },
    {
      accessorKey: "cohort",
      size: 90,
      header: ({ column }) => <TableColumnHeader column={column} title="Cohort" />,
      cell: ({ row }) => {
        const contact = row.original;
        if (editingIdRef.current === contact.id && editFormRef.current) {
          return (
            <input
              value={editFormRef.current!.cohort}
              onChange={(e) => setEditForm({ ...editFormRef.current!, cohort: e.target.value })}
              className="w-full rounded border border-border-light bg-surface px-1.5 py-1 text-xs focus:border-hblue-300 focus:outline-none"
              onClick={(e) => e.stopPropagation()}
            />
          );
        }
        return contact.cohort ? (
          <span className="text-foreground/70">{contact.cohort}</span>
        ) : <span className="text-muted/40">{"-"}</span>;
      },
    },
    {
      accessorKey: "email",
      size: 170,
      header: ({ column }) => <TableColumnHeader column={column} title="Email" />,
      cell: ({ row }) => {
        const contact = row.original;
        if (editingIdRef.current === contact.id && editFormRef.current) {
          return (
            <div className="flex flex-col gap-1" onClick={(e) => e.stopPropagation()}>
              <input
                value={editFormRef.current!.email}
                onChange={(e) => setEditForm({ ...editFormRef.current!, email: e.target.value })}
                className="w-full rounded border border-border-light bg-surface px-1.5 py-1 text-xs focus:border-hblue-300 focus:outline-none"
              />
              <input
                value={editFormRef.current!.aliases.join(", ")}
                onChange={(e) => setEditForm({ ...editFormRef.current!, aliases: e.target.value.split(",").map((s) => s.trim()).filter(Boolean) })}
                placeholder="aliases: other@email.com, …"
                className="w-full rounded border border-border-light bg-surface px-1.5 py-1 text-[10px] text-foreground/70 focus:border-hblue-300 focus:outline-none"
              />
            </div>
          );
        }
        return contact.email ? (
          <div className="flex items-center gap-1">
            <a href={`mailto:${contact.email}`} onClick={(e) => e.stopPropagation()} className="text-hblue-500 hover:underline">
              {contact.email}
            </a>
            {contact.aliases.length > 0 && (
              <span
                className="rounded bg-surface-alt px-1 py-0.5 text-[9px] text-muted"
                title={contact.aliases.join(", ")}
              >
                +{contact.aliases.length}
              </span>
            )}
          </div>
        ) : null;
      },
    },
    {
      accessorKey: "phone",
      size: 110,
      header: ({ column }) => <TableColumnHeader column={column} title="Phone" />,
      cell: ({ row }) => {
        const contact = row.original;
        if (editingIdRef.current === contact.id && editFormRef.current) {
          return (
            <input
              value={editFormRef.current!.phone}
              onChange={(e) => setEditForm({ ...editFormRef.current!, phone: e.target.value })}
              className="w-full rounded border border-border-light bg-surface px-1.5 py-1 text-xs focus:border-hblue-300 focus:outline-none"
              onClick={(e) => e.stopPropagation()}
            />
          );
        }
        return <span className="text-foreground/70">{contact.phone}</span>;
      },
    },
    {
      accessorKey: "lastContactDate",
      size: 110,
      header: ({ column }) => <TableColumnHeader column={column} title="Last Contact" />,
      cell: ({ row }) => {
        const contact = row.original;
        if (editingIdRef.current === contact.id && editFormRef.current) {
          return (
            <DateInput
              value={editFormRef.current!.lastContactDate || ""}
              onChange={(e) => setEditForm({ ...editFormRef.current!, lastContactDate: e.target.value || null })}
              className="rounded border border-border-light bg-surface px-1 py-1 text-xs focus:border-hblue-300 focus:outline-none"
              onClick={(e) => e.stopPropagation()}
            />
          );
        }
        return <span className="text-foreground/70">{contact.lastContactDate || "\u2014"}</span>;
      },
    },
    {
      accessorKey: "lastContactBy",
      size: 90,
      header: ({ column }) => <TableColumnHeader column={column} title="By" />,
      // Sort by the member's name rather than the raw id
      sortingFn: (a, b) => {
        const name = (id: string | null) =>
          members.find((m) => m.id === id)?.name ?? "";
        return name(a.original.lastContactBy).localeCompare(name(b.original.lastContactBy));
      },
      cell: ({ row }) => {
        const contact = row.original;
        if (editingIdRef.current === contact.id && editFormRef.current) {
          return (
            <select
              value={editFormRef.current!.lastContactBy || ""}
              onChange={(e) => setEditForm({ ...editFormRef.current!, lastContactBy: e.target.value || null })}
              className="rounded border border-border-light bg-surface px-1 py-1 text-xs"
              onClick={(e) => e.stopPropagation()}
            >
              <option value="">{"\u2014"}</option>
              {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          );
        }
        const contactByMember = members.find((m) => m.id === contact.lastContactBy);
        return contactByMember ? (
          <div className="flex items-center gap-1">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={memberAvatar(contactByMember)} alt="" className="h-4 w-4 rounded-full" />
            <span className="text-foreground/70">{contactByMember.name.split(" ")[0]}</span>
          </div>
        ) : <span className="text-muted/40">{"\u2014"}</span>;
      },
    },
    {
      accessorKey: "notes",
      size: 220,
      header: ({ column }) => <TableColumnHeader column={column} title="Notes" />,
      cell: ({ row }) => {
        const contact = row.original;
        if (editingIdRef.current === contact.id && editFormRef.current) {
          return (
            <textarea
              value={editFormRef.current!.notes}
              onChange={(e) => setEditForm({ ...editFormRef.current!, notes: e.target.value })}
              className="w-full rounded border border-border-light bg-surface px-1.5 py-1 text-xs focus:border-hblue-300 focus:outline-none resize-y min-h-[28px]"
              placeholder="Notes..."
              rows={2}
              onClick={(e) => e.stopPropagation()}
            />
          );
        }
        return contact.notes ? (
          <span className="max-w-[200px] whitespace-pre-wrap text-foreground/60">{contact.notes}</span>
        ) : <span className="text-muted/40">{"\u2014"}</span>;
      },
    },
    {
      id: "actions",
      header: "",
      enableSorting: false,
      cell: ({ row }) => {
        const contact = row.original;
        if (editingIdRef.current === contact.id) {
          return (
            <div className="flex gap-0.5" onClick={(e) => e.stopPropagation()}>
              <button onClick={saveEdit} className="rounded bg-success p-1 text-white">
                <Save className="h-3 w-3" />
              </button>
              <button onClick={cancelEdit} className="rounded p-1 text-muted hover:text-foreground">
                <X className="h-3 w-3" />
              </button>
            </div>
          );
        }
        return (
          <div onClick={(e) => e.stopPropagation()}>
            <ConfirmDelete
              itemName={contact.name}
              onConfirm={() => handleDelete(contact.id)}
            />
          </div>
        );
      },
      meta: { className: "w-10" },
    },
    // NB: intentionally does NOT depend on editingId/editForm - cells read those
    // from refs so the columns (and thus each cell's identity) stay stable while
    // typing, preserving input focus. See editingIdRef/editFormRef above.
  ], [projects, members, saveEdit, cancelEdit, handleDelete, handleCreateProject]);

  if (!ready || contactsLoading) return null;

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="flex w-full flex-1 flex-col overflow-hidden px-6">
      {/* Filters + actions - single row */}
      <div className="flex items-center gap-2 border-b border-border py-3">
        <div className="flex items-center gap-1.5 rounded-md border border-border-light bg-surface px-2.5 py-1">
          <Search className="h-3.5 w-3.5 text-muted" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search contacts..."
            className="w-40 bg-transparent text-xs text-foreground placeholder:text-muted/40 focus:outline-none"
          />
          {search && (
            <button onClick={() => setSearch("")} className="text-muted hover:text-foreground">
              <X className="h-3 w-3" />
            </button>
          )}
        </div>

        <select
          value={filterType}
          onChange={(e) => setFilterType(e.target.value as ContactType | "all")}
          className="rounded-md border border-border-light bg-surface px-2 py-1 text-xs text-foreground"
        >
          <option value="all">All types</option>
          {CONTACT_TYPES.map((t) => (
            <option key={t.value} value={t.value}>{t.label}</option>
          ))}
        </select>

        <select
          value={filterProject}
          onChange={(e) => setFilterProject(e.target.value)}
          className="rounded-md border border-border-light bg-surface px-2 py-1 text-xs text-foreground"
        >
          <option value="all">All projects</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>

        <button
          onClick={() => exportGoogleContactsCsv(contacts)}
          disabled={contacts.length === 0}
          title="Download all contacts as a Google Contacts import CSV"
          className="ml-auto flex items-center gap-1.5 rounded-md border border-border-light bg-surface px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-alt disabled:opacity-40"
        >
          <Download className="h-3.5 w-3.5" />
          Export for Google
        </button>
        <button
          onClick={() => setShowSync(true)}
          title="Find people you email who aren't in the CRM yet"
          className="flex items-center gap-1.5 rounded-md border border-border-light bg-surface px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-alt"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Sync from Gmail
        </button>
        <button
          onClick={() => setShowAdd(true)}
          className="hud-btn hud-btn--primary flex items-center gap-1.5 px-3 py-1.5 text-xs"
        >
          <Plus className="h-3.5 w-3.5" />
          Add Contact
        </button>
      </div>

      {showSync && (
        <GmailSyncModal
          projects={projects}
          members={members}
          existingContacts={contacts}
          onCreateProject={handleCreateProject}
          onClose={() => setShowSync(false)}
          onChanged={mutate}
        />
      )}

      {/* Table */}
      <div className="flex-1 overflow-auto">
        {showAdd && (
          <AddContactRow
            projects={projects}
            members={members}
            onCreateProject={handleCreateProject}
            onSave={async (data) => {
              await store.createContact(data);
              setShowAdd(false);
              await mutate();
            }}
            onCancel={() => setShowAdd(false)}
          />
        )}

        <TableProvider tableId="contacts" columns={columns} data={filtered} className="w-full table-fixed text-xs">
          <TableHeader className="sticky top-0 z-10 bg-surface-alt">
            {({ headerGroup }) => (
              <TableHeaderGroup key={headerGroup.id} headerGroup={headerGroup}>
                {({ header }) => (
                  <TableHead
                    key={header.id}
                    header={header}
                    className="whitespace-nowrap px-3 py-2 text-[10px] font-semibold text-muted"
                  />
                )}
              </TableHeaderGroup>
            )}
          </TableHeader>
          <TableBody className="divide-y divide-border-light">
            {({ row }) => {
              const contact = row.original as CRMContact;
              return (
                <TableRowRaw
                  key={row.id}
                  className={`group cursor-pointer ${editingId === contact.id ? "bg-hblue-50/30" : "hover:bg-surface-alt/30"}`}
                  onClick={() => {
                    if (editingId !== contact.id) {
                      if (editDirty && !confirmDiscardUnsaved()) return;
                      startEdit(contact);
                    }
                  }}
                >
                  {row.getVisibleCells().map((cell) => (
                    <TableCellRaw
                      key={cell.id}
                      data-col-id={cell.column.id}
                      className="truncate px-3 py-2.5 [&>*]:min-w-0"
                    >
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCellRaw>
                  ))}
                </TableRowRaw>
              );
            }}
          </TableBody>
        </TableProvider>

        {filtered.length === 0 && !showAdd && (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <Users className="mb-3 h-10 w-10 text-muted/20" />
            <p className="text-sm text-muted">No contacts found</p>
          </div>
        )}
      </div>
      </div>{/* /max-w wrapper */}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Add contact row (standalone form above table)
// ---------------------------------------------------------------------------

const EMPTY_CONTACT_FORM = {
  name: "",
  organization: "",
  role: "",
  email: "",
  phone: "",
  type: "other" as ContactType,
  aliases: [] as string[],
  projectIds: [] as string[],
  state: "",
  cohort: "",
  lastContactBy: null as string | null,
  lastContactDate: null as string | null,
  notes: "",
};

function AddContactRow({
  projects,
  members,
  onCreateProject,
  onSave,
  onCancel,
}: {
  projects: PMProject[];
  members: PMMember[];
  onCreateProject?: (name: string) => Promise<PMProject | null>;
  onSave: (data: Omit<CRMContact, "id" | "createdAt" | "updatedAt">) => void;
  onCancel: () => void;
}) {
  const [form, setForm] = useState(EMPTY_CONTACT_FORM);
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => { nameRef.current?.focus(); }, []);

  // Warn before typed-but-unsaved input is lost (cancel, tab switch, unload).
  const dirty = JSON.stringify(form) !== JSON.stringify(EMPTY_CONTACT_FORM);
  useUnsavedWarning("crm-add", dirty);
  const requestCancel = () => {
    if (dirty && !confirmDiscardUnsaved()) return;
    onCancel();
  };

  const inputClass = "w-full rounded border border-border-light bg-surface px-2 py-1.5 text-xs leading-5 focus:border-hblue-300 focus:outline-none";
  const labelClass = "mb-1.5 block text-[10px] font-semibold text-muted";

  return (
    <div className="border-b border-border-light bg-success-light/20 px-4 py-5">
      <div className="grid grid-cols-6 gap-x-3 gap-y-4">
        {/* Row 1: Name, Organization, Type, Projects, State, Cohort */}
        <div>
          <label className={labelClass}>Name</label>
          <input ref={nameRef} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Full name..." className={inputClass} />
        </div>
        <div>
          <label className={labelClass}>Organization</label>
          <input value={form.organization} onChange={(e) => setForm({ ...form, organization: e.target.value })} placeholder="Organization..." className={inputClass} />
        </div>
        <div>
          <label className={labelClass}>Type</label>
          <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as ContactType })} className={inputClass}>
            {CONTACT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </div>
        <div>
          <label className={labelClass}>Projects</label>
          <ProjectMultiSelect projects={projects} selected={form.projectIds} onChange={(ids) => setForm({ ...form, projectIds: ids })} onCreateProject={onCreateProject} />
        </div>
        <div>
          <label className={labelClass}>State</label>
          <input value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} placeholder="State..." className={inputClass} />
        </div>
        <div>
          <label className={labelClass}>Cohort</label>
          <input value={form.cohort} onChange={(e) => setForm({ ...form, cohort: e.target.value })} placeholder="Cohort..." className={inputClass} />
        </div>

        {/* Row 2: Email, Phone, Last Contact, By, Notes */}
        <div>
          <label className={labelClass}>Email</label>
          <input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="Email..." className={inputClass} />
        </div>
        <div>
          <label className={labelClass}>Phone</label>
          <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="Phone..." className={inputClass} />
        </div>
        <div>
          <label className={labelClass}>Last Contact</label>
          <DateInput value={form.lastContactDate || ""} onChange={(e) => setForm({ ...form, lastContactDate: e.target.value || null })} className={inputClass} />
        </div>
        <div>
          <label className={labelClass}>By</label>
          <select value={form.lastContactBy || ""} onChange={(e) => setForm({ ...form, lastContactBy: e.target.value || null })} className={inputClass}>
            <option value="">{"\u2014"}</option>
            {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </div>
        <div className="col-span-2">
          <label className={labelClass}>Aliases</label>
          <input
            value={form.aliases.join(", ")}
            onChange={(e) => setForm({ ...form, aliases: e.target.value.split(",").map((s) => s.trim()).filter(Boolean) })}
            placeholder="other@email.com, ..."
            className={inputClass}
          />
        </div>

        {/* Row 3: Notes */}
        <div className="col-span-6">
          <label className={labelClass}>Notes</label>
          <textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Notes..." rows={1} className={`${inputClass} resize-y`} />
        </div>

        {/* Row 4: Actions */}
        <div className="col-span-6 flex items-end justify-end gap-1.5">
          <button onClick={() => form.name.trim() && onSave(form)} disabled={!form.name.trim()} className="flex items-center gap-1 rounded-md bg-success px-3 py-1.5 text-xs font-medium text-white disabled:opacity-30">
            <Save className="h-3 w-3" /> Save
          </button>
          <button onClick={requestCancel} className="rounded-md px-2 py-1.5 text-xs text-muted hover:text-foreground">Cancel</button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Project multi-select (compact dropdown)
// ---------------------------------------------------------------------------

function ProjectMultiSelect({
  projects,
  selected,
  onChange,
  onCreateProject,
}: {
  projects: PMProject[];
  selected: string[];
  onChange: (ids: string[]) => void;
  /** Create a new project on the fly; the returned project is auto-selected */
  onCreateProject?: (name: string) => Promise<PMProject | null>;
}) {
  const [open, setOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);

  const handleCreate = async () => {
    const name = newName.trim();
    if (!name || !onCreateProject || creating) return;
    setCreating(true);
    try {
      const project = await onCreateProject(name);
      if (project) onChange([...selected, project.id]);
      setNewName("");
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="relative">
      <button
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1 rounded border border-border-light bg-surface px-1.5 py-1 text-xs"
      >
        {selected.length === 0 ? (
          <span className="text-muted/40">Select...</span>
        ) : (
          <div className="flex flex-wrap gap-0.5">
            {selected.map((id) => {
              const p = projects.find((pr) => pr.id === id);
              return p ? (
                <span key={id} className="rounded px-1 py-0.5 text-[8px] font-bold text-white" style={{ backgroundColor: p.color }}>
                  {p.identifier}
                </span>
              ) : null;
            })}
          </div>
        )}
        <ChevronDown className="h-2.5 w-2.5 text-muted" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute left-0 top-full z-20 mt-0.5 max-h-64 w-48 overflow-y-auto rounded-md border border-border bg-surface py-0.5 shadow-lg">
            {projects.map((p) => {
              const isSelected = selected.includes(p.id);
              return (
                <button
                  key={p.id}
                  onClick={() => {
                    onChange(
                      isSelected
                        ? selected.filter((id) => id !== p.id)
                        : [...selected, p.id]
                    );
                  }}
                  className={`flex w-full items-center gap-2 px-2.5 py-1 text-left text-[11px] hover:bg-surface-alt ${isSelected ? "font-medium text-foreground" : "text-muted"}`}
                >
                  <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: p.color }} />
                  <span className="truncate">{p.name}</span>
                  {isSelected && <span className="ml-auto text-success">{"\u2713"}</span>}
                </button>
              );
            })}
            {onCreateProject && (
              <div className="mt-0.5 flex items-center gap-1 border-t border-border-light px-1.5 py-1">
                <Plus className="h-3 w-3 shrink-0 text-muted" />
                <input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleCreate();
                    }
                  }}
                  placeholder={"New project\u2026"}
                  disabled={creating}
                  className="w-full bg-transparent text-[11px] text-foreground placeholder:text-muted/40 focus:outline-none"
                />
                {newName.trim() && (
                  <button onClick={handleCreate} disabled={creating} className="shrink-0 text-[10px] font-medium text-hblue-600 hover:text-hblue-700">
                    Add
                  </button>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Gmail sync - discover people you email who aren't in the CRM, approve/reject
// ---------------------------------------------------------------------------

interface SyncCandidate {
  email: string;
  name: string;
  organization: string;
  type: ContactType;
  projectIds: string[];
  state: string;
  cohort: string;
  phone: string;
  lastContactBy: string | null;
  lastContactDate: string | null;
  notes: string;
  count: number;
  lastDate: string;
}

function GmailSyncModal({
  projects,
  members,
  existingContacts,
  onCreateProject,
  onClose,
  onChanged,
}: {
  projects: PMProject[];
  members: PMMember[];
  existingContacts: CRMContact[];
  onCreateProject?: (name: string) => Promise<PMProject | null>;
  onClose: () => void;
  onChanged: () => Promise<void> | void;
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [needsReconsent, setNeedsReconsent] = useState(false);
  const [scanned, setScanned] = useState(0);
  const [updatedCount, setUpdatedCount] = useState(0);
  const [rows, setRows] = useState<SyncCandidate[]>([]);
  const [busyEmail, setBusyEmail] = useState<string | null>(null);
  const [ruledDomains, setRuledDomains] = useState<Set<string>>(new Set());
  const [mergeRow, setMergeRow] = useState<SyncCandidate | null>(null);

  const domainOf = (email: string) => email.split("@")[1]?.toLowerCase() || "";

  const runSync = useCallback(async () => {
    setLoading(true);
    setError(null);
    setNeedsReconsent(false);
    try {
      const res = await fetch("/api/crm/gmail-sync", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Sync failed");
        setNeedsReconsent(!!data.needsReconsent);
        return;
      }
      const meId: string | null = data.currentMemberId ?? null;
      setRows(
        (data.candidates as Partial<SyncCandidate>[]).map((c) => ({
          email: c.email || "",
          name: c.name || "",
          organization: c.organization || "",
          type: (c.type as ContactType) || "other",
          projectIds: c.projectIds || [],
          state: c.state || "",
          cohort: c.cohort || "",
          phone: "",
          lastContactBy: meId,
          lastContactDate: c.lastDate || null,
          notes: "",
          count: c.count || 0,
          lastDate: c.lastDate || "",
        }))
      );
      setScanned(data.scanned || 0);
      setUpdatedCount(data.updated || 0);
      // Existing contacts were refreshed server-side - pull the new dates in.
      if ((data.updated || 0) > 0) await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sync failed");
    } finally {
      setLoading(false);
    }
  }, [onChanged]);

  useEffect(() => { runSync(); }, [runSync]);

  const updateRow = (email: string, patch: Partial<SyncCandidate>) =>
    setRows((prev) => prev.map((r) => (r.email === email ? { ...r, ...patch } : r)));

  const removeRow = (email: string) =>
    setRows((prev) => prev.filter((r) => r.email !== email));

  const approve = async (row: SyncCandidate) => {
    setBusyEmail(row.email);
    try {
      await store.createContact({
        name: row.name,
        organization: row.organization,
        role: "",
        email: row.email,
        phone: row.phone,
        type: row.type,
        aliases: [],
        projectIds: row.projectIds,
        state: row.state.trim(),
        cohort: row.cohort.trim(),
        lastContactBy: row.lastContactBy,
        lastContactDate: row.lastContactDate || null,
        notes: row.notes,
      });
      removeRow(row.email);
      await onChanged();
    } finally {
      setBusyEmail(null);
    }
  };

  // Attach this suggestion's email as an alias of an existing contact instead
  // of creating a new one.
  const mergeIntoContact = async (row: SyncCandidate, contact: CRMContact) => {
    const next = Array.from(new Set([...(contact.aliases || []), row.email]));
    await store.updateContact(contact.id, { aliases: next });
    removeRow(row.email);
    setMergeRow(null);
    await onChanged();
  };

  const reject = async (row: SyncCandidate) => {
    setBusyEmail(row.email);
    try {
      await store.addContactRejections([row.email]);
      removeRow(row.email);
    } finally {
      setBusyEmail(null);
    }
  };

  // Cascade this row's domain-level fields (org, type, projects, state, cohort)
  // to every row from the same domain, and persist them as a standing rule so
  // future syncs auto-apply it. Phone + last contact are per-person - not here.
  const applyDomainRule = async (row: SyncCandidate) => {
    const domain = domainOf(row.email);
    if (!domain) return;
    setRows((prev) =>
      prev.map((r) =>
        domainOf(r.email) === domain
          ? {
              ...r,
              organization: row.organization || r.organization,
              type: row.type,
              projectIds: row.projectIds,
              state: row.state || r.state,
              cohort: row.cohort || r.cohort,
            }
          : r
      )
    );
    setRuledDomains((prev) => new Set(prev).add(domain));
    await store.upsertDomainRule({
      domain,
      organization: row.organization.trim() || null,
      type: row.type,
      projectIds: row.projectIds,
      state: row.state.trim() || null,
      cohort: row.cohort.trim() || null,
    });
  };

  const cellInput = "rounded border border-transparent bg-transparent px-1 py-0.5 hover:border-border-light focus:border-hblue-300 focus:outline-none";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/40 p-4 backdrop-blur-sm" onClick={onClose}>
      <div
        className="flex max-h-[85vh] w-full flex-col overflow-hidden rounded-xl border-2 border-border-strong bg-surface shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Mail className="h-4 w-4 text-hblue-500" />
            <h2 className="text-sm font-bold text-foreground">Suggested from Gmail</h2>
            {!loading && !error && (
              <span className="text-xs text-muted">
                {rows.length} new{updatedCount > 0 && ` · ${updatedCount} updated`} · {scanned} messages scanned
              </span>
            )}
          </div>
          <button onClick={onClose} className="text-muted hover:text-foreground">
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {loading ? (
            <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
              <Loader2 className="h-6 w-6 animate-spin text-hblue-500" />
              <p className="text-sm text-muted">Scanning the last 12 months of your sent mail…</p>
            </div>
          ) : error ? (
            <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
              <p className="max-w-sm text-sm text-danger">{error}</p>
              {needsReconsent ? (
                <p className="text-xs text-muted">Sign out and back in to grant Gmail access, then try again.</p>
              ) : (
                <button onClick={runSync} className="hud-btn hud-btn--primary px-3 py-1.5 text-xs">
                  Retry
                </button>
              )}
            </div>
          ) : (
            <>
              {updatedCount > 0 && (
                <div className="mb-3 flex items-center gap-2 rounded-md border border-success/30 bg-success-light/40 px-3 py-2 text-xs text-success">
                  <Check className="h-3.5 w-3.5 shrink-0" />
                  {`Refreshed last contact for ${updatedCount} existing ${updatedCount === 1 ? "contact" : "contacts"} you've emailed recently.`}
                </div>
              )}
              {rows.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
                  <Check className="h-8 w-8 text-success/40" />
                  <p className="text-sm text-muted">No new contacts to add - everyone else you email is already in the CRM (or was dismissed).</p>
                </div>
              ) : (
                <>
              <p className="mb-3 text-xs text-muted">
                People you&apos;ve emailed who aren&apos;t in the CRM yet. Set any field on a row before approving. Hit the{" "}
                <Wand2 className="inline h-3 w-3 align-text-bottom" /> to apply that row&apos;s org, type, projects, state &amp;
                cohort to everyone at the same domain - now and on future syncs. Phone and last contact stay per-person. Rejected
                people won&apos;t be suggested again.
              </p>

              <div className="overflow-x-auto rounded-md border border-border-light">
                <table className="min-w-[1180px] text-xs">
                  <thead className="bg-surface-alt">
                    <tr className="text-left text-[10px]  text-muted">
                      <th className="px-2 py-1.5">Name</th>
                      <th className="px-2 py-1.5">Email</th>
                      <th className="px-2 py-1.5">Organization</th>
                      <th className="px-2 py-1.5">Type</th>
                      <th className="px-2 py-1.5">Projects</th>
                      <th className="px-2 py-1.5">State</th>
                      <th className="px-2 py-1.5">Cohort</th>
                      <th className="px-2 py-1.5">Phone</th>
                      <th className="px-2 py-1.5">Last Contact</th>
                      <th className="px-2 py-1.5">By</th>
                      <th className="px-2 py-1.5">Notes</th>
                      <th className="px-2 py-1.5"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-light">
                    {rows.map((row) => {
                      const busy = busyEmail === row.email;
                      return (
                        <tr key={row.email} className={busy ? "opacity-50" : ""}>
                          <td className="px-2 py-1.5">
                            <input
                              value={row.name}
                              onChange={(e) => updateRow(row.email, { name: e.target.value })}
                              className={`w-28 font-medium text-foreground ${cellInput}`}
                            />
                          </td>
                          <td className="whitespace-nowrap px-2 py-1.5 text-foreground/70">
                            {row.email}
                            <span className="ml-1 text-[10px] text-muted/50">· {row.count}×</span>
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              value={row.organization}
                              onChange={(e) => updateRow(row.email, { organization: e.target.value })}
                              placeholder="-"
                              className={`w-24 text-foreground/80 ${cellInput}`}
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <select
                              value={row.type}
                              onChange={(e) => updateRow(row.email, { type: e.target.value as ContactType })}
                              className="rounded border border-border-light bg-surface px-1 py-0.5 text-xs"
                            >
                              {CONTACT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                            </select>
                          </td>
                          <td className="px-2 py-1.5">
                            <ProjectMultiSelect
                              projects={projects}
                              selected={row.projectIds}
                              onChange={(ids) => updateRow(row.email, { projectIds: ids })}
                              onCreateProject={onCreateProject}
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              value={row.state}
                              onChange={(e) => updateRow(row.email, { state: e.target.value })}
                              placeholder="-"
                              className={`w-12 text-foreground/80 ${cellInput}`}
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              value={row.cohort}
                              onChange={(e) => updateRow(row.email, { cohort: e.target.value })}
                              placeholder="-"
                              className={`w-20 text-foreground/80 ${cellInput}`}
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              value={row.phone}
                              onChange={(e) => updateRow(row.email, { phone: e.target.value })}
                              placeholder="-"
                              className={`w-24 text-foreground/80 ${cellInput}`}
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <DateInput
                              value={row.lastContactDate || ""}
                              onChange={(e) => updateRow(row.email, { lastContactDate: e.target.value || null })}
                              className="rounded border border-border-light bg-surface px-1 py-0.5 text-xs focus:border-hblue-300 focus:outline-none"
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <select
                              value={row.lastContactBy || ""}
                              onChange={(e) => updateRow(row.email, { lastContactBy: e.target.value || null })}
                              className="rounded border border-border-light bg-surface px-1 py-0.5 text-xs"
                            >
                              <option value="">{"-"}</option>
                              {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                            </select>
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              value={row.notes}
                              onChange={(e) => updateRow(row.email, { notes: e.target.value })}
                              placeholder="-"
                              className={`w-32 text-foreground/80 ${cellInput}`}
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <div className="flex justify-end gap-1">
                              <button
                                onClick={() => applyDomainRule(row)}
                                disabled={busy}
                                title={`Apply org, type, projects, state & cohort to everyone @${domainOf(row.email)} (now + future syncs)`}
                                className={`rounded p-1 transition-colors ${
                                  ruledDomains.has(domainOf(row.email))
                                    ? "text-hblue-500"
                                    : "text-muted hover:bg-surface-alt hover:text-foreground"
                                }`}
                              >
                                <Wand2 className="h-3 w-3" />
                              </button>
                              <button
                                onClick={() => approve(row)}
                                disabled={busy}
                                title="Add to CRM"
                                className="rounded bg-success p-1 text-white hover:opacity-90"
                              >
                                <Check className="h-3 w-3" />
                              </button>
                              <button
                                onClick={() => reject(row)}
                                disabled={busy}
                                title="Dismiss (won't suggest again)"
                                className="rounded p-1 text-muted hover:bg-surface-alt hover:text-foreground"
                              >
                                <X className="h-3 w-3" />
                              </button>
                              <button
                                onClick={() => setMergeRow(row)}
                                disabled={busy}
                                title="Add this email to an existing contact"
                                className="rounded p-1 text-muted hover:bg-surface-alt hover:text-foreground"
                              >
                                <UserPlus className="h-3 w-3" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
                </>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end border-t border-border px-5 py-3">
          <button onClick={onClose} className="rounded-md px-3 py-1.5 text-xs text-muted hover:text-foreground">
            Done
          </button>
        </div>
      </div>

      {mergeRow && (
        <MergeIntoContactDialog
          email={mergeRow.email}
          suggestedName={mergeRow.name}
          contacts={existingContacts}
          onCancel={() => setMergeRow(null)}
          onConfirm={(contact) => mergeIntoContact(mergeRow, contact)}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Pick an existing contact to attach a new email alias to
// ---------------------------------------------------------------------------

function MergeIntoContactDialog({
  email,
  suggestedName,
  contacts,
  onConfirm,
  onCancel,
}: {
  email: string;
  suggestedName: string;
  contacts: CRMContact[];
  onConfirm: (contact: CRMContact) => Promise<void> | void;
  onCancel: () => void;
}) {
  const [query, setQuery] = useState(suggestedName || "");
  const [saving, setSaving] = useState(false);

  const q = query.toLowerCase().trim();
  const ranked = useMemo(() => {
    const matches = contacts.filter(
      (c) =>
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.organization.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q)
    );
    const rank = (c: CRMContact) => {
      const n = c.name.toLowerCase();
      if (n === q) return 0;
      if (n.startsWith(q)) return 1;
      if (n.includes(q)) return 2;
      return 3;
    };
    return matches
      .slice()
      .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
      .slice(0, 50);
  }, [contacts, q]);

  const choose = async (contact: CRMContact) => {
    if (saving) return;
    setSaving(true);
    try {
      await onConfirm(contact);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-neutral-900/50 p-4"
      onClick={(e) => { e.stopPropagation(); onCancel(); }}
    >
      <div
        className="flex max-h-[70vh] w-full max-w-md flex-col overflow-hidden rounded-xl border-2 border-border-strong bg-surface shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="border-b border-border px-4 py-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-foreground">Add to existing contact</h3>
            <button onClick={onCancel} className="text-muted hover:text-foreground">
              <X className="h-4 w-4" />
            </button>
          </div>
          <p className="mt-1 text-xs text-muted">
            Attach <span className="font-medium text-foreground">{email}</span> as another email on:
          </p>
        </div>
        <div className="border-b border-border-light px-4 py-2">
          <div className="flex items-center gap-1.5 rounded-md border border-border-light bg-surface px-2.5 py-1">
            <Search className="h-3.5 w-3.5 text-muted" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search contacts…"
              className="w-full bg-transparent text-xs text-foreground placeholder:text-muted/40 focus:outline-none"
            />
          </div>
        </div>
        <div className="flex-1 overflow-y-auto py-1">
          {ranked.length === 0 ? (
            <p className="px-4 py-6 text-center text-xs text-muted">No matching contacts.</p>
          ) : (
            ranked.map((c) => (
              <button
                key={c.id}
                onClick={() => choose(c)}
                disabled={saving}
                className="flex w-full items-center gap-2 px-4 py-2 text-left hover:bg-surface-alt disabled:opacity-50"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-medium text-foreground">{c.name}</div>
                  <div className="truncate text-[11px] text-muted">
                    {c.organization && <span>{c.organization} · </span>}
                    {c.email}
                    {c.aliases.length > 0 && <span className="text-muted/60"> · +{c.aliases.length}</span>}
                  </div>
                </div>
                <UserPlus className="h-3.5 w-3.5 shrink-0 text-hblue-500" />
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
