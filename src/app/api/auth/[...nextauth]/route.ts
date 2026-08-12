/**
 * NextAuth.js API route handler.
 * Handles /api/auth/* requests (sign in, callback, sign out, etc.)
 */

import { handlers } from "@/lib/auth";

export const { GET, POST } = handlers;
