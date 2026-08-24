/**
 * program taxonomy - the configurable list of programs a book records, and how
 * each one maps to a Form 990 functional column.
 *
 * this replaces the old hardcoded program list so any org can name its own
 * programs in Admin → Financials → Classify. the
 * list rides on `YearData.programs` / `Derived.programs` from the one async seam
 * (`fetchBudgetYear`) so the pure statement builders never touch the database.
 *
 * default is an empty list: until an org configures its programs, every row is
 * reported as unclassified rather than guessed - the statements already have a
 * valid unclassified path.
 *
 * stored in the `financial_settings` key/value table (same store as the org
 * profile) under the key `programs`. server-only.
 */

import { getDb } from "@/lib/db";
import { ensureInit } from "@/lib/pm-store";

/** how a program's spend is classified on Form 990 Part IX. */
export type ProgramFunction = "program" | "mg" | "fundraising";

export interface ProgramConfig {
  /** the canonical name, matched against the sheet's Program Category column. */
  name: string;
  /** which functional column this program's spend lands in. */
  fn: ProgramFunction;
  /** extra sheet spellings that resolve to this program (case-insensitive). */
  aliases?: string[];
}

const FUNCTIONS: ProgramFunction[] = ["program", "mg", "fundraising"];

function isProgramConfig(x: unknown): x is ProgramConfig {
  if (!x || typeof x !== "object") return false;
  const p = x as Record<string, unknown>;
  return (
    typeof p.name === "string" &&
    p.name.trim().length > 0 &&
    typeof p.fn === "string" &&
    FUNCTIONS.includes(p.fn as ProgramFunction) &&
    (p.aliases === undefined || (Array.isArray(p.aliases) && p.aliases.every((a) => typeof a === "string")))
  );
}

const PROGRAMS_KEY = "programs";

export async function getPrograms(): Promise<ProgramConfig[]> {
  await ensureInit();
  try {
    const res = await getDb().execute({
      sql: "SELECT value FROM financial_settings WHERE key = ?",
      args: [PROGRAMS_KEY],
    });
    const raw = (res.rows[0] as unknown as { value?: string } | undefined)?.value;
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isProgramConfig) : [];
  } catch {
    return [];
  }
}

export async function savePrograms(programs: ProgramConfig[]): Promise<ProgramConfig[]> {
  await ensureInit();
  const clean = programs.filter(isProgramConfig);
  await getDb().execute({
    sql: `INSERT INTO financial_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
          ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
    args: [PROGRAMS_KEY, JSON.stringify(clean)],
  });
  return clean;
}

/**
 * resolve a sheet's raw Program Category text to a configured program name, or
 * null when it matches nothing configured. case-insensitive on name + aliases.
 */
export function matchProgram(raw: string, programs: ProgramConfig[]): string | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  for (const p of programs) {
    if (p.name.trim().toLowerCase() === s) return p.name;
    if (p.aliases?.some((a) => a.trim().toLowerCase() === s)) return p.name;
  }
  return null;
}

/** name → functional column, for `sheetFunction` to look up. */
export function programFnMap(programs: ProgramConfig[]): Map<string, ProgramFunction> {
  return new Map(programs.map((p) => [p.name, p.fn]));
}
