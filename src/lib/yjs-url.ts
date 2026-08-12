/**
 * Resolve the Yjs collaboration server URL on the client.
 *
 * The root layout injects the Admin-configured value as `window.__GALAXIA_YJS_URL`
 * before hydration (see app/layout.tsx). This lets the URL be set at runtime in
 * Admin → Integrations instead of only through the build-time
 * NEXT_PUBLIC_YJS_WS_URL environment variable, which is used as a fallback.
 */
export function getYjsUrl(): string {
  if (typeof window !== "undefined") {
    const injected = (window as unknown as { __GALAXIA_YJS_URL?: string }).__GALAXIA_YJS_URL;
    if (injected) return injected;
  }
  return process.env.NEXT_PUBLIC_YJS_WS_URL || "";
}
