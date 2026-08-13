/**
 * assembles statement documents for a year.
 *
 * reading a year costs a Sheets round trip per month tab, so results are cached
 * for a few minutes and comparative years are fetched concurrently.
 *
 * server-only.
 */

import { fetchBudgetYear, budgetSheetForYear, type YearData } from "./source";
import { getOrgProfile, type OrgProfile } from "./classify";
import {
  derive,
  allocateFunctional,
  summarize,
  buildFacts,
  DOCUMENTS,
  type BuildContext,
  type StatementDoc,
  type Derived,
  type Glance,
  type Fact,
} from "./statements";
import { env } from "@/lib/env";

const CACHE_TTL = 5 * 60 * 1000;
const yearCache = new Map<number, { data: YearData | null; ts: number }>();

async function loadYear(year: number, refresh: boolean): Promise<YearData | null> {
  const hit = yearCache.get(year);
  if (!refresh && hit && Date.now() - hit.ts < CACHE_TTL) return hit.data;

  const { id, explicit } = budgetSheetForYear(year);
  // without a spreadsheet of its own, a year has no book. returning the default
  // sheet's numbers under this year's heading would be worse than returning
  // nothing, so refuse rather than guess.
  if (!explicit && year !== new Date().getFullYear()) {
    yearCache.set(year, { data: null, ts: Date.now() });
    return null;
  }

  const data = await fetchBudgetYear({ year, sheetId: id }).catch(() => null);
  yearCache.set(year, { data, ts: Date.now() });
  return data;
}

export interface BuildRequest {
  year: number;
  /** include a prior-year column where the statement supports one. */
  compare?: boolean;
  /** document ids to build, in order. empty means every document. */
  docIds?: string[];
  refresh?: boolean;
}

export interface BuildResult {
  docs: StatementDoc[];
  org: OrgProfile;
  /** summary of the same year, cut from the same derivation as `docs`. */
  glance: Glance;
  /** the year's expenses, one row each, for the client to pivot. */
  facts: Fact[];
  meta: {
    year: number;
    priorYear: number | null;
    /** set when a comparison was asked for but the prior year has no sheet. */
    priorUnavailableReason: string | null;
    /** expense the ledger can't place in a Part IX column. */
    unclassifiedAmount: number;
    transactionCount: number;
  };
}

export async function buildDocuments(req: BuildRequest): Promise<BuildResult> {
  const { year, compare = false, refresh = false } = req;
  const priorYear = year - 1;

  const [currentRaw, priorRaw, org] = await Promise.all([
    loadYear(year, refresh),
    compare ? loadYear(priorYear, refresh) : Promise.resolve(null),
    getOrgProfile(),
  ]);

  if (!currentRaw) {
    throw new Error(
      `No budget spreadsheet is configured for ${year}. Set GOOGLE_SHEETS_BUDGET_ID_${year} (or pick a different year).`
    );
  }

  const current: Derived = derive(currentRaw);
  const prior: Derived | null = priorRaw ? derive(priorRaw) : null;
  const functional = allocateFunctional(current);
  const priorFunctional = prior ? allocateFunctional(prior) : null;

  const ctx: BuildContext = {
    current,
    prior,
    currentRaw,
    functional,
    priorFunctional,
    reviewers: { a: org.reviewerA, b: org.reviewerB },
  };

  const wanted = req.docIds?.length
    ? DOCUMENTS.filter((d) => req.docIds!.includes(d.id)).sort(
        (a, b) => req.docIds!.indexOf(a.id) - req.docIds!.indexOf(b.id)
      )
    : DOCUMENTS;

  return {
    docs: wanted.map((spec) => spec.build(ctx)),
    org,
    // always summarized, even when `docIds` narrows the print set — the header
    // describes the year, not whichever documents happen to be selected.
    glance: summarize(ctx),
    facts: buildFacts(ctx),
    meta: {
      year,
      priorYear: prior ? priorYear : null,
      priorUnavailableReason:
        compare && !prior
          ? `No spreadsheet is configured for ${priorYear}, so comparative columns were omitted. Set GOOGLE_SHEETS_BUDGET_ID_${priorYear} to enable them.`
          : null,
      unclassifiedAmount: functional.totals.unclassified,
      transactionCount: current.transactions.length,
    },
  };
}

/** years Galaxia can produce statements for, newest first. */
export function availableYears(): { year: number; configured: boolean }[] {
  const current = new Date().getFullYear();
  const years = new Set<number>([current]);
  for (const k of Object.keys(env)) {
    const m = k.match(/^GOOGLE_SHEETS_BUDGET_ID_(\d{4})$/);
    if (m && env[k as keyof typeof env]) years.add(Number(m[1]));
  }
  return [...years]
    .sort((a, b) => b - a)
    .map((year) => ({ year, configured: budgetSheetForYear(year).explicit || year === current }));
}
