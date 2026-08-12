/**
 * Per-view API route guards.
 *
 * Usage in a route handler:
 *
 *   const gate = await requireView("budget");
 *   if (gate instanceof NextResponse) return gate;
 *   const { session, hudUser } = gate;
 *
 * `requireView` returns 401 when there's no session, 403 when the signed-in
 * user has no hud_users row or lacks the view. Admins pass every check.
 */

import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { canAccessView, canEditView, getHudUser, type HudUser } from "@/lib/access";
import type { ViewMode } from "@/types/views";
import type { Session } from "next-auth";

/**
 * A session that has cleared the gate. `user.email` is non-null by
 * construction — `gate()` returns 401 before this type is ever produced — so
 * callers can read it without re-narrowing.
 */
export type GatedSession = Session & {
  user: NonNullable<Session["user"]> & { email: string };
};

export interface GateContext {
  session: GatedSession;
  hudUser: HudUser;
}

async function gate(
  view: ViewMode | null,
  opts: { write?: boolean } = {}
): Promise<GateContext | NextResponse> {
  const session = await auth();
  if (!session?.user?.email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let hudUser: HudUser | null = null;
  try {
    hudUser = await getHudUser(session.user.email);
  } catch (e) {
    console.error("[access] hud_users lookup failed:", e);
    return NextResponse.json({ error: "Access check failed" }, { status: 500 });
  }
  if (!hudUser) {
    return NextResponse.json({ error: "No Galaxia access granted" }, { status: 403 });
  }
  if (view && !canAccessView(hudUser, view)) {
    return NextResponse.json({ error: `Access to "${view}" not granted` }, { status: 403 });
  }
  // A write needs edit rights on top of access; a view-only member is read-only.
  if (view && opts.write && !canEditView(hudUser, view)) {
    return NextResponse.json({ error: `Edit access to "${view}" not granted` }, { status: 403 });
  }
  return { session: session as GatedSession, hudUser };
}

/** Any approved Galaxia user (row in hud_users). */
export function requireHudUser(): Promise<GateContext | NextResponse> {
  return gate(null);
}

/**
 * Approved user with the given view enabled (admins always pass). Pass
 * `{ write: true }` on a mutating handler so a view-only member (access but no
 * edit right) is rejected with 403.
 */
export function requireView(
  view: ViewMode,
  opts?: { write?: boolean }
): Promise<GateContext | NextResponse> {
  return gate(view, opts);
}

/** Admin role only. */
export async function requireAdmin(): Promise<GateContext | NextResponse> {
  const result = await gate(null);
  if (result instanceof NextResponse) return result;
  if (result.hudUser.role !== "admin") {
    return NextResponse.json({ error: "Admin only" }, { status: 403 });
  }
  return result;
}
