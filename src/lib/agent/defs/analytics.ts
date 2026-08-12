/**
 * Site traffic and surveys — the Analytics tab.
 *
 * Everything here goes through PostHog Cloud with the org's personal API key.
 * Reads are cheap; the survey writes are not, because a survey is a thing site
 * visitors see with the org's name on it.
 *
 * Deliberately absent: a survey delete tool. `deleteSurvey` exists in the
 * PostHog client, but removing a live survey takes its collected responses with
 * it and nobody has asked for that. To take a survey out of circulation, archive
 * it with surveys_update instead — the responses stay.
 */

import {
  createSurvey,
  getAnalyticsSummary,
  listSurveys,
  updateSurvey,
  type SurveyQuestion,
} from "@/lib/tools/posthog-api";
import { defineTools, type ToolDef } from "../registry";

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v !== "" ? v : undefined;

const QUESTION_TYPES = ["open", "multiple_choice", "rating", "link"];

export const analyticsTools: ToolDef[] = defineTools([
  {
    name: "analytics_site_traffic",
    description:
      "Get PostHog traffic for the connected websites over a recent window: total pageviews, unique visitors, visitors active in the last five minutes, a day-by-day pageview trend, and the twenty most-visited URLs. Use it for any question about how many people are reading something, whether a post or newsletter drove traffic, or which pages are doing well. Read-only.",
    input_schema: {
      type: "object",
      properties: {
        days: {
          type: "number",
          description: "How many days back to look. Defaults to 30.",
        },
      },
      required: [],
    },
    view: "analytics",
    risk: "read",
    handler: async (input) => {
      const days = Number(input.days);
      return getAnalyticsSummary(
        Number.isFinite(days) && days > 0 ? Math.floor(days) : 30,
      );
    },
  },

  {
    name: "surveys_list",
    description:
      "List the PostHog surveys on the connected sites — id, name, description, questions, type, start and end dates, and whether each is archived. Call this before creating a survey to avoid duplicating one that already exists, and call it whenever you need a survey id for surveys_update. Read-only.",
    input_schema: { type: "object", properties: {}, required: [] },
    view: "analytics",
    risk: "read",
    handler: async () => listSurveys(),
  },

  {
    name: "surveys_create",
    description:
      "Create a PostHog survey for the connected sites. Use it when someone asks to ask site visitors something — feedback on a page, a quick rating, a one-question poll. The survey is created but does not start collecting until someone launches it in PostHog, so this is safe to draft; still, write the questions the way they should appear to the public, since visitors are the audience. Check surveys_list first so you don't create a second copy of one that already exists.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Internal survey name, shown in PostHog" },
        description: { type: "string", description: "What the survey is for" },
        type: {
          type: "string",
          description: "PostHog survey type. Defaults to \"popover\".",
        },
        questions: {
          type: "array",
          description: "The questions visitors see, in order. At least one.",
          items: {
            type: "object",
            properties: {
              type: { type: "string", enum: QUESTION_TYPES },
              question: { type: "string", description: "The question text as visitors read it" },
              choices: {
                type: "array",
                items: { type: "string" },
                description: "Answer options — required for multiple_choice, ignored otherwise",
              },
            },
            required: ["type", "question"],
          },
        },
      },
      required: ["name", "questions"],
    },
    view: "analytics",
    risk: "write",
    handler: async (input) => {
      const name = str(input.name);
      if (!name) throw new Error("name is required");

      const rawQuestions = Array.isArray(input.questions)
        ? (input.questions as Record<string, unknown>[])
        : [];
      const questions: SurveyQuestion[] = rawQuestions.map((q) => {
        const type = String(q.type ?? "");
        if (!QUESTION_TYPES.includes(type)) {
          throw new Error(
            `Question type "${type}" is not valid. Use one of: ${QUESTION_TYPES.join(", ")}.`,
          );
        }
        const question = str(q.question);
        if (!question) throw new Error("Every question needs question text.");
        const choices = Array.isArray(q.choices)
          ? (q.choices as unknown[]).map((c) => String(c))
          : undefined;
        if (type === "multiple_choice" && !choices?.length) {
          throw new Error("A multiple_choice question needs a non-empty choices list.");
        }
        return {
          type: type as SurveyQuestion["type"],
          question,
          ...(choices?.length ? { choices } : {}),
        };
      });
      if (!questions.length) throw new Error("At least one question is required");

      return createSurvey({
        name,
        description: str(input.description),
        type: str(input.type),
        questions,
      });
    },
  },

  {
    name: "surveys_update",
    description:
      "Change an existing PostHog survey's name, description, schedule, or archived flag. This is also how you take a survey down: set archived to true, which stops it showing to visitors while keeping every response already collected. Get the survey id from surveys_list. Only the fields you pass are changed; the questions themselves are not editable here.",
    input_schema: {
      type: "object",
      properties: {
        survey_id: { type: "string", description: "PostHog survey id, from surveys_list" },
        name: { type: "string" },
        description: { type: "string" },
        archived: {
          type: "boolean",
          description: "True takes the survey out of circulation without losing its responses",
        },
        start_date: { type: "string", description: "ISO timestamp, or null to unset" },
        end_date: { type: "string", description: "ISO timestamp, or null to unset" },
      },
      required: ["survey_id"],
    },
    view: "analytics",
    risk: "write",
    handler: async (input) => {
      const id = str(input.survey_id);
      if (!id) throw new Error("survey_id is required");

      // Build the patch explicitly — PATCH applies whatever keys it receives, so
      // forwarding the raw input would push `survey_id` into the survey body.
      const patch: Parameters<typeof updateSurvey>[1] = {};
      if (str(input.name) !== undefined) patch.name = String(input.name);
      if (input.description !== undefined) patch.description = String(input.description);
      if (typeof input.archived === "boolean") patch.archived = input.archived;
      // null is meaningful here: it clears the date rather than leaving it alone.
      if (input.start_date !== undefined)
        patch.start_date = input.start_date === null ? null : String(input.start_date);
      if (input.end_date !== undefined)
        patch.end_date = input.end_date === null ? null : String(input.end_date);

      if (Object.keys(patch).length === 0) {
        throw new Error(
          "No fields to update — pass at least one field besides survey_id.",
        );
      }
      return updateSurvey(id, patch);
    },
  },
]);
