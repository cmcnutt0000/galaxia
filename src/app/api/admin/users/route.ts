/**
 * Admin user management API (Admin tab).
 *
 * GET    /api/admin/users            — list all Galaxia users
 * POST   /api/admin/users            — add { email, name?, role?, allowedViews?, editableViews? }
 * PATCH  /api/admin/users            — update { email, name?, role?, allowedViews?, editableViews? }
 * DELETE /api/admin/users?email=...  — remove a user
 *
 * All methods are admin-only. Self-demotion and self-deletion are blocked so
 * the last admin can't lock themselves out.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/require-view";
import {
  addHudUser,
  listHudUsers,
  removeHudUser,
  updateHudUser,
  type HudRole,
} from "@/lib/access";
import type { ViewMode } from "@/types/views";

export async function GET() {
  const gate = await requireAdmin();
  if (gate instanceof NextResponse) return gate;

  try {
    return NextResponse.json(await listHudUsers());
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to list users" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const gate = await requireAdmin();
  if (gate instanceof NextResponse) return gate;

  try {
    const body = (await req.json()) as {
      email?: string;
      name?: string;
      role?: HudRole;
      allowedViews?: ViewMode[];
      editableViews?: ViewMode[];
    };
    if (!body.email?.trim()) {
      return NextResponse.json({ error: "Email is required" }, { status: 400 });
    }
    const user = await addHudUser({
      email: body.email,
      name: body.name,
      role: body.role,
      allowedViews: body.allowedViews,
      editableViews: body.editableViews,
    });
    return NextResponse.json(user);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to add user" },
      { status: 400 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  const gate = await requireAdmin();
  if (gate instanceof NextResponse) return gate;

  try {
    const body = (await req.json()) as {
      email?: string;
      name?: string;
      role?: HudRole;
      allowedViews?: ViewMode[];
      editableViews?: ViewMode[];
    };
    const email = body.email?.trim().toLowerCase();
    if (!email) {
      return NextResponse.json({ error: "Email is required" }, { status: 400 });
    }
    const self = gate.session.user?.email?.toLowerCase();
    if (email === self && body.role === "member") {
      return NextResponse.json(
        { error: "You can't demote your own admin account" },
        { status: 400 }
      );
    }
    const user = await updateHudUser(email, {
      name: body.name,
      role: body.role,
      allowedViews: body.allowedViews,
      editableViews: body.editableViews,
    });
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }
    return NextResponse.json(user);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to update user" },
      { status: 400 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const gate = await requireAdmin();
  if (gate instanceof NextResponse) return gate;

  const email = req.nextUrl.searchParams.get("email")?.trim().toLowerCase();
  if (!email) {
    return NextResponse.json({ error: "Email is required" }, { status: 400 });
  }
  if (email === gate.session.user?.email?.toLowerCase()) {
    return NextResponse.json(
      { error: "You can't remove your own account" },
      { status: 400 }
    );
  }
  try {
    await removeHudUser(email);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to remove user" },
      { status: 500 }
    );
  }
}
