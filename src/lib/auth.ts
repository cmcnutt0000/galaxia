/**
 * NextAuth.js v5 (beta) configuration.
 *
 * Google Workspace SSO with Calendar + Gmail scopes. Sign-in is gated by an
 * optional allowed domain (Admin → Integrations) AND the hud_users allowlist.
 */

import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import Credentials from "next-auth/providers/credentials";
import { getOrBootstrapUser, ensureAdminUser, allowedDomain } from "@/lib/access";
import { DEV_AUTH_BYPASS, DEV_USER } from "@/lib/dev-auth";

// Extend the session type to include accessToken
declare module "next-auth" {
  interface Session {
    accessToken?: string;
  }
}

export const { handlers, signIn, signOut, auth } = NextAuth({
  // Auth.js v5 reads AUTH_SECRET; accept NEXTAUTH_SECRET too so either name
  // works. A stable secret keeps sessions valid across restarts.
  secret: process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET,
  providers: [
    Google({
      clientId: process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
      authorization: {
        params: {
          scope:
            "openid email profile https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose",
          access_type: "offline",
          prompt: "consent",
        },
      },
    }),
    // Local development bypass only - never present in a production build.
    ...(DEV_AUTH_BYPASS
      ? [
          Credentials({
            id: "dev",
            name: "Dev sign-in",
            credentials: {},
            authorize: async () => ({ ...DEV_USER }),
          }),
        ]
      : []),
  ],
  callbacks: {
    async signIn({ profile, account, user }) {
      // Local dev bypass: log in as a local admin, guarded by NODE_ENV +
      // DEV_AUTH_BYPASS (see dev-auth.ts). Never reachable in production.
      if (DEV_AUTH_BYPASS && account?.provider === "dev") {
        const devEmail = user?.email || DEV_USER.email;
        try {
          await ensureAdminUser(devEmail, user?.name ?? DEV_USER.name);
        } catch (err) {
          console.error("[auth] dev admin upsert failed:", err);
        }
        return true;
      }

      const email = profile?.email;
      if (!email) return false;

      // Break-glass: an email listed in EMERGENCY_ADMIN_EMAIL is always allowed,
      // so a misconfigured allowlist or database can't lock everyone out.
      const emergency = (process.env.EMERGENCY_ADMIN_EMAIL || "")
        .split(",")
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean);
      if (emergency.includes(email.toLowerCase())) {
        // Make sure this account has an admin row so it can actually manage the
        // allowlist. Best-effort - a DB outage must not block the escape hatch.
        try {
          await ensureAdminUser(email, profile?.name ?? undefined);
        } catch (err) {
          console.error("[auth] emergency admin upsert failed:", err);
        }
        return true;
      }

      // Optional Google Workspace domain restriction (blank = any account).
      const domain = allowedDomain();
      if (domain && !email.endsWith(`@${domain}`)) {
        return false;
      }

      // Domain isn't enough - the email must be in the hud_users allowlist. On a
      // fresh install the first domain-valid sign-in bootstraps itself as admin.
      try {
        const hudUser = await getOrBootstrapUser(email, profile?.name ?? undefined);
        return hudUser !== null;
      } catch (err) {
        // Fail closed: if the access database is unreachable we can't verify the
        // allowlist, so deny sign-in. Use EMERGENCY_ADMIN_EMAIL to get back in.
        console.error("[auth] hud_users lookup failed, denying sign-in:", err);
        return false;
      }
    },
    async jwt({ token, account }) {
      // Persist the OAuth access_token and refresh_token on initial sign in
      if (account) {
        token.accessToken = account.access_token;
        token.refreshToken = account.refresh_token;
        token.expiresAt = account.expires_at;
      }

      // Refresh expired access tokens
      if (token.expiresAt && Date.now() / 1000 > (token.expiresAt as number) - 60) {
        if (token.refreshToken) {
          try {
            const res = await fetch("https://oauth2.googleapis.com/token", {
              method: "POST",
              headers: { "Content-Type": "application/x-www-form-urlencoded" },
              body: new URLSearchParams({
                client_id: process.env.GOOGLE_CLIENT_ID!,
                client_secret: process.env.GOOGLE_CLIENT_SECRET!,
                grant_type: "refresh_token",
                refresh_token: token.refreshToken as string,
              }),
            });
            const data = await res.json();
            if (data.access_token) {
              token.accessToken = data.access_token;
              token.expiresAt = Math.floor(Date.now() / 1000) + data.expires_in;
            }
          } catch (err) {
            console.error("[auth] Token refresh failed:", err);
          }
        }
      }

      return token;
    },
    async session({ session, token }) {
      // Make access token available to API routes via session
      session.accessToken = token.accessToken as string | undefined;
      return session;
    },
  },
  pages: {
    signIn: "/login",
    error: "/login",
  },
  trustHost: true,
});
