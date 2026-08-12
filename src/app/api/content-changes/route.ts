/**
 * Content changes API route.
 *
 * GET /api/content-changes?site=<label|index>
 *
 * Returns recent commits that touch content files for the selected staging
 * site. Sites come from the admin-configured STAGING_SITES map, not a hardcoded
 * list. The `site` query param selects by label (or numeric index); with no
 * param the first configured site is used. The response also carries the full
 * list of site labels so the client can build its selector.
 */

import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getSetting } from "@/lib/settings-store";
import { parseStagingSites, type StagingSite } from "@/lib/staging-sites";
import * as github from "@/lib/tools/github";

export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const sites = parseStagingSites(await getSetting("STAGING_SITES"));
  const labels = sites.map((s) => s.label);
  const siteParam = req.nextUrl.searchParams.get("site");

  let site: StagingSite | undefined;
  if (siteParam === null || siteParam === "") {
    site = sites[0];
  } else {
    site = sites.find((s) => s.label === siteParam);
    if (!site) {
      const idx = Number(siteParam);
      if (Number.isInteger(idx) && idx >= 0 && idx < sites.length) {
        site = sites[idx];
      }
    }
  }

  if (!site) {
    return NextResponse.json(
      { error: `Unknown site "${siteParam}". Configured: ${labels.join(", ")}.`, sites: labels },
      { status: 400 }
    );
  }

  try {
    const commits = await github.getRecentCommitsForPath(site.contentDir);
    return NextResponse.json({ site: site.label, sites: labels, commits });
  } catch (e) {
    return NextResponse.json(
      {
        error: e instanceof Error ? e.message : "Failed to fetch content changes",
        sites: labels,
      },
      { status: 500 }
    );
  }
}
