/**
 * Impact Log - auto-generates public-facing activity entries
 * when tasks are marked complete in the Gantt.
 *
 * Uses Claude Haiku to sanitize task names into neutral,
 * public-friendly summaries (no names, no internal jargon).
 */

import Anthropic from "@anthropic-ai/sdk";
import { getDb } from "./db";
import type { PMTask } from "@/types/pm";

let _anthropic: Anthropic | null = null;
function getAnthropic(): Anthropic {
  if (!_anthropic) _anthropic = new Anthropic();
  return _anthropic;
}

interface ImpactEntry {
  id: string;
  program: string;
  programName: string;
  summary: string;
  createdAt: string;
}

/**
 * Given a completed task + its project info, ask Haiku to produce
 * a clean, public-friendly one-line summary, then store it.
 */
export async function logTaskCompletion(
  task: PMTask,
  project: { identifier: string; name: string }
): Promise<ImpactEntry | null> {
  try {
    const summary = await sanitizeTaskName(task.name, project.name);
    if (!summary) return null;

    const id = `impact-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const db = getDb();

    await db.execute({
      sql: `INSERT INTO impact_log (id, program, program_name, summary) VALUES (?, ?, ?, ?)`,
      args: [id, project.identifier, project.name, summary],
    });

    const { rows } = await db.execute({
      sql: `SELECT * FROM impact_log WHERE id = ?`,
      args: [id],
    });

    const row = rows[0] as Record<string, unknown>;
    return {
      id: row.id as string,
      program: row.program as string,
      programName: row.program_name as string,
      summary: row.summary as string,
      createdAt: row.created_at as string,
    };
  } catch (err) {
    console.error("[impact-log] Failed to log task completion:", err);
    return null;
  }
}

async function sanitizeTaskName(
  taskName: string,
  projectName: string
): Promise<string | null> {
  try {
    const response = await getAnthropic().messages.create({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 100,
      messages: [
        {
          role: "user",
          content: `Rewrite this internal task name into a short, public-facing activity summary for a nonprofit's impact page. Remove any personal names, internal jargon, or sensitive details. Use past tense. Keep it under 12 words. Return ONLY the summary, nothing else.

Project: ${projectName}
Task: ${taskName}

Examples of good output:
- "Completed professional development workshop materials"
- "Published new educational research article"
- "Updated student engagement curriculum resources"
- "Delivered cross-district student voice analysis"`,
        },
      ],
    });

    const text =
      response.content[0].type === "text" ? response.content[0].text.trim() : null;
    return text || null;
  } catch (err) {
    console.error("[impact-log] Haiku sanitization failed:", err);
    // Fall back to a generic summary
    return `Completed ${projectName.toLowerCase()} project milestone`;
  }
}

/**
 * Fetch recent impact log entries (public, no auth required).
 */
export async function getImpactLog(limit = 50): Promise<ImpactEntry[]> {
  const db = getDb();
  const { rows } = await db.execute({
    sql: `SELECT * FROM impact_log ORDER BY created_at DESC LIMIT ?`,
    args: [limit],
  });

  return rows.map((row) => {
    const r = row as Record<string, unknown>;
    return {
      id: r.id as string,
      program: r.program as string,
      programName: r.program_name as string,
      summary: r.summary as string,
      createdAt: r.created_at as string,
    };
  });
}
