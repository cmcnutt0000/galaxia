/**
 * Agent Actions API - executes approved follow-up actions from ACTION_PLANs.
 *
 * POST /api/agent-actions
 * Body: { system, action, params }
 *
 * Dispatches to existing pm-store functions. Site edits are NOT handled here -
 * they go through the staging system.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireHudUser, requireView } from "@/lib/require-view";
import * as store from "@/lib/pm-store";
import * as calendar from "@/lib/tools/calendar";
import type { ActionSystem } from "@/lib/action-plan";
import type { ViewMode } from "@/types/views";

/**
 * The tab each action system writes into. An action is only allowed if the
 * caller has that tab enabled in hud_users. Calendar has no tab of its own -
 * it's gated by the Google access token instead.
 */
const SYSTEM_VIEW: Record<ActionSystem, ViewMode | null> = {
  gantt: "workspace",
  wiki: "wiki",
  newsletter: "newsletter",
  calendar: null,
};

export async function POST(req: NextRequest) {
  const body = await req.json();
  const { system, action, params } = body as {
    system: ActionSystem;
    action: string;
    params: Record<string, unknown>;
  };

  if (!system || !action) {
    return NextResponse.json(
      { error: "Missing system or action" },
      { status: 400 }
    );
  }

  // Gate on the target tab, not just on being signed in - an approved action
  // must not reach a system the user can't otherwise open.
  const view = SYSTEM_VIEW[system] ?? null;
  // agent-actions mutates (create/update task, wiki, newsletter), so a view maps
  // to an edit-gated write, not just read access.
  const gate = await (view ? requireView(view, { write: true }) : requireHudUser());
  if (gate instanceof NextResponse) return gate;
  const { session } = gate;

  try {
    let result: unknown;

    switch (system) {
      // ----- Gantt / Tasks -----
      case "gantt": {
        if (action === "update_task") {
          const { task_id, ...updates } = params;
          result = await store.updateTask(task_id as string, updates);
        } else if (action === "create_task") {
          result = await store.createTask(params as Parameters<typeof store.createTask>[0]);
        } else {
          return NextResponse.json({ error: `Unknown gantt action: ${action}` }, { status: 400 });
        }
        break;
      }

      // ----- Wiki -----
      case "wiki": {
        if (action === "create_page") {
          const createdBy = session.user.name || session.user.email || "agent";
          result = await store.createWikiPage({
            title: params.title as string,
            content: (params.content as string) || "",
            projectId: (params.projectId as string) || null,
            parentId: null,
            sortOrder: 0,
            createdBy,
            updatedBy: createdBy,
          });
        } else if (action === "update_page") {
          const { page_id, ...updates } = params;
          result = await store.updateWikiPage(page_id as string, {
            ...updates,
            updatedBy: session.user.name || session.user.email || "agent",
          });
        } else {
          return NextResponse.json({ error: `Unknown wiki action: ${action}` }, { status: 400 });
        }
        break;
      }

      // ----- Newsletter -----
      case "newsletter": {
        if (action === "add_to_queue") {
          // Drop an item onto the next-newsletter queue (text + optional link).
          result = await store.addNewsletterIdea(
            params.text as string,
            (params.link as string) || null,
            (params.source as string) || null,
          );
        } else if (action === "add_section") {
          const { newsletter_id, ...sectionData } = params;
          result = await store.addNewsletterSection(
            newsletter_id as string,
            sectionData as Parameters<typeof store.addNewsletterSection>[1]
          );
        } else {
          return NextResponse.json({ error: `Unknown newsletter action: ${action}` }, { status: 400 });
        }
        break;
      }

      // ----- Calendar -----
      case "calendar": {
        if (action === "create_event") {
          if (!session.accessToken) {
            return NextResponse.json({ error: "Calendar requires Google sign-in" }, { status: 401 });
          }
          result = await calendar.createEvent(
            session.accessToken,
            params as unknown as Parameters<typeof calendar.createEvent>[1]
          );
        } else {
          return NextResponse.json({ error: `Unknown calendar action: ${action}` }, { status: 400 });
        }
        break;
      }

      default:
        return NextResponse.json(
          { error: `Unknown system: ${system}` },
          { status: 400 }
        );
    }

    return NextResponse.json({ success: true, result });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
