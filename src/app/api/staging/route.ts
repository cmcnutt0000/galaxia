/**
 * Staging session management API — proxies to the preview server on the droplet.
 *
 * GET    /api/staging              — get current staging session (changes list)
 * POST   /api/staging?action=approve  — approve all changes → create PR, merge, deploy
 * POST   /api/staging?action=reject   — reject all changes → revert files
 * POST   /api/staging?action=clear    — clear session without reverting
 */

import { NextResponse } from "next/server";
import { requireView } from "@/lib/require-view";
import * as previewServer from "@/lib/tools/preview-server";

export async function GET() {
  const gate = await requireView("staging");
  if (gate instanceof NextResponse) return gate;

  try {
    const staging = await previewServer.getSession();
    return NextResponse.json(staging);
  } catch (err) {
    return NextResponse.json(
      { active: false, totalChanges: 0, files: [], error: (err as Error).message },
      { status: 200 }
    );
  }
}

export async function POST(req: Request) {
  const gate = await requireView("staging", { write: true });
  if (gate instanceof NextResponse) return gate;
  const session = gate.session;

  const { searchParams } = new URL(req.url);
  const action = searchParams.get("action");

  try {
    if (action === "approve") {
      const body = await req.json().catch(() => ({}));
      const title = body.title || "Staged changes from Galaxia";
      const description = body.description || "";
      const result = await previewServer.approveSession(title, description);
      if (result?.pr_number) {
        // Awaited so the serverless function isn't frozen before delivery;
        // notifyPRSubmitted itself never throws.
        const { notifyPRSubmitted } = await import("@/lib/discord-notify");
        await notifyPRSubmitted({
          number: result.pr_number,
          url: result.pr_url,
          title,
          description,
          submittedBy: session.user?.name || session.user?.email,
        });
      }
      return NextResponse.json(result);
    }

    if (action === "reject") {
      const result = await previewServer.rejectSession();
      return NextResponse.json(result);
    }

    if (action === "clear") {
      const result = await previewServer.clearSession();
      return NextResponse.json(result);
    }

    return NextResponse.json(
      { error: "Invalid action. Use ?action=approve, ?action=reject, or ?action=clear" },
      { status: 400 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message },
      { status: 500 }
    );
  }
}
