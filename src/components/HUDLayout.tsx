"use client";

import { useState, useCallback, useEffect } from "react";
import {
  LogOut,
  GitPullRequest,
  History,
  LayoutDashboard,
  Globe,
  Kanban,
  Newspaper,
  BarChart3,
  Users,
  StickyNote,
  Menu,
  FileText,
  Plus,
  PenTool,
  Landmark,
  FileSpreadsheet,
  ReceiptText,
  ShieldCheck,
  Star,
} from "lucide-react";
import Logo from "./Logo";
import ConversationList from "./ConversationList";
import WidgetGrid from "./dashboard/WidgetGrid";
import StagingView from "./StagingView";
import ReviewView from "./ReviewView";
import WorkspaceView from "./WorkspaceView";
import NewsletterView from "./NewsletterView";
import AnalyticsView from "./AnalyticsView";
import CRMView from "./CRMView";
import NotesView from "./NotesView";
import WikiStandalone from "./WikiStandalone";
import WhiteboardView from "./WhiteboardView";
import AdminView from "./AdminView";
import BudgetView from "./BudgetView";
import FinancialsView from "./FinancialsView";
import ReceiptsView from "./ReceiptsView";
import SetupWizardView from "./SetupWizardView";
import SuggestionToast from "./SuggestionToast";
import AvatarPicker from "./AvatarPicker";
import SetupCard from "./SetupCard";
import { missingKeysForView } from "@/lib/view-requirements";
import { readOrgConfig } from "@/lib/org-config";
import { Toaster } from "sonner";
import { ThemeSwitcher } from "@/components/kibo-ui/theme-switcher";
import { handleSignOut } from "./sign-out-action";
import { useConversations } from "@/hooks/useConversations";
import { useTheme } from "@/hooks/useTheme";
import { hasUnsavedChanges, confirmDiscardUnsaved } from "@/lib/unsaved";
import { memberAvatar, type AvatarSubject } from "@/lib/avatar";
import { refreshMemberAvatars } from "@/hooks/useMemberAvatars";
import * as store from "@/lib/pm-client";
import type { ChatMessage } from "@/types";

interface HUDLayoutProps {
  user: {
    name?: string | null;
    email?: string | null;
    image?: string | null;
  };
  /** Per-user access from hud_users - controls which views render at all. */
  access: {
    role: "admin" | "member";
    allowedViews: ViewMode[];
    /** subset of allowedViews the user may edit; the rest are view-only. */
    editableViews: ViewMode[];
  };
}

import type { ViewMode } from "@/types/views";
import { AccessProvider } from "@/lib/access-context";

// Single source of truth for the navigable views - used by both the desktop
// left sidebar and the mobile top-bar selector overlay.
const NAV_ITEMS: { id: ViewMode; icon: typeof LayoutDashboard; label: string; desc: string }[] = [
  { id: "dashboard", icon: LayoutDashboard, label: "Dashboard", desc: "Widgets & overview" },
  { id: "workspace", icon: Kanban, label: "Gantt", desc: "Tasks & timeline" },
  { id: "wiki", icon: FileText, label: "Wiki", desc: "Team knowledge" },
  { id: "notes", icon: StickyNote, label: "Notes", desc: "Meeting notes" },
  { id: "newsletter", icon: Newspaper, label: "Newsletter Queue", desc: "Items for the next issue" },
  { id: "analytics", icon: BarChart3, label: "Analytics", desc: "Site analytics" },
  { id: "crm", icon: Users, label: "Contacts", desc: "People & orgs" },
  { id: "budget", icon: Landmark, label: "Budget", desc: "Financial overview" },
  { id: "financials", icon: FileSpreadsheet, label: "Paperwork", desc: "Printable statements" },
  { id: "receipts", icon: ReceiptText, label: "Receipts", desc: "Match receipts to budget" },
  { id: "whiteboard", icon: PenTool, label: "Whiteboard", desc: "Collaborative boards" },
  { id: "staging", icon: Globe, label: "Website", desc: "Edit live site" },
  { id: "review", icon: GitPullRequest, label: "Review", desc: "Pull requests" },
  { id: "setup", icon: Star, label: "Setup Wizard", desc: "Configure your workspace" },
  { id: "admin", icon: ShieldCheck, label: "Admin", desc: "Users & access" },
];

// Grouping for the desktop sidebar (ids reference NAV_ITEMS).
const NAV_GROUPS: { label: string | null; ids: ViewMode[] }[] = [
  { label: null, ids: ["dashboard"] },
  { label: "Workspace", ids: ["workspace", "notes", "whiteboard", "crm"] },
  { label: "Marketing", ids: ["newsletter", "analytics"] },
  { label: "Knowledge", ids: ["wiki"] },
  { label: "Finance", ids: ["budget", "financials", "receipts"] },
  { label: "Site", ids: ["staging", "review"] },
  { label: "Admin", ids: ["setup", "admin"] },
];

function viewLabel(mode: ViewMode): string {
  if (mode === "workspace") return "Gantt";
  if (mode === "staging") return "Website";
  const item = NAV_ITEMS.find((n) => n.id === mode);
  return item ? item.label : mode.charAt(0).toUpperCase() + mode.slice(1);
}

export default function HUDLayout({ user, access }: HUDLayoutProps) {
  const org = readOrgConfig();
  const isAdmin = access.role === "admin";
  // No view is implicit (not even Dashboard) - land on the first view this
  // user has access to, in sidebar order. Admins land on Dashboard.
  const [viewMode, setViewModeState] = useState<ViewMode>(() => {
    if (access.role === "admin") return "dashboard";
    const first = NAV_ITEMS.find(
      (n) => n.id !== "admin" && access.allowedViews.includes(n.id)
    );
    return first ? first.id : "dashboard";
  });

  // This user's own member row, for the avatar they picked. Until it arrives
  // (or if they have no row yet) the session alone renders the default look,
  // which is what the header showed before avatars were choosable.
  const [me, setMe] = useState<AvatarSubject>({ email: user.email, name: user.name });
  const [avatarPickerOpen, setAvatarPickerOpen] = useState(false);
  // Bumped after saving a new color, to pull the row back down.
  const [meVersion, setMeVersion] = useState(0);

  useEffect(() => {
    const email = user.email;
    if (!email) return;
    let cancelled = false;
    store
      .listMembers()
      .then((members) => {
        if (cancelled) return;
        const row = members.find((m) => m.email.toLowerCase() === email.toLowerCase());
        if (row) setMe(row);
      })
      // The header is not worth an error state - the default avatar stands in.
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [user.email, meVersion]);

  // Which integrations are configured, so a tab that needs one can show a setup
  // prompt instead of an error. Null until loaded (we don't gate before then).
  const [configured, setConfigured] = useState<Record<string, boolean> | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/config-status")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { configured?: Record<string, boolean> } | null) => {
        if (!cancelled && data?.configured) setConfigured(data.configured);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const [setupWizardComplete, setSetupWizardComplete] = useState(!isAdmin);
  useEffect(() => {
    if (!isAdmin) return;
    let cancelled = false;
    fetch("/api/admin/setup-wizard")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { completed?: boolean } | null) => {
        if (!cancelled && typeof data?.completed === "boolean") {
          setSetupWizardComplete(data.completed);
          if (data.completed) {
            setViewModeState((current) => (current === "setup" ? "admin" : current));
            if (localStorage.getItem("hud-view") === "setup") {
              localStorage.setItem("hud-view", "admin");
            }
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isAdmin]);

  const canView = useCallback(
    (mode: ViewMode) => {
      if (mode === "setup") return isAdmin && !setupWizardComplete;
      if (isAdmin) return true;
      if (mode === "admin") return false;
      return access.allowedViews.includes(mode);
    },
    [isAdmin, access.allowedViews, setupWizardComplete]
  );

  // Nav filtered to this user's allowed views (empty groups collapse away).
  const navItems = NAV_ITEMS.filter((n) => canView(n.id));
  const navGroups = NAV_GROUPS.map((g) => ({ ...g, ids: g.ids.filter(canView) })).filter(
    (g) => g.ids.length > 0
  );

  // Restore saved view after hydration to avoid server/client mismatch
  useEffect(() => {
    const saved = localStorage.getItem("hud-view");
    if (saved && canView(saved as ViewMode)) {
      setViewModeState(saved as ViewMode);
    }
  }, [canView]);

  const setViewMode = useCallback((mode: ViewMode) => {
    if (!canView(mode)) return;
    // A CRM/Contacts form has unsaved input - switching views would silently
    // discard it.
    if (hasUnsavedChanges() && !confirmDiscardUnsaved()) return;
    setViewModeState(mode);
    localStorage.setItem("hud-view", mode);
  }, [canView]);
  const { mode: themeMode, setMode: setThemeMode } = useTheme();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [widgetPickerOpen, setWidgetPickerOpen] = useState(false);

  // Count of open PRs so we can show a subtle teal dot next to "Review" when
  // something is waiting. Polled in the background; failures are ignored.
  const [reviewCount, setReviewCount] = useState(0);
  useEffect(() => {
    let cancelled = false;
    const check = async () => {
      try {
        const res = await fetch("/api/pr");
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled && Array.isArray(data)) setReviewCount(data.length);
      } catch {
        // ignore - the dot just won't show
      }
    };
    check();
    const interval = setInterval(check, 60000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  const {
    conversations,
    activeConversation,
    activeId,
    newConversation,
    saveMessages,
    switchConversation,
    deleteConversation,
  } = useConversations();

  const handleMessagesChange = useCallback(
    (messages: ChatMessage[]) => {
      saveMessages(messages);
    },
    [saveMessages]
  );

  const handleNewChat = useCallback(() => {
    newConversation();
    setHistoryOpen(false);
  }, [newConversation]);

  // Resolve a preview path from an edited file path. Mirrors the logic
  // in StagingView's handleFileChange so the path can be set BEFORE
  // StagingView mounts (otherwise the iframe loads "/" by default).
  const resolvePreviewPath = useCallback((files?: { path: string; action: string }[]): string | null => {
    if (!files || files.length === 0) return null;
    for (const file of files) {
      const p = file.path;
      const contentMatch = p.match(
        /^site\/src\/content\/(writing|podcasts|videos|resources|conference)\/(.+)\.md$/
      );
      if (contentMatch) {
        const [, collection, slug] = contentMatch;
        const prefix = collection === "podcasts" ? "podcast" : collection;
        return `/${prefix}/${slug}/`;
      }
      const pageMatch = p.match(/^site\/src\/pages\/(.+)\.astro$/);
      if (pageMatch) {
        const pagePath = pageMatch[1].replace(/(?:^|\/)index$/, "");
        if (!pagePath.includes("[")) {
          return pagePath ? `/${pagePath}/` : "/";
        }
      }
    }
    return null;
  }, []);

  // Path to hand to StagingView when we switch into it from a chat-driven edit.
  const [pendingPreviewPath, setPendingPreviewPath] = useState<string | null>(null);

  // When a file change is made from chat, save messages first, compute the
  // preview path from the edited file, then switch to staging.
  const handleFileChanged = useCallback(
    (
      info: { title: string; files?: { path: string; action: string }[] },
      currentMessages: ChatMessage[]
    ) => {
      // Save messages synchronously before switching views -
      // this ensures the conversation exists and has the latest messages
      // so StagingView's Chat component can pick them up.
      saveMessages(currentMessages);
      const path = resolvePreviewPath(info.files);
      if (path) setPendingPreviewPath(path);
      setViewMode("staging");
    },
    [saveMessages, resolvePreviewPath, setViewMode]
  );

  // -------------------------------------------------------------------------
  // Top bar (shared between dashboard and staging views)
  // -------------------------------------------------------------------------

  const topBar = (actions?: React.ReactNode) => (
    <header className="relative flex h-14 shrink-0 items-center justify-between border-b-2 border-border-strong bg-surface px-2 sm:px-4">
      <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
        <button
          onClick={() => setHistoryOpen(!historyOpen)}
          className={`rounded-lg p-1.5 transition-colors ${
            historyOpen
              ? "bg-hblue-50 text-hblue-600"
              : "text-muted hover:bg-surface-alt hover:text-foreground"
          }`}
          title="Conversation history"
        >
          <History className="h-[18px] w-[18px]" />
        </button>

        <div className="mx-1 h-5 w-px bg-border sm:mx-2" />

        {/* Desktop: current view title (navigation lives in the left sidebar) */}
        <h1 className="hidden text-base font-bold tracking-tight text-foreground md:block">
          {viewLabel(viewMode)}
        </h1>

        {/* Mobile: brand + selector overlay (the sidebar is hidden below md) */}
        <div className="flex min-w-0 items-center gap-1.5 md:hidden">
          <Logo className="h-5 w-5 shrink-0 text-foreground" />
          <h1 className="hidden shrink-0 text-base font-bold tracking-tight text-foreground min-[430px]:block">{org.name}</h1>
          <button
            onClick={() => setNavOpen(!navOpen)}
            className={`ml-1 flex min-w-0 max-w-32 items-center gap-1.5 rounded-lg border border-border-light px-2.5 py-1.5 text-xs font-medium transition-colors ${
              navOpen
                ? "bg-hblue-50 text-hblue-600 border-hblue-200"
                : "bg-surface-alt text-foreground hover:bg-surface-hover"
            }`}
          >
            <Menu className="h-3.5 w-3.5" />
            <span className="truncate capitalize">{viewLabel(viewMode)}</span>
          </button>

          {/* Nav grid overlay */}
          {navOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setNavOpen(false)} />
              <div className="fixed inset-x-2 top-14 z-50 max-h-[calc(100dvh-4rem)] overflow-y-auto rounded-xl border-2 border-border-strong bg-surface p-2 shadow-lg">
                <div className="grid grid-cols-3 gap-1">
                  {navItems.map(({ id, icon: Icon, label, desc }) => (
                    <button
                      key={id}
                      onClick={() => { setViewMode(id); setNavOpen(false); }}
                      className={`relative flex flex-col items-center gap-1 rounded-lg px-2 py-3 text-center transition-colors ${
                        viewMode === id
                          ? "bg-hblue-50 text-hblue-600 ring-1 ring-hblue-200"
                          : "text-foreground hover:bg-surface-alt"
                      }`}
                    >
                      {id === "review" && reviewCount > 0 && (
                        <span
                          className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-hblue-500"
                          title={`${reviewCount} pull request${reviewCount === 1 ? "" : "s"} awaiting review`}
                        />
                      )}
                      <Icon className={`h-5 w-5 ${viewMode === id ? "text-hblue-500" : "text-muted"}`} />
                      <span className="text-[11px] font-semibold">{label}</span>
                      <span className="text-[9px] text-muted">{desc}</span>
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1 sm:gap-2">
        {actions}
        <ThemeSwitcher value={themeMode} onChange={setThemeMode} />

        <button
          type="button"
          onClick={() => setAvatarPickerOpen(true)}
          title="Change your avatar"
          className="flex items-center gap-2 rounded-lg bg-surface-alt px-2.5 py-1.5 transition-colors hover:bg-surface-raised"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={memberAvatar(me, 48)} alt="" className="h-6 w-6 rounded-full" />
          <span className="hidden text-sm font-medium text-foreground sm:inline">
            {user.name || user.email}
          </span>
        </button>
        <form action={handleSignOut}>
          <button
            type="submit"
            className="rounded-lg p-1.5 text-muted transition-colors hover:bg-surface-alt hover:text-foreground"
            title="Sign out"
          >
            <LogOut className="h-[18px] w-[18px]" />
          </button>
        </form>
      </div>
    </header>
  );

  // -------------------------------------------------------------------------
  // Desktop left navigation sidebar (replaces the top-bar selector ≥ md;
  // the top-bar Menu selector stays for mobile).
  // -------------------------------------------------------------------------

  const navSidebar = (
    <aside className="hidden w-52 shrink-0 flex-col border-r-2 border-border-strong bg-surface md:flex">
      <div className="flex h-14 shrink-0 items-center gap-2 border-b-2 border-border-strong px-4">
        <Logo className="h-6 w-6 shrink-0 text-foreground" />
        <h1 className="text-base font-bold tracking-tight text-foreground">{org.name}</h1>
      </div>
      <nav className="flex-1 space-y-4 overflow-y-auto px-3 py-4">
        {navGroups.map((group) => (
          <div key={group.label ?? "main"}>
            {group.label && (
              <div className="px-2 pb-1.5 text-[10px] font-semibold text-muted/60">{group.label}</div>
            )}
            <div className="space-y-0.5">
              {group.ids.map((id) => {
                const item = NAV_ITEMS.find((n) => n.id === id);
                if (!item) return null;
                const Icon = item.icon;
                const active = viewMode === id;
                return (
                  <button
                    key={id}
                    onClick={() => setViewMode(id)}
                    title={item.desc}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors ${
                      active ? "bg-hblue-50 text-hblue-600" : "text-foreground/80 hover:bg-surface-alt"
                    }`}
                  >
                    <Icon className={`h-[18px] w-[18px] shrink-0 ${active ? "text-hblue-500" : "text-muted"}`} />
                    {item.label}
                    {id === "review" && reviewCount > 0 && (
                      <span
                        className="ml-auto h-2 w-2 shrink-0 rounded-full bg-hblue-500"
                        title={`${reviewCount} pull request${reviewCount === 1 ? "" : "s"} awaiting review`}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>
    </aside>
  );

  // -------------------------------------------------------------------------
  // Shared layout shell for most views
  // -------------------------------------------------------------------------

  const viewShell = (content: React.ReactNode, actions?: React.ReactNode) => (
    <div className="relative flex h-dvh bg-background">
      {historyOpen && (
        <>
          <div
            className="fixed inset-0 z-40 bg-neutral-900/40 backdrop-blur-sm"
            onClick={() => setHistoryOpen(false)}
          />
          <aside className="fixed inset-y-0 left-0 z-50 flex w-72 flex-col border-r-2 border-border-strong bg-surface">
            <ConversationList
              conversations={conversations}
              activeId={activeId}
              onSelect={(id) => {
                switchConversation(id);
                setHistoryOpen(false);
              }}
              onNew={handleNewChat}
              onDelete={deleteConversation}
              onClose={() => setHistoryOpen(false)}
            />
          </aside>
        </>
      )}
      {navSidebar}
      <div className="flex min-w-0 flex-1 flex-col">
        {topBar(actions)}
        <div className="flex-1 overflow-hidden">
          <AccessProvider value={access}>{content}</AccessProvider>
        </div>
      </div>
      {avatarPickerOpen && (
        <AvatarPicker
          seed={user.email || user.name || "user"}
          name={user.name || user.email || "You"}
          variant={me.avatarVariant || 0}
          shapeColor={me.avatarShapeColor || ""}
          color={me.avatarColor || ""}
          onSave={async (choice) => {
            await store.setMemberAvatar(choice);
            // The header reads its own row and everything else reads the
            // shared member map, so both are refreshed here. Other people's
            // open tabs pick it up on their next read of the member list -
            // a face is not worth a socket of its own.
            setMeVersion((v) => v + 1);
            refreshMemberAvatars();
          }}
          onClose={() => setAvatarPickerOpen(false)}
        />
      )}
      <SuggestionToast />
      <Toaster position="bottom-center" richColors closeButton />
    </div>
  );

  // Approved user with zero tabs granted - nothing to show yet.
  if (!isAdmin && navItems.length === 0) {
    return (
      <div className="flex h-dvh items-center justify-center bg-background p-6">
        <div className="hud-card w-full max-w-sm p-8 text-center">
          <h1 className="text-lg font-bold text-foreground">{org.name}</h1>
          <p className="mt-3 text-sm text-muted">
            Your account is approved, but no tabs have been enabled for it yet.
            Ask an admin to grant you access to some, then reload.
          </p>
          <form action={handleSignOut} className="mt-6">
            <button type="submit" className="hud-btn hud-btn--secondary px-4 py-2 text-sm">
              Sign out
            </button>
          </form>
        </div>
      </div>
    );
  }

  // Gate a tab that needs an unconfigured integration behind a setup prompt.
  // Before config-status loads (configured === null) we render the tab as-is
  // to avoid a flash; once loaded, a tab with missing keys shows SetupCard.
  const gated = (view: ViewMode, node: React.ReactNode): React.ReactNode => {
    if (!configured) return node;
    const missing = missingKeysForView(view, configured);
    if (missing.length === 0) return node;
    return (
      <SetupCard
        view={view}
        label={viewLabel(view)}
        missingKeys={missing}
        isAdmin={isAdmin}
        onOpenAdmin={() => setViewMode("admin")}
      />
    );
  };

  if (viewMode === "review") return viewShell(gated("review", <ReviewView />));
  if (viewMode === "wiki") return viewShell(<WikiStandalone />);
  if (viewMode === "notes") return viewShell(<NotesView user={{ name: user.name || "", email: user.email || "" }} />);
  if (viewMode === "crm") return viewShell(<CRMView />);
  if (viewMode === "analytics") return viewShell(gated("analytics", <AnalyticsView />));
  if (viewMode === "newsletter") return viewShell(<NewsletterView user={{ name: user.name || "", email: user.email || "" }} />);
  if (viewMode === "workspace") return viewShell(<WorkspaceView user={{ name: user.name || "", email: user.email || "", image: user.image || undefined }} />);
  if (viewMode === "whiteboard") return viewShell(<WhiteboardView user={{ name: user.name || "", email: user.email || "" }} />);
  if (viewMode === "budget") return viewShell(gated("budget", <BudgetView isAdmin={isAdmin} />));
  if (viewMode === "financials") return viewShell(gated("financials", <FinancialsView />));
  if (viewMode === "receipts") return viewShell(gated("receipts", <ReceiptsView />));
  if (viewMode === "setup") {
    return viewShell(
      <SetupWizardView
        onFinalized={() => {
          setSetupWizardComplete(true);
          setViewMode("admin");
        }}
      />
    );
  }
  if (viewMode === "admin") return viewShell(<AdminView selfEmail={user.email || ""} />);

  // Staging has its own internal chat - no sidebar chat
  if (viewMode === "staging") {
    return viewShell(
      gated(
        "staging",
        <StagingView
          key={activeId || "staging-new"}
          initialMessages={activeConversation?.messages}
          onMessagesChange={handleMessagesChange}
          activeId={activeId}
          initialPreviewPath={pendingPreviewPath}
          onPreviewPathConsumed={() => setPendingPreviewPath(null)}
        />
      )
    );
  }

  // -------------------------------------------------------------------------
  // Dashboard mode: widget grid (default)
  // -------------------------------------------------------------------------

  const addWidgetButton = (
    <button
      onClick={() => setWidgetPickerOpen(true)}
      className="flex items-center gap-1.5 rounded-lg border border-border-light px-2.5 py-1.5 text-xs font-medium text-muted transition-colors hover:bg-surface-alt hover:text-foreground"
      title="Add Widget"
    >
      <Plus className="h-3.5 w-3.5" />
      <span className="hidden sm:inline">Add Widget</span>
    </button>
  );

  return viewShell(
    <WidgetGrid
      pickerOpen={widgetPickerOpen}
      setPickerOpen={setWidgetPickerOpen}
      context={{
        onNavigate: setViewMode,
        userEmail: user.email || undefined,
        activeConversation,
        onMessagesChange: handleMessagesChange,
        onFileChanged: handleFileChanged,
        activeId,
      }}
    />,
    addWidgetButton
  );
}
