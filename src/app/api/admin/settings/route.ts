/**
 * Integration settings API (Admin → Integrations). Admin-only.
 *
 * GET  /api/admin/settings — for each schema key: whether a value is saved in
 *      the database, whether one is present in the environment, and (for
 *      non-secret keys only) the current effective value. Secret values are
 *      never returned.
 * POST /api/admin/settings — save { key, value }. An empty value clears the
 *      saved override (falling back to the environment/default).
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/require-view";
import { getAllSettings, setSetting } from "@/lib/settings-store";
import { SETTING_DEFS, isSettingKey } from "@/lib/settings-schema";

export async function GET() {
  const gate = await requireAdmin();
  if (gate instanceof NextResponse) return gate;

  try {
    const saved = await getAllSettings();
    const items = SETTING_DEFS.map((def) => {
      const dbValue = saved[def.key];
      const envValue = process.env[def.key];
      const isSet = (dbValue ?? envValue ?? "") !== "";
      return {
        key: def.key,
        isSet,
        source: dbValue ? "database" : envValue ? "environment" : "unset",
        // Only ever expose non-secret effective values to the client.
        value: def.secret ? undefined : dbValue ?? envValue ?? "",
      };
    });
    return NextResponse.json({ items });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to read settings" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const gate = await requireAdmin();
  if (gate instanceof NextResponse) return gate;

  try {
    const body = (await req.json()) as { key?: string; value?: string };
    const key = body.key?.trim();
    if (!key || !isSettingKey(key)) {
      return NextResponse.json({ error: "Unknown setting key" }, { status: 400 });
    }
    await setSetting(key, body.value ?? "");
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to save setting" },
      { status: 400 }
    );
  }
}
