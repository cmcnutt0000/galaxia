"use client";

import { Loader2, CheckCircle2, XCircle, Wrench, ExternalLink } from "lucide-react";
import type { ToolCallResult } from "@/types";
import type { ViewMode } from "@/types/views";

const TOOL_LABELS: Record<string, string> = {
  site_create_content: "Create content",
  pd_create_content: "Create PD content",
  github_list_open_prs: "List PRs",
  github_get_pr_diff: "PR diff",
  github_merge_pr: "Merge PR",
  pm_list_projects: "List projects",
  pm_list_tasks: "List tasks",
  pm_create_task: "Create task",
  pm_update_task: "Update task",
  pm_delete_task: "Delete task",
  pm_search_tasks: "Search tasks",
  pm_list_wiki_pages: "List wiki pages",
  pm_create_wiki_page: "Create wiki page",
  pm_update_wiki_page: "Update wiki page",
  site_read_file: "Read file",
  site_list_content: "List content",
  site_edit_files: "Edit files",
  newsletter_list: "List newsletters",
  newsletter_get: "Get newsletter",
  newsletter_add_section: "Add section",
  calendar_list_events: "List events",
  calendar_search_events: "Search events",
  calendar_create_event: "Create event",
  calendar_update_event: "Update event",
  calendar_delete_event: "Delete event",
};

/** Map write-operation tool names to Galaxia view they modify */
const TOOL_NAV: Record<string, ViewMode> = {
  pm_create_task: "workspace",
  pm_update_task: "workspace",
  pm_delete_task: "workspace",
  pm_create_wiki_page: "wiki",
  pm_update_wiki_page: "wiki",
  newsletter_add_section: "newsletter",
  calendar_create_event: "dashboard",
  calendar_update_event: "dashboard",
  calendar_delete_event: "dashboard",
  site_edit_files: "staging",
  site_create_content: "staging",
  pd_create_content: "staging",
  github_merge_pr: "review",
};

interface ToolCallCardProps {
  tool: ToolCallResult;
  onNavigate?: (view: ViewMode) => void;
}

export default function ToolCallCard({ tool, onNavigate }: ToolCallCardProps) {
  const label = TOOL_LABELS[tool.name] || tool.name;
  const navTarget = TOOL_NAV[tool.name];
  const showLink = tool.status === "success" && navTarget && onNavigate;

  return (
    <div className="my-1 inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10px]">
      {tool.status === "running" && <Loader2 className="h-2.5 w-2.5 animate-spin text-hblue-500" />}
      {tool.status === "success" && <CheckCircle2 className="h-2.5 w-2.5 text-success" />}
      {tool.status === "error" && <XCircle className="h-2.5 w-2.5 text-danger" />}
      <Wrench className="h-2 w-2 text-muted" />
      <span className="text-muted">{label}</span>
      {tool.error != null && <span className="text-danger" title={tool.error}>failed</span>}
      {showLink && (
        <button
          onClick={() => onNavigate(navTarget)}
          className="ml-0.5 flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-hblue-600 transition-colors hover:bg-hblue-100 hover:text-hblue-700"
          title={`Go to ${navTarget}`}
        >
          <span>View</span>
          <ExternalLink className="h-2 w-2" />
        </button>
      )}
    </div>
  );
}
