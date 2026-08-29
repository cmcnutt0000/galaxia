/**
 * Comprehensive PM data API route.
 *
 * Handles ALL pm-store operations via a single endpoint.
 *
 * GET  /api/pm-data?action=...&id=...&projectId=...
 * POST /api/pm-data  { action: "...", ...payload }
 */

import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import * as store from "@/lib/pm-store";
import type { NewsletterIdea, UserSettings } from "@/lib/pm-store";

// ---------------------------------------------------------------------------
// Auth helper
// ---------------------------------------------------------------------------

async function requireAuth(): Promise<{ email: string } | NextResponse> {
  const session = await auth();
  if (!session?.user?.email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return { email: session.user.email };
}

// ---------------------------------------------------------------------------
// GET /api/pm-data?action=...
// ---------------------------------------------------------------------------

export async function GET(req: Request) {
  const authResult = await requireAuth();
  if (authResult instanceof NextResponse) return authResult;

  const { searchParams } = new URL(req.url);
  const action = searchParams.get("action");

  try {
    switch (action) {
      // --- Projects ---
      case "list_projects": {
        const projects = await store.listProjects();
        return NextResponse.json(projects);
      }
      case "get_project": {
        const id = searchParams.get("id");
        if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });
        const project = await store.getProject(id);
        return NextResponse.json(project);
      }

      // --- Tasks ---
      case "list_tasks": {
        const projectId = searchParams.get("projectId") || undefined;
        const tasks = await store.listTasks(projectId);
        return NextResponse.json(tasks);
      }
      case "get_task": {
        const id = searchParams.get("id");
        if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });
        const task = await store.getTask(id);
        return NextResponse.json(task);
      }

      // --- Wiki Pages ---
      case "list_wiki_pages": {
        const projectId = searchParams.get("projectId");
        // Pass undefined if not provided, null if explicitly "null"
        const pages = await store.listWikiPages(
          projectId === null ? undefined : projectId === "null" ? null : projectId
        );
        return NextResponse.json(pages);
      }
      case "list_trashed_wiki_pages": {
        const pages = await store.listTrashedWikiPages();
        return NextResponse.json(pages);
      }
      case "get_wiki_page": {
        const id = searchParams.get("id");
        if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });
        const page = await store.getWikiPage(id);
        return NextResponse.json(page);
      }

      // --- Members ---
      case "list_members": {
        const members = await store.listMembers();
        return NextResponse.json(members);
      }

      // --- Contacts ---
      case "list_contacts": {
        const contacts = await store.listContacts();
        return NextResponse.json(contacts);
      }
      case "get_contact": {
        const id = searchParams.get("id");
        if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });
        const contact = await store.getContact(id);
        return NextResponse.json(contact);
      }
      case "list_contact_rejections": {
        const emails = await store.listContactRejections();
        return NextResponse.json(emails);
      }
      case "list_domain_rules": {
        const rules = await store.listDomainRules();
        return NextResponse.json(rules);
      }

      // --- Content Calendar events ---
      case "list_calendar_events": {
        const projectId = searchParams.get("projectId") || undefined;
        const events = await store.listCalendarEvents(projectId);
        return NextResponse.json(events);
      }

      // --- Calendar activities ---
      case "list_calendar_activities": {
        const activities = await store.listCalendarActivities();
        return NextResponse.json(activities);
      }

      // --- Content Calendar streams ---
      case "list_calendar_streams": {
        const projectId = searchParams.get("projectId") || undefined;
        const streams = await store.listStreams(projectId);
        return NextResponse.json(streams);
      }

      case "list_email_templates": {
        const templates = await store.listEmailTemplates();
        return NextResponse.json(templates);
      }

      // --- Newsletters ---
      case "list_newsletters": {
        const newsletters = await store.listNewsletters();
        return NextResponse.json(newsletters);
      }
      case "get_newsletter": {
        const id = searchParams.get("id");
        if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });
        const newsletter = await store.getNewsletter(id);
        return NextResponse.json(newsletter);
      }

      // --- Ideas ---
      case "list_newsletter_ideas": {
        const ideas = await store.listNewsletterIdeas();
        return NextResponse.json(ideas);
      }
      case "list_newsletter_archives": {
        const archives = await store.listNewsletterArchives();
        return NextResponse.json(archives);
      }

      // --- Notes ---
      case "list_notes": {
        const notes = await store.listNotes();
        return NextResponse.json(notes);
      }
      case "list_note_summaries": {
        const notes = await store.listNoteSummaries();
        return NextResponse.json(notes);
      }
      case "list_trashed_notes": {
        const notes = await store.listTrashedNotes();
        return NextResponse.json(notes);
      }
      case "get_note": {
        const id = searchParams.get("id");
        if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });
        const note = await store.getNote(id);
        return NextResponse.json(note);
      }
      case "list_note_templates": {
        const templates = await store.listNoteTemplates();
        return NextResponse.json(templates);
      }

      // --- Whiteboards ---
      case "list_whiteboards": {
        const boards = await store.listWhiteboards();
        return NextResponse.json(boards);
      }
      case "get_whiteboard": {
        const id = searchParams.get("id");
        if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });
        const board = await store.getWhiteboard(id);
        return NextResponse.json(board);
      }

      // --- User Settings ---
      case "get_user_settings": {
        const email = searchParams.get("email");
        if (!email) return NextResponse.json({ error: "Missing email" }, { status: 400 });
        const settings = await store.getUserSettings(email);
        return NextResponse.json(settings);
      }

      default:
        return NextResponse.json(
          { error: `Unknown GET action: "${action}"` },
          { status: 400 }
        );
    }
  } catch (err) {
    console.error(`[pm-data GET] action=${action}`, err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

// ---------------------------------------------------------------------------
// POST /api/pm-data  { action, ...data }
// ---------------------------------------------------------------------------

export async function POST(req: Request) {
  const authResult = await requireAuth();
  if (authResult instanceof NextResponse) return authResult;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const { action, ...data } = body;

  try {
    switch (action) {
      // --- Projects ---
      case "create_project": {
        const project = await store.createProject(data as Parameters<typeof store.createProject>[0]);
        return NextResponse.json(project, { status: 201 });
      }
      case "update_project": {
        const { id, ...updateData } = data as { id: string } & Parameters<typeof store.updateProject>[1];
        const project = await store.updateProject(id, updateData);
        return NextResponse.json(project);
      }
      case "delete_project": {
        const result = await store.deleteProject(data.id as string);
        return NextResponse.json({ deleted: result });
      }

      // --- Tasks ---
      case "create_task": {
        const task = await store.createTask(data as Parameters<typeof store.createTask>[0]);
        return NextResponse.json(task, { status: 201 });
      }
      case "update_task": {
        const { id, ...updateData } = data as { id: string } & Record<string, unknown>;
        const task = await store.updateTask(id, updateData as Parameters<typeof store.updateTask>[1]);

        // Log to public impact feed + ping Discord when a task is completed
        if (task && updateData.stateGroup === "completed") {
          Promise.all([
            import("@/lib/impact-log"),
            import("@/lib/discord-notify"),
          ]).then(async ([{ logTaskCompletion }, { notifyTaskCompletion }]) => {
            const project = await store.getProject(task.projectId);
            if (project) {
              const info = { identifier: project.identifier, name: project.name };
              const assigneeNames = (
                await Promise.all((task.assignees ?? []).map((id) => store.getMember(id)))
              )
                .filter(Boolean)
                .map((m) => m!.name);
              await Promise.all([
                logTaskCompletion(task, info),
                notifyTaskCompletion(task, info, assigneeNames),
              ]);
            }
          }).catch((err) => console.error("[task-complete] async error:", err));
        }

        return NextResponse.json(task);
      }
      case "delete_task": {
        const result = await store.deleteTask(data.id as string);
        return NextResponse.json({ deleted: result });
      }

      // --- Wiki Pages ---
      case "create_wiki_page": {
        const page = await store.createWikiPage(data as Parameters<typeof store.createWikiPage>[0]);
        return NextResponse.json(page, { status: 201 });
      }
      case "update_wiki_page": {
        const { id, ...updateData } = data as { id: string } & Record<string, unknown>;
        const page = await store.updateWikiPage(id, updateData as Parameters<typeof store.updateWikiPage>[1]);
        return NextResponse.json(page);
      }
      case "delete_wiki_page": {
        const result = await store.deleteWikiPage(data.id as string);
        return NextResponse.json({ deleted: result });
      }
      case "restore_wiki_page": {
        const result = await store.restoreWikiPage(data.id as string);
        return NextResponse.json({ restored: result });
      }
      case "permanently_delete_wiki_page": {
        const result = await store.permanentlyDeleteWikiPage(data.id as string);
        return NextResponse.json({ deleted: result });
      }
      case "empty_wiki_trash": {
        const count = await store.emptyWikiTrash();
        return NextResponse.json({ deletedCount: count });
      }

      // --- Members ---
      case "upsert_member": {
        const member = await store.upsertMember(data as Parameters<typeof store.upsertMember>[0]);
        return NextResponse.json(member);
      }
      case "delete_member": {
        const result = await store.deleteMember(data.id as string);
        return NextResponse.json({ deleted: result });
      }
      // Always the signed-in user's own row - you can change your own color
      // and nobody else's, whatever the request body says.
      case "set_member_avatar": {
        const member = await store.setMemberAvatar(authResult.email, {
          variant: data.variant as number | undefined,
          shapeColor: data.shapeColor as string | undefined,
          color: data.color as string | undefined,
        });
        return NextResponse.json(member);
      }

      // --- Contacts ---
      case "create_contact": {
        const contact = await store.createContact(data as Parameters<typeof store.createContact>[0]);
        return NextResponse.json(contact, { status: 201 });
      }
      case "update_contact": {
        const { id, ...updateData } = data as { id: string } & Record<string, unknown>;
        const contact = await store.updateContact(id, updateData as Parameters<typeof store.updateContact>[1]);
        return NextResponse.json(contact);
      }
      case "delete_contact": {
        const result = await store.deleteContact(data.id as string);
        return NextResponse.json({ deleted: result });
      }
      case "add_contact_rejections": {
        const added = await store.addContactRejections(
          (data.emails as string[]) || [],
        );
        return NextResponse.json({ added });
      }
      case "upsert_domain_rule": {
        const rule = await store.upsertDomainRule(
          data as unknown as Parameters<typeof store.upsertDomainRule>[0],
        );
        return NextResponse.json(rule);
      }

      // --- Content Calendar events ---
      case "create_calendar_event": {
        const event = await store.createCalendarEvent({
          ...(data as Parameters<typeof store.createCalendarEvent>[0]),
          createdBy: authResult.email,
        });
        return NextResponse.json(event, { status: 201 });
      }
      case "update_calendar_event": {
        const { id, ...updateData } = data as { id: string } & Record<string, unknown>;
        const event = await store.updateCalendarEvent(
          id,
          updateData as Parameters<typeof store.updateCalendarEvent>[1]
        );
        return NextResponse.json(event);
      }
      case "delete_calendar_event": {
        const result = await store.deleteCalendarEvent(data.id as string);
        return NextResponse.json({ deleted: result });
      }

      // --- Calendar activities ---
      case "create_calendar_activity": {
        const activity = await store.createCalendarActivity({
          ...(data as Parameters<typeof store.createCalendarActivity>[0]),
          createdBy: authResult.email,
        });
        return NextResponse.json(activity, { status: 201 });
      }
      case "update_calendar_activity": {
        const { id, ...updateData } = data as { id: string } & Record<string, unknown>;
        const activity = await store.updateCalendarActivity(
          id,
          updateData as Parameters<typeof store.updateCalendarActivity>[1]
        );
        return NextResponse.json(activity);
      }
      case "delete_calendar_activity": {
        const result = await store.deleteCalendarActivity(data.id as string);
        return NextResponse.json({ deleted: result });
      }

      // --- Content Calendar streams ---
      case "create_calendar_stream": {
        const stream = await store.createStream(
          data as Parameters<typeof store.createStream>[0]
        );
        return NextResponse.json(stream, { status: 201 });
      }
      case "update_calendar_stream": {
        const { id, ...updateData } = data as { id: string } & Record<string, unknown>;
        const stream = await store.updateStream(
          id,
          updateData as Parameters<typeof store.updateStream>[1]
        );
        return NextResponse.json(stream);
      }
      case "delete_calendar_stream": {
        const result = await store.deleteStream(data.id as string);
        return NextResponse.json({ deleted: result });
      }

      // --- Email templates (CRM) ---
      case "create_email_template": {
        const t = await store.createEmailTemplate(data as Parameters<typeof store.createEmailTemplate>[0]);
        return NextResponse.json(t, { status: 201 });
      }
      case "update_email_template": {
        const { id, ...updateData } = data as { id: string } & Record<string, unknown>;
        const t = await store.updateEmailTemplate(id, updateData as Parameters<typeof store.updateEmailTemplate>[1]);
        return NextResponse.json(t);
      }
      case "delete_email_template": {
        const result = await store.deleteEmailTemplate(data.id as string);
        return NextResponse.json({ deleted: result });
      }

      // --- Newsletters ---
      case "create_newsletter": {
        const newsletter = await store.createNewsletter(data as Parameters<typeof store.createNewsletter>[0]);
        return NextResponse.json(newsletter, { status: 201 });
      }
      case "update_newsletter": {
        const { id, ...updateData } = data as { id: string } & Record<string, unknown>;
        const newsletter = await store.updateNewsletter(id, updateData as Parameters<typeof store.updateNewsletter>[1]);
        return NextResponse.json(newsletter);
      }
      case "delete_newsletter": {
        const result = await store.deleteNewsletter(data.id as string);
        return NextResponse.json({ deleted: result });
      }
      case "add_newsletter_section": {
        const { newsletterId, ...sectionData } = data as { newsletterId: string } & Record<string, unknown>;
        const newsletter = await store.addNewsletterSection(
          newsletterId,
          sectionData as Parameters<typeof store.addNewsletterSection>[1]
        );
        return NextResponse.json(newsletter);
      }
      case "update_newsletter_section": {
        const { newsletterId, sectionId, ...sectionData } = data as {
          newsletterId: string;
          sectionId: string;
        } & Record<string, unknown>;
        const newsletter = await store.updateNewsletterSection(
          newsletterId,
          sectionId,
          sectionData as Parameters<typeof store.updateNewsletterSection>[2]
        );
        return NextResponse.json(newsletter);
      }
      case "remove_newsletter_section": {
        const newsletter = await store.removeNewsletterSection(
          data.newsletterId as string,
          data.sectionId as string
        );
        return NextResponse.json(newsletter);
      }
      case "reorder_newsletter_sections": {
        const newsletter = await store.reorderNewsletterSections(
          data.newsletterId as string,
          data.sectionIds as string[]
        );
        return NextResponse.json(newsletter);
      }

      // --- Ideas ---
      case "add_newsletter_idea": {
        const idea = await store.addNewsletterIdea(
          data.text as string,
          (data.link as string) || null,
          (data.source as string) || null,
        );
        return NextResponse.json(idea, { status: 201 });
      }
      case "delete_newsletter_idea": {
        const result = await store.deleteNewsletterIdea(data.id as string);
        return NextResponse.json({ deleted: result });
      }
      case "archive_newsletter_queue": {
        const archive = await store.archiveNewsletterQueue(
          (data.title as string) || "Untitled newsletter",
          (data.sentBy as string) || "",
        );
        return NextResponse.json(archive);
      }
      case "delete_newsletter_archive": {
        const result = await store.deleteNewsletterArchive(data.id as string);
        return NextResponse.json({ deleted: result });
      }

      // --- Notes ---
      case "create_note": {
        const note = await store.createNote(data as Parameters<typeof store.createNote>[0]);
        return NextResponse.json(note, { status: 201 });
      }
      case "update_note": {
        const { id: noteId, ...noteData } = data as { id: string } & Record<string, unknown>;
        const updated = await store.updateNote(noteId, noteData);
        return NextResponse.json(updated);
      }
      case "update_note_checked": {
        const { id: noteId, expectedVersion, ...noteData } = data as { id: string; expectedVersion: number } & Record<string, unknown>;
        const result = await store.updateNoteChecked(
          noteId,
          noteData as Parameters<typeof store.updateNoteChecked>[1],
          Number(expectedVersion),
        );
        return NextResponse.json(result);
      }
      case "delete_note": {
        const result = await store.deleteNote(data.id as string);
        return NextResponse.json({ deleted: result });
      }
      case "restore_note": {
        const result = await store.restoreNote(data.id as string);
        return NextResponse.json({ restored: result });
      }
      case "permanently_delete_note": {
        const result = await store.permanentlyDeleteNote(data.id as string);
        return NextResponse.json({ deleted: result });
      }
      case "empty_note_trash": {
        const count = await store.emptyNoteTrash();
        return NextResponse.json({ deletedCount: count });
      }
      case "create_note_template": {
        const tmpl = await store.createNoteTemplate(data as Parameters<typeof store.createNoteTemplate>[0]);
        return NextResponse.json(tmpl, { status: 201 });
      }
      case "update_note_template": {
        const { id: tmplId, ...tmplData } = data as { id: string } & Record<string, unknown>;
        const updated = await store.updateNoteTemplate(tmplId, tmplData);
        return NextResponse.json(updated);
      }
      case "delete_note_template": {
        const result = await store.deleteNoteTemplate(data.id as string);
        return NextResponse.json({ deleted: result });
      }

      // --- Whiteboards ---
      case "create_whiteboard": {
        const board = await store.createWhiteboard(data as Parameters<typeof store.createWhiteboard>[0]);
        return NextResponse.json(board, { status: 201 });
      }
      case "update_whiteboard": {
        const { id: boardId, ...boardData } = data as { id: string } & Record<string, unknown>;
        const updated = await store.updateWhiteboard(boardId, boardData as Parameters<typeof store.updateWhiteboard>[1]);
        return NextResponse.json(updated);
      }
      case "delete_whiteboard": {
        const result = await store.deleteWhiteboard(data.id as string);
        return NextResponse.json({ deleted: result });
      }

      // --- User Settings ---
      case "save_user_settings": {
        const { email, ...settingsData } = data as { email: string } & Partial<UserSettings>;
        await store.saveUserSettings(email, settingsData);
        return NextResponse.json({ saved: true });
      }

      default:
        return NextResponse.json(
          { error: `Unknown POST action: "${action}"` },
          { status: 400 }
        );
    }
  } catch (err) {
    console.error(`[pm-data POST] action=${action}`, err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
