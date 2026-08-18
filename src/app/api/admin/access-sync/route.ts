/**
 * Sync the Galaxia allowlist from the access Google Sheet.
 *
 * GET  /api/admin/access-sync   — preview the diff (admin). Nothing is changed.
 * POST /api/admin/access-sync   — apply the diff (admin "Apply" button, or the
 *                                 daily Vercel Cron).
 *
 * Auth mirrors the backup route: Vercel Cron's `Authorization: Bearer
 * <CRON_SECRET>`, an `x-cron-secret: <ACCESS_SYNC_CRON_SECRET>` header, or a
 * signed-in Galaxia admin. The preview (GET) is admin-only — it reads the whole
 * allowlist — so a leaked cron secret can trigger a sync but never read the
 * roster back.
 *
 * The cron path applies automatically (that is what makes revocation "auto"),
 * but a mass-revoke circuit breaker refuses a run that would remove an
 * implausible share of the members — the usual signature of a sheet that was
 * emptied, re-shared, or broken. An admin who has just eyeballed the preview can
 * still apply a large change by clicking Apply.
 */

import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { requireAdmin } from "@/lib/require-view";
import {
  readSheetAccess,
  computeAccessDiff,
  applyAccessDiff,
  diffChangeCount,
  type AccessDiff,
} from "@/lib/access-sync";
import { env } from "@/lib/env";

export const runtime = "nodejs";

const VERCEL_CRON_SECRET = process.env.CRON_SECRET || ""; // Vercel auto-injects this
const ACCESS_SYNC_CRON_SECRET = process.env.ACCESS_SYNC_CRON_SECRET || "";

function safeEq(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

type Who = { who: "cron" | string };

async function authorize(req: NextRequest): Promise<Who | NextResponse> {
  const authz = req.headers.get("authorization");
  if (VERCEL_CRON_SECRET && safeEq(authz ?? "", `Bearer ${VERCEL_CRON_SECRET}`)) return { who: "cron" };
  const secret = req.headers.get("x-cron-secret");
  if (ACCESS_SYNC_CRON_SECRET && safeEq(secret ?? "", ACCESS_SYNC_CRON_SECRET)) return { who: "cron" };

  const gate = await requireAdmin();
  if (gate instanceof NextResponse) return gate;
  return { who: gate.session.user.email };
}

/** Load the sheet and diff it, or a 400 NextResponse if unconfigured. */
async function buildDiff(): Promise<AccessDiff | NextResponse> {
  const spreadsheetId = env.GOOGLE_SHEETS_ACCESS_ID;
  if (!spreadsheetId) {
    return NextResponse.json(
      {
        error:
          "GOOGLE_SHEETS_ACCESS_ID is not set. In Admin → Integrations, paste the access sheet's id and share the sheet with the service account as Viewer.",
      },
      { status: 400 }
    );
  }
  const sheet = await readSheetAccess(spreadsheetId);
  return computeAccessDiff(sheet);
}

function fail(e: unknown): NextResponse {
  return NextResponse.json(
    { ok: false, error: e instanceof Error ? e.message : "Access sync failed" },
    { status: 500 }
  );
}

export async function GET(req: NextRequest) {
  const who = await authorize(req);
  if (who instanceof NextResponse) return who;
  if (who.who === "cron") {
    // The preview returns the full roster diff; keep it human-admin-only.
    return NextResponse.json({ error: "Admin session required" }, { status: 403 });
  }
  try {
    const diff = await buildDiff();
    if (diff instanceof NextResponse) return diff;
    return NextResponse.json({ ok: true, diff, changeCount: diffChangeCount(diff) });
  } catch (e) {
    return fail(e);
  }
}

/**
 * Refuse an automatic run that would delete more than half the members (and at
 * least 4), the fingerprint of a sheet that lost its data rather than a genuine
 * off-boarding. Manual applies skip this — the admin saw the preview.
 */
function trippedMassRevoke(diff: AccessDiff): boolean {
  const threshold = Math.max(4, Math.ceil(diff.memberCount * 0.5));
  return diff.deletes.length >= threshold;
}

export async function POST(req: NextRequest) {
  const who = await authorize(req);
  if (who instanceof NextResponse) return who;
  try {
    const diff = await buildDiff();
    if (diff instanceof NextResponse) return diff;

    if (who.who === "cron" && trippedMassRevoke(diff)) {
      return NextResponse.json(
        {
          ok: false,
          skipped: true,
          reason: "mass-revoke-guard",
          error: `Scheduled sync would remove ${diff.deletes.length} of ${diff.memberCount} members — refusing automatically. Review and apply from Admin → Users if this is intended.`,
          changeCount: diffChangeCount(diff),
          diff,
        },
        { status: 409 }
      );
    }

    const result = await applyAccessDiff(diff);
    return NextResponse.json({
      ok: result.errors.length === 0,
      by: who.who,
      result,
      changeCount: diffChangeCount(diff),
      diff,
    });
  } catch (e) {
    return fail(e);
  }
}
