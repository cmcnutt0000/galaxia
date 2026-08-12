"use client";

/**
 * client-side access context. HUDLayout puts the signed-in user's role and
 * view/edit grants here so any view can ask `useCanEdit("budget")` to decide
 * whether to show its edit controls. this is the UX layer only — the real
 * boundary is the server guard `requireView(view, { write: true })`; a view
 * that skips this check is not a security hole, just a stray disabled button.
 */

import { createContext, useContext } from "react";
import type { ViewMode } from "@/types/views";

interface AccessValue {
  role: "admin" | "member";
  allowedViews: ViewMode[];
  editableViews: ViewMode[];
}

const AccessContext = createContext<AccessValue>({
  role: "member",
  allowedViews: [],
  editableViews: [],
});

export function AccessProvider({
  value,
  children,
}: {
  value: AccessValue;
  children: React.ReactNode;
}) {
  return <AccessContext.Provider value={value}>{children}</AccessContext.Provider>;
}

/** whether the current user may edit (write to) a view. admins always can. */
export function useCanEdit(view: ViewMode): boolean {
  const access = useContext(AccessContext);
  return access.role === "admin" || access.editableViews.includes(view);
}
