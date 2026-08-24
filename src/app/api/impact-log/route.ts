/**
 * Public impact log API.
 *
 * GET /api/impact-log - returns recent impact entries (no auth required).
 * This is intentionally public so the Astro site can fetch it client-side.
 */

import { NextRequest, NextResponse } from "next/server";
import { getImpactLog } from "@/lib/impact-log";
import { isTrustedDevOrigin } from "@/lib/origins";

// A CORS response may only name a single origin (a comma-joined list is
// invalid and browsers reject it), so echo the request's origin when it's
// allowlisted. Cross-origin consumers (e.g. a public site rendering an impact
// feed) are configured via PUBLIC_IMPACT_ORIGINS; the app's own origin is
// always allowed.
const ALLOWED_ORIGINS = new Set(
  [
    process.env.NEXTAUTH_URL,
    ...(process.env.PUBLIC_IMPACT_ORIGINS || "").split(",").map((s) => s.trim()),
  ].filter(Boolean)
);

function corsOrigin(req: NextRequest): string {
  const origin = req.headers.get("origin") || "";
  if (ALLOWED_ORIGINS.has(origin) || isTrustedDevOrigin(origin)) return origin;
  return process.env.NEXTAUTH_URL || "";
}

export async function GET(req: NextRequest) {
  const limit = Number(req.nextUrl.searchParams.get("limit") || "50");

  try {
    const entries = await getImpactLog(Math.min(limit, 200));
    return NextResponse.json(entries, {
      headers: {
        "access-control-allow-origin": corsOrigin(req),
        vary: "Origin",
        "cache-control": "public, max-age=300",
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: "Failed to fetch impact log" },
      { status: 500 }
    );
  }
}
