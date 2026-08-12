"use client";

import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  FileText,
  Plus,
  Trash2,
  Save,
  Search,
  Pencil,
  X,
  BookOpen,
  ChevronRight,
  MoreHorizontal,
  RotateCcw,
  Trash,
  ArrowLeft,
  ArrowRight,
  List,
  Home,
} from "lucide-react";
import type { WikiPage, PMProject } from "@/types/pm";
import * as store from "@/lib/pm-client";
import { readOrgConfig } from "@/lib/org-config";

// ---------------------------------------------------------------------------
// Helpers: slugs, heading extraction, tree building
// ---------------------------------------------------------------------------

function slugify(s: string): string {
  return s
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-");
}

interface Heading {
  depth: number;
  text: string;
  slug: string;
}

/** Pull h2/h3 headings from markdown, skipping fenced code blocks. */
function extractHeadings(md: string): Heading[] {
  const out: Heading[] = [];
  let inFence = false;
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = /^(#{2,3})\s+(.+?)\s*#*$/.exec(line);
    if (m) {
      const text = m[2].replace(/[*_`~]/g, "").trim();
      out.push({ depth: m[1].length, text, slug: slugify(text) });
    }
  }
  return out;
}

/** Recursively flatten react-markdown children into plain text (for anchor ids). */
function nodeText(children: React.ReactNode): string {
  if (children == null) return "";
  if (typeof children === "string" || typeof children === "number")
    return String(children);
  if (Array.isArray(children)) return children.map(nodeText).join("");
  if (typeof children === "object" && "props" in (children as object)) {
    return nodeText(
      (children as { props?: { children?: React.ReactNode } }).props?.children
    );
  }
  return "";
}

/**
 * Turn `[[page-id]]` wiki-links into markdown links with a `wiki:` scheme,
 * using the target page's title as the label. Code spans are protected so
 * example syntax inside backticks is left untouched. Unknown ids are kept
 * verbatim.
 */
function linkifyWikilinks(md: string, titleById: Map<string, string>): string {
  // Stash code spans/fences so example syntax inside backticks is untouched.
  const stash: string[] = [];
  const keep = (m: string) => {
    stash.push(m);
    return `@@WIKISTASH${stash.length - 1}@@`;
  };
  let out = md.replace(/```[\s\S]*?```/g, keep).replace(/`[^`]*`/g, keep);
  out = out.replace(/\[\[([a-z0-9-]+)\]\]/gi, (m, id: string) => {
    const title = titleById.get(id);
    return title ? `[${title}](wiki:${id})` : m;
  });
  return out.replace(/@@WIKISTASH(\d+)@@/g, (_m, i: string) => stash[+i]);
}

/**
 * Renders a ```tags fenced block as a wrapping row of compact brand chips.
 * Each line: `Label` or `Label :: target` (optional wiki page id or URL).
 */
function WikiTagRow({
  raw,
  titleById,
  onOpen,
}: {
  raw: string;
  titleById: Map<string, string>;
  onOpen: (id: string) => void;
}) {
  const tags = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const [label, target] = line.split("::").map((s) => (s ?? "").trim());
      return { label, target };
    });

  const base =
    "inline-flex items-center rounded-md border border-border-light bg-surface px-3 py-1.5 text-xs font-medium text-foreground";
  const hover =
    "transition-colors hover:border-hblue-300 hover:text-hblue-600 cursor-pointer";

  return (
    <div className="not-prose my-4 flex flex-wrap gap-2">
      {tags.map((t, i) => {
        if (t.target && titleById.has(t.target)) {
          return (
            <button
              key={i}
              onClick={() => onOpen(t.target)}
              className={`${base} ${hover}`}
            >
              {t.label}
            </button>
          );
        }
        if (t.target && /^https?:/.test(t.target)) {
          return (
            <a
              key={i}
              href={t.target}
              target="_blank"
              rel="noreferrer"
              className={`${base} ${hover}`}
            >
              {t.label}
            </a>
          );
        }
        return (
          <span key={i} className={base}>
            {t.label}
          </span>
        );
      })}
    </div>
  );
}

/**
 * Renders a ```cards fenced block as a responsive grid of brand-styled cards.
 * Each line: `Title :: Description :: target` where target is an optional wiki
 * page id (clickable, opens in-app) or an http(s) URL.
 */
function WikiCardGrid({
  raw,
  titleById,
  onOpen,
}: {
  raw: string;
  titleById: Map<string, string>;
  onOpen: (id: string) => void;
}) {
  const cards = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const [title, desc, target] = line.split("::").map((s) => (s ?? "").trim());
      return { title, desc, target };
    });

  const base =
    "group flex flex-col rounded-lg border border-border-light bg-surface p-4 text-left";
  const hover =
    "transition-colors hover:border-hblue-300 hover:bg-surface-alt cursor-pointer";

  return (
    <div className="not-prose my-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
      {cards.map((c, i) => {
        const inner = (
          <>
            <div className="font-heading text-base font-semibold lowercase text-foreground group-hover:text-hblue-600">
              {c.title}
            </div>
            {c.desc && (
              <div className="mt-1 text-xs leading-relaxed text-muted">
                {c.desc}
              </div>
            )}
          </>
        );
        if (c.target && titleById.has(c.target)) {
          return (
            <button
              key={i}
              onClick={() => onOpen(c.target)}
              className={`${base} ${hover}`}
            >
              {inner}
            </button>
          );
        }
        if (c.target && /^https?:/.test(c.target)) {
          return (
            <a
              key={i}
              href={c.target}
              target="_blank"
              rel="noreferrer"
              className={`${base} ${hover}`}
            >
              {inner}
            </a>
          );
        }
        return (
          <div key={i} className={base}>
            {inner}
          </div>
        );
      })}
    </div>
  );
}

interface TreeNode {
  page: WikiPage;
  children: WikiPage[];
}

/**
 * Build an ordered docs tree from flat pages.
 * Top-level pages (parentId == null) are "sections". A section with children
 * renders as a collapsible group; a childless top-level page is a standalone
 * link. Ordering is by sortOrder, then title.
 */
function buildTree(pages: WikiPage[]): TreeNode[] {
  const byParent = new Map<string, WikiPage[]>();
  const roots: WikiPage[] = [];
  for (const p of pages) {
    if (p.parentId) {
      const arr = byParent.get(p.parentId) || [];
      arr.push(p);
      byParent.set(p.parentId, arr);
    } else {
      roots.push(p);
    }
  }
  const bySort = (a: WikiPage, b: WikiPage) =>
    (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.title.localeCompare(b.title);
  roots.sort(bySort);
  return roots.map((page) => ({
    page,
    children: (byParent.get(page.id) || []).sort(bySort),
  }));
}

/** Flat, in-reading-order list of navigable pages (for prev/next). */
function flattenTree(tree: TreeNode[]): WikiPage[] {
  const out: WikiPage[] = [];
  for (const node of tree) {
    out.push(node.page);
    for (const c of node.children) out.push(c);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

interface WikiViewProps {
  projects: PMProject[];
}

export default function WikiView({ projects }: WikiViewProps) {
  const org = readOrgConfig();
  const [pages, setPages] = useState<WikiPage[]>([]);
  const [trashedPages, setTrashedPages] = useState<WikiPage[]>([]);
  const [selectedId, setSelectedIdRaw] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    return sessionStorage.getItem("wiki:lastPageId") || null;
  });
  const setSelectedId = useCallback((id: string | null) => {
    setSelectedIdRaw(id);
    if (typeof window !== "undefined") {
      if (id) sessionStorage.setItem("wiki:lastPageId", id);
      else sessionStorage.removeItem("wiki:lastPageId");
    }
  }, []);
  const [editing, setEditing] = useState(false);
  const [editContent, setEditContent] = useState("");
  const [editTitle, setEditTitle] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newParentId, setNewParentId] = useState<string | null>(null);
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const [showTrash, setShowTrash] = useState(false);
  const [activeSlug, setActiveSlug] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const loadPages = useCallback(async () => {
    const [p, t] = await Promise.all([
      store.listWikiPages(),
      store.listTrashedWikiPages(),
    ]);
    setPages(p);
    setTrashedPages(t);
  }, []);

  useEffect(() => {
    loadPages();
  }, [loadPages]);

  // Close menu on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpenId(null);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const projectMap = useMemo(() => {
    const m = new Map<string, PMProject>();
    for (const p of projects) m.set(p.id, p);
    return m;
  }, [projects]);

  const tree = useMemo(() => buildTree(pages), [pages]);
  const flatOrder = useMemo(() => flattenTree(tree), [tree]);
  const titleById = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of pages) m.set(p.id, p.title);
    return m;
  }, [pages]);

  const selectedPage = pages.find((p) => p.id === selectedId) || null;
  const selectedTrashedPage =
    trashedPages.find((p) => p.id === selectedId) || null;

  // Filtered tree for search (keeps a section if it or any child matches)
  const filteredTree = useMemo(() => {
    if (!searchQuery.trim()) return tree;
    const q = searchQuery.toLowerCase();
    const match = (p: WikiPage) =>
      p.title.toLowerCase().includes(q) ||
      p.content.toLowerCase().includes(q);
    return tree
      .map((node) => {
        const childMatches = node.children.filter(match);
        if (match(node.page) || childMatches.length > 0) {
          return {
            page: node.page,
            children: match(node.page) ? node.children : childMatches,
          };
        }
        return null;
      })
      .filter(Boolean) as TreeNode[];
  }, [tree, searchQuery]);

  // Headings + prev/next for the selected page
  const headings = useMemo(
    () => (selectedPage ? extractHeadings(selectedPage.content) : []),
    [selectedPage]
  );
  const currentIndex = selectedPage
    ? flatOrder.findIndex((p) => p.id === selectedPage.id)
    : -1;
  const prevPage = currentIndex > 0 ? flatOrder[currentIndex - 1] : null;
  const nextPage =
    currentIndex >= 0 && currentIndex < flatOrder.length - 1
      ? flatOrder[currentIndex + 1]
      : null;

  // Breadcrumb: find the parent section of the selected page
  const parentSection = selectedPage?.parentId
    ? pages.find((p) => p.id === selectedPage.parentId) || null
    : null;

  // Scroll-spy for the TOC
  useEffect(() => {
    if (editing || !selectedPage || headings.length === 0) return;
    const root = scrollRef.current;
    if (!root) return;
    const els = Array.from(
      root.querySelectorAll<HTMLElement>("h2[id], h3[id]")
    );
    if (els.length === 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActiveSlug(visible[0].target.id);
      },
      { root, rootMargin: "0px 0px -70% 0px", threshold: 0 }
    );
    els.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [editing, selectedPage, headings.length]);

  // Reset scroll on page change
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    setActiveSlug(null);
  }, [selectedId]);

  const scrollToHeading = (slug: string) => {
    const root = scrollRef.current;
    if (!root) return;
    const el = root.querySelector<HTMLElement>(`#${CSS.escape(slug)}`);
    if (el) {
      root.scrollTo({ top: el.offsetTop - 16, behavior: "smooth" });
      setActiveSlug(slug);
    }
  };

  const handleCreate = async () => {
    if (!newTitle.trim()) return;
    const siblings = pages.filter((p) => p.parentId === newParentId);
    const page = await store.createWikiPage({
      projectId: null,
      title: newTitle.trim(),
      content: `# ${newTitle.trim()}\n\nStart writing here...`,
      parentId: newParentId,
      sortOrder: siblings.length,
      createdBy: "user",
      updatedBy: "user",
    });
    await loadPages();
    setSelectedId(page.id);
    setCreating(false);
    setNewTitle("");
    setNewParentId(null);
    setEditing(true);
    setEditTitle(page.title);
    setEditContent(page.content);
    setShowTrash(false);
  };

  const handleSave = async () => {
    if (!selectedPage) return;
    await store.updateWikiPage(selectedPage.id, {
      title: editTitle,
      content: editContent,
      updatedBy: "user",
    });
    await loadPages();
    setEditing(false);
  };

  const handleDelete = async (id: string) => {
    await store.deleteWikiPage(id);
    if (selectedId === id) {
      setSelectedId(null);
      setEditing(false);
    }
    setMenuOpenId(null);
    await loadPages();
  };

  const handleRestore = async (id: string) => {
    await store.restoreWikiPage(id);
    if (selectedId === id) setSelectedId(null);
    await loadPages();
  };

  const handlePermanentDelete = async (id: string) => {
    await store.permanentlyDeleteWikiPage(id);
    if (selectedId === id) setSelectedId(null);
    await loadPages();
  };

  const handleEmptyTrash = async () => {
    await store.emptyWikiTrash();
    setSelectedId(null);
    await loadPages();
  };

  const startEdit = () => {
    if (!selectedPage) return;
    setEditTitle(selectedPage.title);
    setEditContent(selectedPage.content);
    setEditing(true);
  };

  const openPage = useCallback(
    (id: string) => {
      setSelectedId(id);
      setEditing(false);
      setShowTrash(false);
    },
    [setSelectedId]
  );

  // Markdown renderers: anchor ids on headings + clickable [[wiki-links]]
  const mdComponents = useMemo(
    () => ({
      h2: ({ children }: { children?: React.ReactNode }) => (
        <h2 id={slugify(nodeText(children))}>{children}</h2>
      ),
      h3: ({ children }: { children?: React.ReactNode }) => (
        <h3 id={slugify(nodeText(children))}>{children}</h3>
      ),
      a: ({
        href,
        children,
      }: {
        href?: string;
        children?: React.ReactNode;
      }) => {
        if (href && href.startsWith("wiki:")) {
          const id = href.slice(5);
          return (
            <a
              href="#"
              onClick={(e) => {
                e.preventDefault();
                openPage(id);
              }}
            >
              {children}
            </a>
          );
        }
        return (
          <a href={href} target="_blank" rel="noreferrer">
            {children}
          </a>
        );
      },
      pre: ({ children }: { children?: React.ReactNode }) => {
        const codeEl = (Array.isArray(children) ? children[0] : children) as
          | { props?: { className?: string; children?: React.ReactNode } }
          | undefined;
        const className = codeEl?.props?.className ?? "";
        if (typeof className === "string" && className.includes("language-cards")) {
          return (
            <WikiCardGrid
              raw={nodeText(codeEl?.props?.children)}
              titleById={titleById}
              onOpen={openPage}
            />
          );
        }
        if (typeof className === "string" && className.includes("language-tags")) {
          return (
            <WikiTagRow
              raw={nodeText(codeEl?.props?.children)}
              titleById={titleById}
              onOpen={openPage}
            />
          );
        }
        return <pre>{children}</pre>;
      },
    }),
    [openPage, titleById]
  );

  const articleMarkdown = useMemo(
    () =>
      selectedPage ? linkifyWikilinks(selectedPage.content, titleById) : "",
    [selectedPage, titleById]
  );

  return (
    <div className="flex h-full">
      {/* ---- Sidebar ---- */}
      <div className="flex w-64 shrink-0 flex-col border-r border-border bg-surface-alt">
        {/* Home / title */}
        <button
          onClick={() => {
            setSelectedId(null);
            setShowTrash(false);
            setEditing(false);
          }}
          className="flex items-center gap-2 border-b border-border px-4 py-3 text-left transition-colors hover:bg-surface-hover"
        >
          <BookOpen className="h-4 w-4 text-hblue-500" />
          <span className="text-sm font-semibold text-foreground">
            {org.name} Docs
          </span>
        </button>

        {/* Search */}
        <div className="p-3">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
            <input
              type="text"
              placeholder="Search docs..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full rounded-md border border-border-light bg-surface py-1.5 pl-8 pr-3 text-xs text-foreground placeholder:text-muted focus:border-ring focus:outline-none"
            />
          </div>
        </div>

        {/* Section tree */}
        <nav className="flex-1 overflow-y-auto px-2 pb-3">
          {filteredTree.map((node) => (
            <SidebarSection
              key={node.page.id}
              node={node}
              selectedId={selectedId}
              showTrash={showTrash}
              defaultOpen={!!searchQuery || currentIndex >= 0}
              onSelect={openPage}
              menuOpenId={menuOpenId}
              onMenuToggle={(id) =>
                setMenuOpenId(menuOpenId === id ? null : id)
              }
              onDelete={handleDelete}
              menuRef={menuRef}
            />
          ))}

          {filteredTree.length === 0 && (
            <p className="px-2 py-4 text-center text-xs text-muted">
              {searchQuery ? "No pages match your search" : "No pages yet"}
            </p>
          )}
        </nav>

        {/* Bottom actions */}
        <div className="space-y-2 border-t border-border p-3">
          <button
            onClick={() => setCreating(true)}
            className="flex w-full items-center justify-center gap-1.5 rounded-md border border-border-light bg-surface py-1.5 text-xs font-medium text-muted transition-colors hover:bg-surface-alt hover:text-foreground"
          >
            <Plus className="h-3.5 w-3.5" />
            New Page
          </button>
          <button
            onClick={() => {
              setShowTrash(true);
              setSelectedId(null);
              setEditing(false);
            }}
            className={`flex w-full items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-colors ${
              showTrash
                ? "bg-surface text-foreground"
                : "text-muted hover:text-foreground"
            }`}
          >
            <Trash className="h-3.5 w-3.5" />
            Trash
            {trashedPages.length > 0 && (
              <span className="ml-0.5 rounded-full bg-danger/10 px-1.5 py-0.5 text-[10px] font-semibold text-danger">
                {trashedPages.length}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* ---- Main area ---- */}
      <div className="flex flex-1 overflow-hidden">
        {showTrash ? (
          <TrashView
            trashedPages={trashedPages}
            selectedTrashedPage={selectedTrashedPage}
            projectMap={projectMap}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onRestore={handleRestore}
            onPermanentDelete={handlePermanentDelete}
            onEmptyTrash={handleEmptyTrash}
            mdComponents={mdComponents}
          />
        ) : creating ? (
          <div className="flex flex-1 items-center justify-center">
            <div className="w-full max-w-md space-y-4 rounded-lg border border-border bg-surface p-6">
              <h2 className="text-lg font-semibold text-foreground">New Page</h2>
              <div>
                <label className="mb-1 block text-xs font-medium text-muted">
                  Title
                </label>
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Page title..."
                  className="w-full rounded-md border border-border bg-surface-alt px-3 py-2 text-sm text-foreground placeholder:text-muted focus:border-ring focus:outline-none"
                  autoFocus
                  onKeyDown={(e) => e.key === "Enter" && handleCreate()}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-muted">
                  Section
                </label>
                <select
                  value={newParentId || ""}
                  onChange={(e) => setNewParentId(e.target.value || null)}
                  className="w-full rounded-md border border-border bg-surface-alt px-3 py-2 text-sm text-foreground focus:border-ring focus:outline-none"
                >
                  <option value="">Top level (new section)</option>
                  {tree.map((node) => (
                    <option key={node.page.id} value={node.page.id}>
                      {node.page.title}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={handleCreate}
                  disabled={!newTitle.trim()}
                  className="hud-btn hud-btn--primary flex items-center gap-1 px-3 py-1.5 text-sm"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Create
                </button>
                <button
                  onClick={() => {
                    setCreating(false);
                    setNewTitle("");
                    setNewParentId(null);
                  }}
                  className="rounded-md px-3 py-1.5 text-sm font-medium text-muted hover:bg-surface-alt hover:text-foreground"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        ) : selectedPage ? (
          <>
            {/* Center column */}
            <div className="relative flex flex-1 flex-col overflow-hidden">
              {/* Header bar: breadcrumb + (save/cancel while editing) */}
              <div className="flex items-center justify-between border-b border-border-light px-8 py-2.5">
                <div className="flex items-center gap-1.5 text-xs text-muted">
                  <button
                    onClick={() => setSelectedId(null)}
                    className="hover:text-foreground"
                  >
                    Docs
                  </button>
                  {parentSection && (
                    <>
                      <ChevronRight className="h-3 w-3 text-muted/40" />
                      <button
                        onClick={() => openPage(parentSection.id)}
                        className="hover:text-foreground"
                      >
                        {parentSection.title}
                      </button>
                    </>
                  )}
                  <ChevronRight className="h-3 w-3 text-muted/40" />
                  <span className="font-medium text-foreground">
                    {selectedPage.title}
                  </span>
                </div>
                {editing && (
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={handleSave}
                      className="flex items-center gap-1 rounded-md bg-success px-3 py-1 text-xs font-medium text-white hover:bg-success/90"
                    >
                      <Save className="h-3 w-3" />
                      Save
                    </button>
                    <button
                      onClick={() => setEditing(false)}
                      className="rounded-md px-2 py-1 text-xs text-muted hover:bg-surface-alt hover:text-foreground"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>

              {/* Edit — pinned bottom-left of the page panel */}
              {!editing && (
                <button
                  onClick={startEdit}
                  className="absolute bottom-4 left-4 z-10 flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-medium text-muted shadow-sm transition-colors hover:bg-surface-alt hover:text-foreground"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Edit
                </button>
              )}

              {/* Content */}
              <div ref={scrollRef} className="flex-1 overflow-y-auto">
                {editing ? (
                  <div className="mx-auto flex h-full max-w-3xl flex-col px-12 py-6">
                    <div className="flex h-full flex-col overflow-hidden rounded-lg border border-border-light bg-surface">
                      <div className="border-b border-border-light px-5 py-3">
                        <input
                          type="text"
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          className="w-full bg-transparent text-lg font-semibold text-foreground focus:outline-none"
                          placeholder="Page title..."
                        />
                      </div>
                      <textarea
                        value={editContent}
                        onChange={(e) => setEditContent(e.target.value)}
                        className="flex-1 resize-none px-5 py-4 font-mono text-[13px] leading-relaxed text-foreground focus:outline-none"
                        placeholder="Write in Markdown..."
                      />
                    </div>
                  </div>
                ) : (
                  <div className="mx-auto max-w-3xl px-8 py-8">
                    <article className="wiki-content">
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        urlTransform={(u) => u}
                        components={mdComponents}
                      >
                        {articleMarkdown}
                      </ReactMarkdown>
                    </article>

                    {/* Prev / Next */}
                    {(prevPage || nextPage) && (
                      <div className="mt-12 grid grid-cols-2 gap-3 border-t border-border-light pt-6">
                        {prevPage ? (
                          <button
                            onClick={() => openPage(prevPage.id)}
                            className="group flex flex-col items-start rounded-lg border border-border-light bg-surface px-4 py-3 text-left transition-colors hover:border-hblue-300 hover:bg-surface-alt"
                          >
                            <span className="flex items-center gap-1 text-[10px] font-medium text-muted">
                              <ArrowLeft className="h-3 w-3" /> Previous
                            </span>
                            <span className="mt-0.5 text-sm font-medium text-foreground group-hover:text-hblue-600">
                              {prevPage.title}
                            </span>
                          </button>
                        ) : (
                          <div />
                        )}
                        {nextPage ? (
                          <button
                            onClick={() => openPage(nextPage.id)}
                            className="group flex flex-col items-end rounded-lg border border-border-light bg-surface px-4 py-3 text-right transition-colors hover:border-hblue-300 hover:bg-surface-alt"
                          >
                            <span className="flex items-center gap-1 text-[10px] font-medium text-muted">
                              Next <ArrowRight className="h-3 w-3" />
                            </span>
                            <span className="mt-0.5 text-sm font-medium text-foreground group-hover:text-hblue-600">
                              {nextPage.title}
                            </span>
                          </button>
                        ) : (
                          <div />
                        )}
                      </div>
                    )}

                    {/* Footer meta */}
                    <div className="mt-8 text-[10px] text-muted">
                      Last updated:{" "}
                      {new Date(selectedPage.updatedAt).toLocaleString()}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Right TOC */}
            {!editing && headings.length > 1 && (
              <aside className="hidden w-56 shrink-0 overflow-y-auto border-l border-border-light px-4 py-8 xl:block">
                <div className="mb-2 flex items-center gap-1.5 text-[10px] font-semibold text-muted">
                  <List className="h-3 w-3" />
                  On this page
                </div>
                <ul className="space-y-1 border-l border-border-light">
                  {headings.map((h, i) => (
                    <li key={`${h.slug}-${i}`}>
                      <button
                        onClick={() => scrollToHeading(h.slug)}
                        className={`-ml-px block border-l-2 py-0.5 text-left text-xs leading-snug transition-colors ${
                          h.depth === 3 ? "pl-5" : "pl-3"
                        } ${
                          activeSlug === h.slug
                            ? "border-hblue-500 font-medium text-hblue-600"
                            : "border-transparent text-muted hover:text-foreground"
                        }`}
                      >
                        {h.text}
                      </button>
                    </li>
                  ))}
                </ul>
              </aside>
            )}
          </>
        ) : (
          <DocsLanding tree={tree} onSelect={openPage} />
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Docs landing page
// ---------------------------------------------------------------------------

function DocsLanding({
  tree,
  onSelect,
}: {
  tree: TreeNode[];
  onSelect: (id: string) => void;
}) {
  const org = readOrgConfig();
  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-4xl px-8 py-12">
        <div className="mb-10">
          <div className="mb-2 flex items-center gap-2 text-[11px] font-semibold text-hblue-500">
            <BookOpen className="h-3.5 w-3.5" />
            {org.name}
          </div>
          <h1 className="font-heading text-3xl font-semibold lowercase text-foreground">
            organization docs
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted">
            The single source of truth for how {org.name} works: who we are, what
            we do, our brand, programs, tools, and operations. Written for the
            team and for AI agents answering questions about the org.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {tree.map((node) => (
            <div
              key={node.page.id}
              className="rounded-lg border border-border-light bg-surface p-4"
            >
              <button
                onClick={() => onSelect(node.page.id)}
                className="flex items-center gap-2 text-left"
              >
                <span className="font-heading text-base font-semibold lowercase text-foreground hover:text-hblue-600">
                  {node.page.title}
                </span>
              </button>
              {node.children.length > 0 && (
                <ul className="mt-2 space-y-1">
                  {node.children.slice(0, 6).map((c) => (
                    <li key={c.id}>
                      <button
                        onClick={() => onSelect(c.id)}
                        className="flex items-center gap-1.5 text-xs text-muted hover:text-hblue-600"
                      >
                        <ChevronRight className="h-3 w-3 text-muted/40" />
                        {c.title}
                      </button>
                    </li>
                  ))}
                  {node.children.length > 6 && (
                    <li className="pl-4 text-[11px] text-muted/70">
                      +{node.children.length - 6} more
                    </li>
                  )}
                </ul>
              )}
            </div>
          ))}
        </div>

        {tree.length === 0 && (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <Home className="mb-3 h-12 w-12 text-muted/20" />
            <p className="text-sm text-muted">
              No pages yet. Create one to get started.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sidebar section (collapsible group with children)
// ---------------------------------------------------------------------------

function SidebarSection({
  node,
  selectedId,
  showTrash,
  defaultOpen,
  onSelect,
  menuOpenId,
  onMenuToggle,
  onDelete,
  menuRef,
}: {
  node: TreeNode;
  selectedId: string | null;
  showTrash: boolean;
  defaultOpen: boolean;
  onSelect: (id: string) => void;
  menuOpenId: string | null;
  onMenuToggle: (id: string) => void;
  onDelete: (id: string) => void;
  menuRef: React.RefObject<HTMLDivElement | null>;
}) {
  const hasChildren = node.children.length > 0;
  const containsSelected =
    selectedId === node.page.id ||
    node.children.some((c) => c.id === selectedId);
  const [open, setOpen] = useState(defaultOpen || containsSelected);

  useEffect(() => {
    if (containsSelected) setOpen(true);
  }, [containsSelected]);

  // Childless top-level page = plain link
  if (!hasChildren) {
    return (
      <div className="mb-0.5">
        <SidebarItem
          page={node.page}
          selected={selectedId === node.page.id && !showTrash}
          bold
          onSelect={() => onSelect(node.page.id)}
          menuOpen={menuOpenId === node.page.id}
          onMenuToggle={() => onMenuToggle(node.page.id)}
          onDelete={() => onDelete(node.page.id)}
          menuRef={menuOpenId === node.page.id ? menuRef : undefined}
        />
      </div>
    );
  }

  return (
    <div className="mb-1">
      <div className="flex items-center">
        <button
          onClick={() => setOpen(!open)}
          className="flex flex-1 items-center gap-1.5 rounded-md px-2 py-1.5 text-[10px] font-semibold text-hblue-600 hover:text-hblue-700"
        >
          <ChevronRight
            className={`h-3 w-3 transition-transform ${open ? "rotate-90" : ""}`}
          />
          <span className="truncate">{node.page.title}</span>
        </button>
      </div>
      {open && (
        <div className="ml-2 border-l border-border-light pl-1">
          {/* Section overview link */}
          <SidebarItem
            page={node.page}
            label="Overview"
            selected={selectedId === node.page.id && !showTrash}
            onSelect={() => onSelect(node.page.id)}
            menuOpen={menuOpenId === node.page.id}
            onMenuToggle={() => onMenuToggle(node.page.id)}
            onDelete={() => onDelete(node.page.id)}
            menuRef={menuOpenId === node.page.id ? menuRef : undefined}
          />
          {node.children.map((child) => (
            <SidebarItem
              key={child.id}
              page={child}
              selected={selectedId === child.id && !showTrash}
              onSelect={() => onSelect(child.id)}
              menuOpen={menuOpenId === child.id}
              onMenuToggle={() => onMenuToggle(child.id)}
              onDelete={() => onDelete(child.id)}
              menuRef={menuOpenId === child.id ? menuRef : undefined}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sidebar page item
// ---------------------------------------------------------------------------

function SidebarItem({
  page,
  label,
  selected,
  bold,
  onSelect,
  menuOpen,
  onMenuToggle,
  onDelete,
  menuRef,
}: {
  page: WikiPage;
  label?: string;
  selected: boolean;
  bold?: boolean;
  onSelect: () => void;
  menuOpen: boolean;
  onMenuToggle: () => void;
  onDelete: () => void;
  menuRef?: React.RefObject<HTMLDivElement | null>;
}) {
  return (
    <div className="group relative">
      <button
        onClick={onSelect}
        className={`flex w-full items-center gap-2 rounded-md px-3 py-1.5 text-left text-xs transition-colors ${
          selected
            ? "bg-hblue-50 font-medium text-hblue-700"
            : `text-foreground/80 hover:bg-surface ${bold ? "font-medium" : ""}`
        }`}
      >
        <FileText
          className={`h-3.5 w-3.5 shrink-0 ${
            selected ? "text-hblue-500" : "text-muted/40"
          }`}
        />
        <span className="truncate">{label ?? page.title}</span>
      </button>

      <button
        onClick={(e) => {
          e.stopPropagation();
          onMenuToggle();
        }}
        className={`absolute right-1 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted/40 transition-opacity hover:bg-surface hover:text-foreground ${
          menuOpen ? "opacity-100" : "opacity-0 group-hover:opacity-100"
        }`}
      >
        <MoreHorizontal className="h-3.5 w-3.5" />
      </button>

      {menuOpen && (
        <div
          ref={menuRef}
          className="absolute right-0 top-full z-20 mt-0.5 w-36 rounded-md border border-border bg-surface py-1 shadow-lg"
        >
          <button
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-danger hover:bg-danger-light"
          >
            <Trash2 className="h-3 w-3" />
            Move to Trash
          </button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Trash view
// ---------------------------------------------------------------------------

function TrashView({
  trashedPages,
  selectedTrashedPage,
  projectMap,
  selectedId,
  onSelect,
  onRestore,
  onPermanentDelete,
  onEmptyTrash,
  mdComponents,
}: {
  trashedPages: WikiPage[];
  selectedTrashedPage: WikiPage | null;
  projectMap: Map<string, PMProject>;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onRestore: (id: string) => void;
  onPermanentDelete: (id: string) => void;
  onEmptyTrash: () => void;
  mdComponents: Record<string, unknown>;
}) {
  return (
    <div className="flex flex-1 flex-col">
      <div className="flex items-center justify-between border-b border-border-light px-8 py-3">
        <div className="flex items-center gap-2">
          <Trash className="h-4 w-4 text-muted" />
          <h2 className="text-sm font-semibold text-foreground">Trash</h2>
          <span className="text-xs text-muted">
            {trashedPages.length} page{trashedPages.length !== 1 ? "s" : ""}
          </span>
        </div>
        {trashedPages.length > 0 && (
          <button
            onClick={onEmptyTrash}
            className="flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium text-danger hover:bg-danger-light"
          >
            <Trash2 className="h-3 w-3" />
            Empty Trash
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto">
        {trashedPages.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center py-20 text-center">
            <Trash className="mb-3 h-10 w-10 text-muted/20" />
            <p className="text-sm text-muted">Trash is empty</p>
          </div>
        ) : (
          <div className="divide-y divide-border-light">
            {trashedPages.map((page) => {
              const proj = page.projectId
                ? projectMap.get(page.projectId)
                : null;
              return (
                <div
                  key={page.id}
                  className={`flex items-center justify-between px-8 py-3 transition-colors ${
                    selectedId === page.id
                      ? "bg-surface-alt"
                      : "hover:bg-surface-alt/50"
                  }`}
                >
                  <button
                    onClick={() => onSelect(page.id)}
                    className="flex flex-1 items-center gap-3 text-left"
                  >
                    <FileText className="h-4 w-4 shrink-0 text-muted/40" />
                    <div>
                      <div className="text-sm font-medium text-foreground">
                        {page.title}
                      </div>
                      <div className="flex items-center gap-2 text-[10px] text-muted">
                        {proj && (
                          <span
                            className="rounded px-1 py-0.5 font-semibold"
                            style={{
                              backgroundColor: proj.color + "15",
                              color: proj.color,
                            }}
                          >
                            {proj.name}
                          </span>
                        )}
                        <span>
                          Deleted{" "}
                          {page.deletedAt
                            ? new Date(page.deletedAt).toLocaleDateString()
                            : ""}
                        </span>
                      </div>
                    </div>
                  </button>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => onRestore(page.id)}
                      className="flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-muted hover:bg-surface hover:text-foreground"
                      title="Restore page"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Restore
                    </button>
                    <button
                      onClick={() => onPermanentDelete(page.id)}
                      className="flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-muted hover:bg-danger-light hover:text-danger"
                      title="Delete permanently"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {selectedTrashedPage && (
          <div className="border-t border-border-light">
            <div className="flex items-center gap-2 border-b border-border-light bg-amber-50/50 px-8 py-2">
              <Trash className="h-3.5 w-3.5 text-amber-600" />
              <span className="text-xs font-medium text-amber-700">
                This page is in the trash
              </span>
              <button
                onClick={() => onRestore(selectedTrashedPage.id)}
                className="ml-auto flex items-center gap-1 rounded-md bg-surface px-2.5 py-1 text-xs font-medium text-foreground hover:bg-surface-alt"
              >
                <RotateCcw className="h-3 w-3" />
                Restore
              </button>
            </div>
            <article className="wiki-content mx-auto max-w-3xl px-8 py-6 opacity-60">
              <ReactMarkdown remarkPlugins={[remarkGfm]} components={mdComponents}>
                {selectedTrashedPage.content}
              </ReactMarkdown>
            </article>
          </div>
        )}
      </div>
    </div>
  );
}
