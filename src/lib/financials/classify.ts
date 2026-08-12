/**
 * functional expense classification.
 *
 * a Statement of Functional Expenses cross-tabs *natural* expense categories
 * (Payroll, Software, Travel) against *functional* ones (Program, Management &
 * General, Fundraising).
 *
 * both sides now come out of the Ledger, so neither is stored here any more:
 *
 *   natural line ← column F, the 990-numbered expense code ("14: Technology")
 *   function     ← column E (fund) and column D (program), per `sheetFunction`
 *
 * that replaces a hand-maintained table of per-category percentages in Turso.
 * the old `expense_classifications` rows are left in place but no longer read;
 * the sheet is the book of record and the book now answers the question.
 *
 * because column D varies *within* a 990 code — one code (e.g. technology) can
 * be charged to several programs in the same year — the function has to be
 * resolved per transaction, not per category. `allocateFunctional` walks
 * transactions for exactly that reason.
 *
 * server-only.
 */

import { getDb } from "@/lib/db";
import { ensureInit } from "@/lib/pm-store";
import { getSetting } from "@/lib/settings-store";
import { ORG_DEFAULTS as APP_ORG_DEFAULTS } from "@/lib/org-config";
import type { Bucket, Program } from "./source";
import type { ProgramFunction } from "./programs";

export interface FunctionalSplit {
  program: number;
  mg: number;
  fundraising: number;
}

/**
 * Form 990 Part IX natural expense lines, complete and in form order.
 *
 * codes are ours and are stored in the database, so they never change once
 * issued; the labels and line numbers come from the form itself. every line is
 * listed even where you will never use it — an incomplete list makes the gaps
 * look like a bug, and worse, invites mapping a cost onto a near-enough line
 * because the right one isn't offered. a preparer should be able to read a
 * number off this worksheet and type it onto the matching line of the return.
 *
 * lines 24a–24f are free-text rows the preparer names, so they collapse into a
 * single "24 — Other expenses" here. lines 25 (total) and 26 (joint costs) are
 * computed on the return, not classifications, so they are absent.
 */
export const NATURAL_LINES: { code: string; label: string }[] = [
  { code: "grants-orgs", label: "1 — Grants to domestic organizations and governments" },
  { code: "grants-individuals", label: "2 — Grants to domestic individuals" },
  { code: "grants-foreign", label: "3 — Grants to foreign organizations, governments, and individuals" },
  { code: "member-benefits", label: "4 — Benefits paid to or for members" },
  { code: "officer-comp", label: "5 — Compensation of officers, directors, trustees, and key employees" },
  { code: "disqualified-comp", label: "6 — Compensation to disqualified persons" },
  { code: "salaries", label: "7 — Other salaries and wages" },
  { code: "pension", label: "8 — Pension plan accruals and contributions" },
  { code: "benefits", label: "9 — Other employee benefits" },
  { code: "payroll-taxes", label: "10 — Payroll taxes" },
  { code: "fees-management", label: "11a — Fees for services: management" },
  { code: "fees-legal", label: "11b — Fees for services: legal" },
  { code: "fees-accounting", label: "11c — Fees for services: accounting" },
  { code: "fees-lobbying", label: "11d — Fees for services: lobbying" },
  { code: "fees-fundraising", label: "11e — Fees for services: professional fundraising" },
  { code: "fees-investment", label: "11f — Fees for services: investment management" },
  { code: "fees-other", label: "11g — Fees for services: other (contractors, consultants)" },
  { code: "advertising", label: "12 — Advertising and promotion" },
  { code: "office", label: "13 — Office expenses" },
  { code: "it", label: "14 — Information technology" },
  { code: "royalties", label: "15 — Royalties" },
  { code: "occupancy", label: "16 — Occupancy" },
  { code: "travel", label: "17 — Travel" },
  { code: "official-travel", label: "18 — Travel or entertainment for public officials" },
  { code: "conferences", label: "19 — Conferences, conventions, and meetings" },
  { code: "interest", label: "20 — Interest" },
  { code: "affiliates", label: "21 — Payments to affiliates" },
  { code: "depreciation", label: "22 — Depreciation, depletion, and amortization" },
  { code: "insurance", label: "23 — Insurance" },
  { code: "other", label: "24 — Other expenses" },
];

export function naturalLineLabel(code: string): string {
  return NATURAL_LINES.find((l) => l.code === code)?.label ?? "24 — Other expenses";
}

/**
 * "11g" / "14" → our natural-line code. read off the labels above rather than
 * kept as a second hand-maintained list, so the two can't drift apart.
 */
const NATURAL_BY_990_NUMBER = new Map(
  NATURAL_LINES.map((l) => [l.label.split("—")[0].trim(), l.code])
);

/** the 990 line named by a Ledger expense code, e.g. "14: Technology" → "it". */
export function naturalLineFromCode(category: string): string | null {
  const m = category.match(/^(\d{1,2})([a-g])?\s*:/);
  if (!m) return null;
  const [, num, letter] = m;
  // 24a–24f are free-text rows the preparer names; they all collapse onto 24.
  if (num === "24") return "other";
  return NATURAL_BY_990_NUMBER.get(letter ? `${num}${letter}` : num) ?? null;
}

/**
 * which Part IX column a cost lands in, decided by the sheet alone.
 *
 * purpose decides function on a 990, not funding source — so this is *not*
 * "grant money is program". the rules, in order:
 *
 *   1. a fundraising natural line (990 11e) is fundraising whatever paid it.
 *   2. indirect is management & general by construction: a negotiated indirect
 *      rate is the pool of costs *not* directly attributable to a program.
 *   3. otherwise the program's own configured function decides: each program is
 *      mapped to program services / management & general / fundraising in
 *      Admin → Financials → Classify (`programs.ts`). a program can understate
 *      itself — e.g. a catch-all "general" line that folds program delivery in
 *      with administration — but that is the org's classification to make, not
 *      this function's to guess.
 *
 * a row the sheet can't answer for — no program recorded, or a program not in
 * the configured list — comes back unclassified. it is reported on its own line
 * and never spread across the three columns.
 */
export function sheetFunction(
  bucket: Bucket,
  program: Program | null,
  naturalLine: string | null,
  programFn: Map<string, ProgramFunction>
): { split: FunctionalSplit; classified: boolean } {
  const none = { program: 0, mg: 0, fundraising: 0 };
  if (naturalLine === "fees-fundraising") {
    return { split: { ...none, fundraising: 100 }, classified: true };
  }
  if (bucket === "indirect") return { split: { ...none, mg: 100 }, classified: true };
  const fn = program ? programFn.get(program) : undefined;
  if (fn) return { split: { ...none, [fn]: 100 }, classified: true };
  return { split: none, classified: false };
}

// ---------------------------------------------------------------------------
// organization profile — printed in every statement header
// ---------------------------------------------------------------------------

export interface OrgProfile {
  name: string;
  ein: string;
  address: string;
  fiscalYearEnd: string;
  preparedBy: string;
  reviewerA: string;
  reviewerB: string;
}

const ORG_DEFAULTS: OrgProfile = {
  name: "",
  ein: "",
  address: "",
  fiscalYearEnd: "December 31",
  preparedBy: "",
  reviewerA: "Reviewer A",
  reviewerB: "Reviewer B",
};

export async function getOrgProfile(): Promise<OrgProfile> {
  await ensureInit();
  try {
    const res = await getDb().execute("SELECT key, value FROM financial_settings");
    const map = new Map((res.rows as unknown as { key: string; value: string }[]).map((r) => [r.key, r.value]));
    // fall back to the app-wide org name (Admin → Appearance) so statements
    // aren't blank before the finance-specific org profile is filled in.
    const appOrgName = (await getSetting("ORG_NAME").catch(() => null)) || APP_ORG_DEFAULTS.name;
    return {
      name: map.get("org.name") || appOrgName,
      ein: map.get("org.ein") ?? ORG_DEFAULTS.ein,
      address: map.get("org.address") ?? ORG_DEFAULTS.address,
      fiscalYearEnd: map.get("org.fiscalYearEnd") || ORG_DEFAULTS.fiscalYearEnd,
      preparedBy: map.get("org.preparedBy") ?? ORG_DEFAULTS.preparedBy,
      reviewerA: map.get("org.reviewerA") || ORG_DEFAULTS.reviewerA,
      reviewerB: map.get("org.reviewerB") || ORG_DEFAULTS.reviewerB,
    };
  } catch {
    return { ...ORG_DEFAULTS };
  }
}

export async function saveOrgProfile(profile: Partial<OrgProfile>): Promise<OrgProfile> {
  await ensureInit();
  const db = getDb();
  const entries = Object.entries(profile).filter(([, v]) => v !== undefined);
  if (entries.length) {
    await db.batch(
      entries.map(([k, v]) => ({
        sql: `INSERT INTO financial_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
              ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
        args: [`org.${k}`, String(v)],
      }))
    );
  }
  return getOrgProfile();
}
