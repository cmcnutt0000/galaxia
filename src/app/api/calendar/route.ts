/**
 * Calendar API routes.
 *
 * GET /api/calendar         - List upcoming events
 * POST /api/calendar        - Create a new event
 */

import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import * as calendar from "@/lib/tools/calendar";

export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user || !session.accessToken) {
    return NextResponse.json(
      { error: "Unauthorized - calendar access requires re-login" },
      { status: 401 }
    );
  }

  const days = parseInt(req.nextUrl.searchParams.get("days") || "14", 10);
  const query = req.nextUrl.searchParams.get("q");

  try {
    const events = query
      ? await calendar.searchEvents(session.accessToken, query, days)
      : await calendar.listUpcomingEvents(session.accessToken, days);
    return NextResponse.json(events);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to fetch events" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user || !session.accessToken) {
    return NextResponse.json(
      { error: "Unauthorized - calendar access requires re-login" },
      { status: 401 }
    );
  }

  const body = await req.json();

  try {
    const event = await calendar.createEvent(session.accessToken, body);
    return NextResponse.json(event);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to create event" },
      { status: 500 }
    );
  }
}
