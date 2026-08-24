import posthog from "posthog-js";

/**
 * Initialize PostHog analytics.
 * Call this once on the client side (e.g., in a provider useEffect).
 *
 * Env vars (set in .env.local):
 *   NEXT_PUBLIC_POSTHOG_KEY   - PostHog project API key
 *   NEXT_PUBLIC_POSTHOG_HOST  - PostHog instance URL (e.g. https://us.i.posthog.com)
 */
export function initPostHog() {
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  const host = process.env.NEXT_PUBLIC_POSTHOG_HOST;

  if (!key || typeof window === "undefined") return;

  posthog.init(key, {
    api_host: host || "https://us.i.posthog.com",
    capture_pageview: false, // we handle this manually on route change
    capture_pageleave: true,
    persistence: "localStorage",
  });
}

export { posthog };
