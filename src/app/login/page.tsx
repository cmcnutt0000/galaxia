/**
 * Login page - Google sign-in, gated by the optional allowed domain + the
 * hud_users allowlist.
 */

import { signIn, auth } from "@/lib/auth";
import { DEV_AUTH_BYPASS } from "@/lib/dev-auth";
import { getSetting } from "@/lib/settings-store";
import { ORG_DEFAULTS } from "@/lib/org-config";
import { allowedDomain } from "@/lib/access";
import { redirect } from "next/navigation";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  // A stale/undecryptable session cookie (e.g. after the secret changed) makes
  // auth() throw; treat that as logged-out so the page still renders and the
  // user can sign in again rather than hitting an error screen.
  const session = await auth().catch(() => null);
  if (session?.user && error !== "AccessDenied") {
    redirect("/");
  }

  const orgName = (await getSetting("ORG_NAME").catch(() => null)) || ORG_DEFAULTS.name;
  const orgTagline = (await getSetting("ORG_TAGLINE").catch(() => null)) || ORG_DEFAULTS.tagline;
  const domain = allowedDomain();

  return (
    <div className="flex min-h-screen items-center justify-center bg-background">
      <div className="hud-card w-full max-w-sm p-8">
        <div className="mb-6 text-center">
          <h1 className="text-2xl font-bold text-foreground">
            {orgName}
          </h1>
          <p className="mt-1 text-sm text-muted">
            {orgTagline}
          </p>
        </div>

        {error === "AccessDenied" && (
          <div className="mb-4 rounded-lg border-2 border-warning/50 bg-warning-light px-4 py-3 text-sm text-foreground">
            Your account hasn&apos;t been granted access yet. Ask an admin to
            add you in the Admin tab, then sign in again.
          </div>
        )}

        <form
          action={async () => {
            "use server";
            await signIn("google", { redirectTo: "/" });
          }}
        >
          <button
            type="submit"
            className="hud-btn hud-btn--secondary w-full px-4 py-3 text-sm"
          >
            <svg className="h-5 w-5" viewBox="0 0 24 24">
              <path
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"
                fill="#4285F4"
              />
              <path
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                fill="#34A853"
              />
              <path
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                fill="#FBBC05"
              />
              <path
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                fill="#EA4335"
              />
            </svg>
            Sign in with Google
          </button>
        </form>

        {DEV_AUTH_BYPASS && (
          <form
            action={async () => {
              "use server";
              await signIn("dev", { redirectTo: "/" });
            }}
            className="mt-3"
          >
            <button
              type="submit"
              className="hud-btn hud-btn--primary w-full px-4 py-3 text-sm"
            >
              Dev sign-in (local admin)
            </button>
            <p className="mt-2 text-center text-[11px] text-muted">
              Development only — bypasses Google OAuth
            </p>
          </form>
        )}

        <p className="mt-4 text-center text-xs text-muted">
          {domain ? `Restricted to @${domain}` : "Sign in with your Google account"}
        </p>
      </div>
    </div>
  );
}
