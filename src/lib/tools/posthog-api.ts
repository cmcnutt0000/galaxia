/**
 * PostHog API client — server-side only.
 *
 * Uses a Personal API Key to query analytics data, manage surveys, etc.
 * Base URL: https://us.posthog.com (private API, not the ingestion endpoint)
 */

import { env } from "@/lib/env";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function phFetch<T>(path: string, options?: RequestInit): Promise<T> {
  const url = `${env.POSTHOG_HOST}${path}`;
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${env.POSTHOG_PERSONAL_API_KEY}`,
      "Content-Type": "application/json",
      ...options?.headers,
    },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`PostHog API ${res.status}: ${text.slice(0, 200)}`);
  }
  return res.json();
}

function projectPath(path: string): string {
  return `/api/projects/${env.POSTHOG_PROJECT_ID}${path}`;
}

// ---------------------------------------------------------------------------
// HogQL Query (flexible SQL-like queries)
// ---------------------------------------------------------------------------

interface HogQLResult {
  results: unknown[][];
  columns: string[];
}

async function hogql(query: string): Promise<HogQLResult> {
  return phFetch<HogQLResult>(projectPath("/query/"), {
    method: "POST",
    body: JSON.stringify({
      query: { kind: "HogQLQuery", query },
    }),
  });
}

// ---------------------------------------------------------------------------
// Analytics
// ---------------------------------------------------------------------------

export interface PageviewTrend {
  date: string;
  views: number;
}

export interface TopPage {
  url: string;
  views: number;
  uniqueUsers: number;
}

export interface AnalyticsSummary {
  totalPageviews: number;
  uniqueVisitors: number;
  activeNow: number;
  trend: PageviewTrend[];
  topPages: TopPage[];
}

export async function getAnalyticsSummary(days = 30): Promise<AnalyticsSummary> {
  // Run queries in parallel
  const [totals, trend, topPages, activeNow] = await Promise.all([
    hogql(`
      SELECT
        count() as pageviews,
        count(DISTINCT distinct_id) as unique_visitors
      FROM events
      WHERE event = '$pageview'
        AND timestamp > now() - INTERVAL ${days} DAY
    `),
    hogql(`
      SELECT
        toDate(timestamp) as day,
        count() as views
      FROM events
      WHERE event = '$pageview'
        AND timestamp > now() - INTERVAL ${days} DAY
      GROUP BY day
      ORDER BY day ASC
    `),
    hogql(`
      SELECT
        properties.$current_url as url,
        count() as views,
        count(DISTINCT distinct_id) as unique_users
      FROM events
      WHERE event = '$pageview'
        AND timestamp > now() - INTERVAL ${days} DAY
      GROUP BY url
      ORDER BY views DESC
      LIMIT 20
    `),
    hogql(`
      SELECT count(DISTINCT distinct_id) as active
      FROM events
      WHERE timestamp > now() - INTERVAL 5 MINUTE
    `),
  ]);

  return {
    totalPageviews: (totals.results[0]?.[0] as number) || 0,
    uniqueVisitors: (totals.results[0]?.[1] as number) || 0,
    activeNow: (activeNow.results[0]?.[0] as number) || 0,
    trend: trend.results.map((r) => ({
      date: r[0] as string,
      views: r[1] as number,
    })),
    topPages: topPages.results.map((r) => ({
      url: r[0] as string,
      views: r[1] as number,
      uniqueUsers: r[2] as number,
    })),
  };
}

// ---------------------------------------------------------------------------
// Surveys
// ---------------------------------------------------------------------------

export interface Survey {
  id: string;
  name: string;
  description: string;
  type: string;
  questions: SurveyQuestion[];
  start_date: string | null;
  end_date: string | null;
  archived: boolean;
  created_at: string;
  responses_limit: number | null;
}

export interface SurveyQuestion {
  type: "open" | "multiple_choice" | "rating" | "link";
  question: string;
  choices?: string[];
  id?: string;
}

interface PaginatedResponse<T> {
  count: number;
  results: T[];
}

export async function listSurveys(): Promise<Survey[]> {
  const data = await phFetch<PaginatedResponse<Survey>>(
    projectPath("/surveys/?limit=50")
  );
  return data.results;
}

export async function createSurvey(survey: {
  name: string;
  description?: string;
  type?: string;
  questions: SurveyQuestion[];
}): Promise<Survey> {
  return phFetch<Survey>(projectPath("/surveys/"), {
    method: "POST",
    body: JSON.stringify({
      name: survey.name,
      description: survey.description || "",
      type: survey.type || "popover",
      questions: survey.questions,
    }),
  });
}

export async function updateSurvey(
  id: string,
  data: Partial<Pick<Survey, "name" | "description" | "archived" | "start_date" | "end_date">>
): Promise<Survey> {
  return phFetch<Survey>(projectPath(`/surveys/${id}/`), {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export async function deleteSurvey(id: string): Promise<void> {
  await phFetch<void>(projectPath(`/surveys/${id}/`), {
    method: "DELETE",
  });
}

export async function getSurveyResults(surveyId: string): Promise<{
  totalResponses: number;
}> {
  const result = await hogql(`
    SELECT count() as responses
    FROM events
    WHERE event = 'survey sent'
      AND properties.$survey_id = '${surveyId}'
  `);
  return {
    totalResponses: (result.results[0]?.[0] as number) || 0,
  };
}
