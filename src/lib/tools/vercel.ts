/**
 * Vercel API client — queries deployment status and preview URLs.
 *
 * Used to find preview deployments for staging branches so Galaxia
 * can show a live iframe preview of changes before merging.
 */

import { env } from "@/lib/env";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface VercelDeployment {
  uid: string;
  name: string;
  url: string;
  state: "BUILDING" | "ERROR" | "INITIALIZING" | "QUEUED" | "READY" | "CANCELED";
  created: number;
  buildingAt?: number;
  ready?: number;
  meta?: {
    githubCommitRef?: string;
    githubCommitSha?: string;
    githubPrId?: string;
  };
  inspectorUrl?: string;
}

export interface DeploymentStatus {
  /** The full preview URL (e.g. https://your-site-git-branch.vercel.app) */
  url: string | null;
  /** Current build state */
  state: VercelDeployment["state"] | "NOT_FOUND";
  /** When the deployment was created */
  createdAt: number | null;
  /** When the deployment became ready */
  readyAt: number | null;
  /** Vercel inspector URL for debugging builds */
  inspectorUrl: string | null;
}

// ---------------------------------------------------------------------------
// API client
// ---------------------------------------------------------------------------

async function vercelFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const params = new URLSearchParams();
  if (env.VERCEL_TEAM_ID) {
    params.set("teamId", env.VERCEL_TEAM_ID);
  }
  const separator = path.includes("?") ? "&" : "?";
  const url = `https://api.vercel.com${path}${separator}${params.toString()}`;

  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${env.VERCEL_TOKEN}`,
      "Content-Type": "application/json",
      ...(options.headers as Record<string, string> || {}),
    },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Vercel API ${response.status} ${path}: ${errorText}`);
  }

  return response.json() as Promise<T>;
}

// ---------------------------------------------------------------------------
// Preview deployment lookup
// ---------------------------------------------------------------------------

/**
 * Find the latest preview deployment for a given git branch.
 *
 * Vercel auto-deploys preview builds for every branch push when the
 * GitHub integration is connected. This function queries for those
 * deployments and returns the most recent one.
 */
export async function getPreviewForBranch(
  branch: string
): Promise<DeploymentStatus> {
  try {
    const data = await vercelFetch<{
      deployments: VercelDeployment[];
    }>(
      `/v6/deployments?projectId=${env.VERCEL_PROJECT_ID}&limit=5&meta-githubCommitRef=${encodeURIComponent(branch)}`
    );

    if (!data.deployments || data.deployments.length === 0) {
      return {
        url: null,
        state: "NOT_FOUND",
        createdAt: null,
        readyAt: null,
        inspectorUrl: null,
      };
    }

    // Most recent deployment for this branch
    const deployment = data.deployments[0];

    return {
      url: deployment.state === "READY" ? `https://${deployment.url}` : null,
      state: deployment.state,
      createdAt: deployment.created,
      readyAt: deployment.ready || null,
      inspectorUrl: deployment.inspectorUrl || null,
    };
  } catch (error) {
    console.error("Failed to query Vercel deployments:", error);
    return {
      url: null,
      state: "NOT_FOUND",
      createdAt: null,
      readyAt: null,
      inspectorUrl: null,
    };
  }
}

/**
 * Find the preview deployment for a GitHub PR number.
 *
 * Searches Vercel deployments by the PR ID metadata.
 */
export async function getPreviewForPR(
  prNumber: number
): Promise<DeploymentStatus> {
  try {
    const data = await vercelFetch<{
      deployments: VercelDeployment[];
    }>(
      `/v6/deployments?projectId=${env.VERCEL_PROJECT_ID}&limit=5&meta-githubPrId=${prNumber}`
    );

    if (!data.deployments || data.deployments.length === 0) {
      return {
        url: null,
        state: "NOT_FOUND",
        createdAt: null,
        readyAt: null,
        inspectorUrl: null,
      };
    }

    const deployment = data.deployments[0];

    return {
      url: deployment.state === "READY" ? `https://${deployment.url}` : null,
      state: deployment.state,
      createdAt: deployment.created,
      readyAt: deployment.ready || null,
      inspectorUrl: deployment.inspectorUrl || null,
    };
  } catch (error) {
    console.error("Failed to query Vercel deployments:", error);
    return {
      url: null,
      state: "NOT_FOUND",
      createdAt: null,
      readyAt: null,
      inspectorUrl: null,
    };
  }
}

/**
 * Get the current production deployment info.
 */
export async function getProductionDeployment(): Promise<DeploymentStatus> {
  try {
    const data = await vercelFetch<{
      deployments: VercelDeployment[];
    }>(
      `/v6/deployments?projectId=${env.VERCEL_PROJECT_ID}&limit=1&target=production`
    );

    if (!data.deployments || data.deployments.length === 0) {
      return {
        url: null,
        state: "NOT_FOUND",
        createdAt: null,
        readyAt: null,
        inspectorUrl: null,
      };
    }

    const deployment = data.deployments[0];

    return {
      url: `https://${deployment.url}`,
      state: deployment.state,
      createdAt: deployment.created,
      readyAt: deployment.ready || null,
      inspectorUrl: deployment.inspectorUrl || null,
    };
  } catch (error) {
    console.error("Failed to query Vercel production deployment:", error);
    return {
      url: null,
      state: "NOT_FOUND",
      createdAt: null,
      readyAt: null,
      inspectorUrl: null,
    };
  }
}

/**
 * List recent deployments (both preview and production).
 */
export async function listRecentDeployments(
  limit: number = 10
): Promise<VercelDeployment[]> {
  try {
    const data = await vercelFetch<{
      deployments: VercelDeployment[];
    }>(
      `/v6/deployments?projectId=${env.VERCEL_PROJECT_ID}&limit=${limit}`
    );
    return data.deployments || [];
  } catch (error) {
    console.error("Failed to list Vercel deployments:", error);
    return [];
  }
}
