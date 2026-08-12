/**
 * GET /api/config-status — for any signed-in user, which integration settings
 * are configured (booleans only, never values). The client uses this to show a
 * setup prompt on a tab whose integration isn't set up yet.
 */

import { NextResponse } from "next/server";
import { requireHudUser } from "@/lib/require-view";
import { getAllSettings } from "@/lib/settings-store";
import { SETTING_KEYS } from "@/lib/settings-schema";

export async function GET() {
  const gate = await requireHudUser();
  if (gate instanceof NextResponse) return gate;

  const saved = await getAllSettings();
  const configured: Record<string, boolean> = {};
  for (const key of SETTING_KEYS) {
    configured[key] = ((saved[key] ?? process.env[key] ?? "") as string) !== "";
  }
  return NextResponse.json({ configured });
}
