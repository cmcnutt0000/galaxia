/**
 * Local development sign-in bypass.
 *
 * When BOTH conditions hold — the app is running in development AND
 * DEV_AUTH_BYPASS=true is set — the login page offers a one-click "Dev sign-in"
 * that logs you in as a local admin without Google OAuth. This is purely for
 * exploring the app locally.
 *
 * It can never activate in a production build: `NODE_ENV` is "production" there,
 * so the flag is false regardless of the env var. Do not set DEV_AUTH_BYPASS in
 * any deployed environment.
 */
export const DEV_AUTH_BYPASS =
  process.env.NODE_ENV === "development" && process.env.DEV_AUTH_BYPASS === "true";

/** The synthetic account the bypass signs you in as. */
export const DEV_USER = {
  id: "dev-user",
  email: "dev@localhost",
  name: "Dev Admin",
} as const;
