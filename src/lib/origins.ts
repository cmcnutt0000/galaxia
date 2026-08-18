/**
 * Origin allowlisting shared by the public, CORS-bearing routes.
 *
 * The app's own origin is configured (NEXTAUTH_URL, plus any extra allowlist),
 * but local development runs on whatever port is free — 3000, then 3001, 3002, …
 * — so pinning to a single configured origin rejects the app on every other
 * port. In development (never in production) any localhost / 127.0.0.1 origin, on
 * any port, is treated as trusted.
 */

/** True for http://localhost:<port> or http://127.0.0.1:<port> (any port). */
export function isLocalhostOrigin(origin: string): boolean {
  try {
    const { hostname } = new URL(origin);
    return hostname === "localhost" || hostname === "127.0.0.1";
  } catch {
    return false;
  }
}

/** In development, any localhost origin counts as the app's own. Never in prod. */
export function isTrustedDevOrigin(origin: string): boolean {
  return process.env.NODE_ENV !== "production" && isLocalhostOrigin(origin);
}
