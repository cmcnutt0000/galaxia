/**
 * Unsaved-changes guard shared by the CRM, Grants, and Partnerships forms.
 *
 * Each form registers its dirty state under a unique key via
 * useUnsavedWarning(). Anything that navigates away — cancel buttons,
 * clicking a different row, closing a modal, switching Galaxia tabs
 * (HUDLayout.setViewMode), or leaving the page — asks "Are you sure?"
 * first, but only while at least one form actually has unsaved input.
 */

import { useEffect } from "react";

const DISCARD_PROMPT =
  "Are you sure? You have unsaved changes that will be lost.";

// Keys of forms that currently hold unsaved input. Module-scoped so
// HUDLayout can check it without threading state through every view.
const dirtySources = new Set<string>();

/** True if any registered form has unsaved input. */
export function hasUnsavedChanges(): boolean {
  return dirtySources.size > 0;
}

/**
 * Native confirm for discarding unsaved input. Returns true when it's OK to
 * proceed (nothing unsaved, or the user accepted losing it).
 */
export function confirmDiscardUnsaved(): boolean {
  return window.confirm(DISCARD_PROMPT);
}

/**
 * True if any of `keys` differ between two records. Use this — not a whole-object
 * `JSON.stringify(a) !== JSON.stringify(b)` — to decide if an edit form is dirty:
 * the live record carries server-managed fields (updatedAt, version) that a
 * realtime refresh or a save bumps, which would otherwise flip a pristine form
 * to "dirty" and pop a spurious "unsaved changes?" prompt.
 */
export function fieldsDiffer<T>(a: T, b: T, keys: (keyof T)[]): boolean {
  return keys.some((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
}

/**
 * Register a form's dirty state while it's mounted, and warn on browser
 * unload (close/refresh/external nav) while dirty. Unmounting clears the
 * registration — by then the in-app guard has already run or the form saved.
 */
export function useUnsavedWarning(key: string, dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return;
    dirtySources.add(key);
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // Chrome requires returnValue to be set for the native prompt to show.
      e.returnValue = DISCARD_PROMPT;
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      dirtySources.delete(key);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [key, dirty]);
}
