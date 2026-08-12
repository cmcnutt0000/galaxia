/**
 * Calendar event API routes.
 *
 * PATCH /api/calendar/[id]   — Update an event
 * DELETE /api/calendar/[id]  — Delete an event
 */

import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import * as calendar from "@/lib/tools/calendar";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user || !session.accessToken) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const body = await req.json();

  try {
    const event = await calendar.updateEvent(session.accessToken, {
      eventId: id,
      ...body,
    });
    return NextResponse.json(event);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to update event" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user || !session.accessToken) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;

  try {
    await calendar.deleteEvent(session.accessToken, id);
    return NextResponse.json({ deleted: true });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to delete event" },
      { status: 500 }
    );
  }
}
