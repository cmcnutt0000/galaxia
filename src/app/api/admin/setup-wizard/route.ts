import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/require-view";
import { getSetting, setSetting } from "@/lib/settings-store";

const COMPLETED_KEY = "SETUP_WIZARD_COMPLETED";

export async function GET() {
  const gate = await requireAdmin();
  if (gate instanceof NextResponse) return gate;

  const completed = (await getSetting(COMPLETED_KEY)) === "true";
  return NextResponse.json({
    completed,
    googleAccessGranted: !!gate.session.accessToken,
    googleOAuthConfigured: !!(
      process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
    ),
  });
}

export async function POST(req: NextRequest) {
  const gate = await requireAdmin();
  if (gate instanceof NextResponse) return gate;

  const body = (await req.json().catch(() => ({}))) as { completed?: boolean };
  if (body.completed !== true) {
    return NextResponse.json(
      { error: "Finalization requires completed: true" },
      { status: 400 }
    );
  }

  await setSetting(COMPLETED_KEY, "true");
  return NextResponse.json({ ok: true, completed: true });
}
