/**
 * Mint a short-lived Deepgram token for a browser WebSocket connection.
 *
 * POST /api/notes/deepgram-token  →  { token, expiresIn }
 *
 * The secret DEEPGRAM_API_KEY never leaves the server. The browser uses the
 * returned JWT (30s TTL) only to open the wss://api.deepgram.com/v1/listen
 * connection; once open, the socket stays alive for the full recording.
 */

import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { env } from "@/lib/env";

export const runtime = "nodejs";

export async function POST() {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!env.DEEPGRAM_API_KEY) {
    return NextResponse.json(
      { error: "DEEPGRAM_API_KEY is not configured on the server." },
      { status: 500 },
    );
  }

  try {
    const res = await fetch("https://api.deepgram.com/v1/auth/grant", {
      method: "POST",
      headers: { Authorization: `Token ${env.DEEPGRAM_API_KEY}` },
    });
    if (!res.ok) {
      const err = await res.text();
      return NextResponse.json({ error: `Deepgram grant: ${err.slice(0, 200)}` }, { status: 502 });
    }
    const data = await res.json();
    return NextResponse.json({ token: data.access_token, expiresIn: data.expires_in });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Token grant failed" },
      { status: 500 },
    );
  }
}
