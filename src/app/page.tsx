/**
 * Galaxia main page - chat-first interface with activity sidebar.
 * Protected: redirects to /login if not authenticated, and to
 * /login?error=AccessDenied if the account has no hud_users row
 * (e.g. access was revoked after sign-in).
 */

import { auth } from "@/lib/auth";
import { getHudUser, type HudUser } from "@/lib/access";
import { redirect } from "next/navigation";
import HUDLayout from "@/components/HUDLayout";

export default async function Home() {
  // A stale/undecryptable session cookie makes auth() throw; treat that as
  // logged-out and send them to sign in again rather than crashing the app.
  const session = await auth().catch(() => null);
  if (!session?.user?.email) {
    redirect("/login");
  }

  let hudUser: HudUser | null = null;
  let lookupFailed = false;
  try {
    hudUser = await getHudUser(session.user.email);
  } catch (err) {
    // Access DB unreachable - fail open (same policy as the signIn callback)
    // rather than locking the team out during a Turso outage.
    console.error("[page] hud_users lookup failed, allowing session:", err);
    lookupFailed = true;
  }
  if (!hudUser && !lookupFailed) {
    redirect("/login?error=AccessDenied");
  }

  return (
    <HUDLayout
      user={session.user}
      access={{
        role: hudUser?.role ?? "member",
        allowedViews: hudUser?.allowedViews ?? [],
        editableViews: hudUser?.editableViews ?? [],
      }}
    />
  );
}
