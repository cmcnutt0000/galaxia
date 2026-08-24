/**
 * Projects and tasks - the Gantt tab.
 *
 * Reference implementation for the other def modules: schema and handler live
 * together, `view` decides who may call it, `risk` decides whether it pauses
 * for approval.
 */

import * as store from "@/lib/pm-store";
import type { TaskOutput, TaskPriority, TaskStateGroup } from "@/types/pm";
import { defineTools, type ToolDef } from "../registry";
import {
  resolveAssignees,
  resolveOptionalProjectId,
  resolveProjectId,
  stateGroupFor,
} from "./_resolve";

const PROJECT_IDS = "as listed by pm_list_projects";
const PRIORITIES = ["urgent", "high", "medium", "low", "none"];
const STATES = ["Backlog", "Todo", "In Progress", "Done", "Cancelled"];
const OUTPUTS = [
  "wiki",
  "website",
  "pd-site",
  "social",
  "email",
  "document",
  "event",
  "code",
  "newsletter",
];

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v !== "" ? v : undefined;

export const taskTools: ToolDef[] = defineTools([
  {
    name: "pm_list_projects",
    description:
      "List every project, with names, identifiers, and IDs. Call this first when you need a project identifier and aren't certain of it.",
    input_schema: { type: "object", properties: {}, required: [] },
    view: "workspace",
    risk: "read",
    handler: async () => store.listProjects(),
  },

  {
    name: "pm_list_tasks",
    description:
      "List tasks in one project, or across all projects when no identifier is given. For filtering by name, state, or output type, use pm_search_tasks instead.",
    input_schema: {
      type: "object",
      properties: {
        project_identifier: {
          type: "string",
          description: `Project identifier (${PROJECT_IDS}). Omit to list all.`,
        },
      },
      required: [],
    },
    view: "workspace",
    risk: "read",
    handler: async (input) =>
      store.listTasks(
        await resolveOptionalProjectId(str(input.project_identifier)),
      ),
  },

  {
    name: "pm_search_tasks",
    description:
      "Find tasks across projects by name fragment, output destination, or state. Use this when looking for a task whose ID you don't know.",
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Match against task names, case-insensitive",
        },
        output_type: {
          type: "string",
          enum: OUTPUTS,
          description: "Filter by output destination",
        },
        state_group: {
          type: "string",
          enum: ["backlog", "unstarted", "started", "completed", "cancelled"],
          description: "Filter by state group",
        },
        project_identifier: {
          type: "string",
          description: `Filter by project (${PROJECT_IDS})`,
        },
      },
      required: [],
    },
    view: "workspace",
    risk: "read",
    handler: async (input) =>
      store.searchTasks({
        namePattern: str(input.query),
        outputType: str(input.output_type),
        stateGroup: str(input.state_group),
        projectId: await resolveOptionalProjectId(
          str(input.project_identifier),
        ),
      }),
  },

  {
    name: "pm_create_task",
    description:
      "Create a task in a project. Always set `output` - it's what lets other tools know where this task's deliverable lives.",
    input_schema: {
      type: "object",
      properties: {
        project_identifier: {
          type: "string",
          description: `Project identifier (${PROJECT_IDS})`,
        },
        name: { type: "string", description: "Task title" },
        description: {
          type: "string",
          description: "Task description in Markdown",
        },
        priority: { type: "string", enum: PRIORITIES },
        state: { type: "string", enum: STATES },
        start_date: { type: "string", description: "YYYY-MM-DD" },
        target_date: { type: "string", description: "Due date, YYYY-MM-DD" },
        assignees: {
          type: "array",
          items: { type: "string" },
          description:
            "Member names. Defaults to the current user when omitted.",
        },
        output: {
          type: "array",
          items: { type: "string", enum: OUTPUTS },
          description: "Where this task's deliverables live",
        },
        labels: { type: "array", items: { type: "string" } },
      },
      required: ["project_identifier", "name"],
    },
    view: "workspace",
    risk: "write",
    handler: async (input, ctx) => {
      const projectId = await resolveProjectId(
        String(input.project_identifier),
      );
      // Fall back to the caller so a new task is never left unassigned.
      const requested = (input.assignees as string[] | undefined) ?? [
        ctx.userName,
      ];
      const state = str(input.state) ?? "Todo";
      return store.createTask({
        projectId,
        name: String(input.name ?? ""),
        description: String(input.description ?? ""),
        priority: (str(input.priority) ?? "medium") as TaskPriority,
        stateGroup: (stateGroupFor(state) ?? "unstarted") as TaskStateGroup,
        stateName: state,
        assignees: await resolveAssignees(requested),
        output: (input.output as TaskOutput[] | undefined) ?? [],
        labels: (input.labels as string[] | undefined) ?? [],
        startDate: str(input.start_date) ?? null,
        targetDate: str(input.target_date) ?? null,
        parentId: null,
        dependencies: [],
        progress: 0,
      });
    },
  },

  {
    name: "pm_update_task",
    description:
      "Update a task by ID. Only the fields you pass are changed. Marking a task done here is what drives the public impact feed, so use the real state rather than editing the title.",
    input_schema: {
      type: "object",
      properties: {
        task_id: { type: "string", description: "ID of the task to update" },
        name: { type: "string" },
        description: { type: "string", description: "Markdown" },
        priority: { type: "string", enum: PRIORITIES },
        state: { type: "string", enum: STATES },
        start_date: { type: "string", description: "YYYY-MM-DD" },
        target_date: { type: "string", description: "YYYY-MM-DD" },
        progress: { type: "number", description: "0-100" },
        assignees: {
          type: "array",
          items: { type: "string" },
          description: "Member names, replacing the current assignees",
        },
      },
      required: ["task_id"],
    },
    view: "workspace",
    risk: "write",
    handler: async (input) => {
      const taskId = str(input.task_id);
      if (!taskId) throw new Error("task_id is required");

      // Build the patch explicitly rather than forwarding the tool input.
      //
      // `updateTask` turns each key it receives into a column via
      // `fieldMap[key] || key`, so any key that isn't a real column lands in
      // the SQL verbatim. Forwarding the raw input therefore emitted
      // `SET task_id = ?, state = ?` - neither is a column on `tasks`, so
      // every call failed with "no such column: task_id".
      const patch: Parameters<typeof store.updateTask>[1] = {};

      if (str(input.name) !== undefined) patch.name = String(input.name);
      if (input.description !== undefined)
        patch.description = String(input.description);
      if (str(input.priority) !== undefined)
        patch.priority = input.priority as TaskPriority;
      if (str(input.start_date) !== undefined)
        patch.startDate = String(input.start_date);
      if (str(input.target_date) !== undefined)
        patch.targetDate = String(input.target_date);
      if (typeof input.progress === "number") patch.progress = input.progress;
      if (input.assignees !== undefined)
        patch.assignees = await resolveAssignees(input.assignees as string[]);

      // `state` is one tool field over two columns. They must move together or
      // the board groups a finished task as still open.
      const state = str(input.state);
      if (state !== undefined) {
        patch.stateName = state;
        patch.stateGroup = stateGroupFor(state) as TaskStateGroup;
      }

      if (Object.keys(patch).length === 0) {
        throw new Error(
          "No fields to update - pass at least one field besides task_id.",
        );
      }
      return store.updateTask(taskId, patch);
    },
  },

  {
    name: "pm_delete_task",
    description:
      "Permanently delete a task by ID. Tasks have no trash - this cannot be undone. To take a task off the board without losing it, set its state to Cancelled instead.",
    input_schema: {
      type: "object",
      properties: {
        task_id: { type: "string", description: "ID of the task to delete" },
      },
      required: ["task_id"],
    },
    view: "workspace",
    risk: "destructive",
    handler: async (input) => {
      const taskId = str(input.task_id);
      if (!taskId) throw new Error("task_id is required");
      return store.deleteTask(taskId);
    },
  },
]);
