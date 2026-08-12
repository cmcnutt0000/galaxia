/**
 * Returns the preview server configuration for the client.
 * The preview site URL is needed by the iframe in PreviewPanel; the staging
 * site map lets the staging/review UIs turn changed file paths into preview
 * URLs (see lib/staging-sites.ts).
 */

import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getSetting } from "@/lib/settings-store";
import { parseStagingSites } from "@/lib/staging-sites";

export async function GET() {
  const session = await auth();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const sites = parseStagingSites(await getSetting("STAGING_SITES"));

  // Use the proxy route to avoid mixed content (HTTPS Galaxia → HTTP preview)
  return NextResponse.json({
    previewSiteUrl: "/api/preview-proxy",
    productionUrl: process.env.PRODUCTION_SITE_URL || "",
    sites,
  });
}
