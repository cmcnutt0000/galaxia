/**
 * Dev server management API - proxies to the preview server on the droplet.
 *
 * GET  /api/dev-server         - status check
 * POST /api/dev-server?action=start  - start the Astro dev server
 * POST /api/dev-server?action=stop   - stop the Astro dev server
 */

import { NextResponse } from "next/server";
import { requireView } from "@/lib/require-view";
import * as previewServer from "@/lib/tools/preview-server";

export async function GET() {
  const gate = await requireView("staging");
  if (gate instanceof NextResponse) return gate;

  try {
    const status = await previewServer.getDevServerStatus();
    return NextResponse.json(status);
  } catch (err) {
    return NextResponse.json(
      { status: "error", healthy: false, error: (err as Error).message },
      { status: 200 } // Return 200 so the UI can display the error
    );
  }
}

export async function POST(req: Request) {
  const gate = await requireView("staging", { write: true });
  if (gate instanceof NextResponse) return gate;

  const { searchParams } = new URL(req.url);
  const action = searchParams.get("action");

  try {
    if (action === "start") {
      const result = await previewServer.startDevServer();
      return NextResponse.json(result);
    }

    if (action === "stop") {
      const result = await previewServer.stopDevServer();
      return NextResponse.json(result);
    }

    return NextResponse.json(
      { error: "Invalid action. Use ?action=start or ?action=stop" },
      { status: 400 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message },
      { status: 500 }
    );
  }
}
