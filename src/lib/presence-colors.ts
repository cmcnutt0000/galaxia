/**
 * Collaborator colours for presence dots, cursors and editor carets.
 *
 * Shared so one person is the same colour everywhere they appear. The mapping
 * is derived from the identifier by hash rather than from join order, so it is
 * stable across sessions and consistent between clients without coordination.
 *
 * These are the same six values used as project colours in lib/db.ts.
 */
export const USER_COLORS = [
  "#3b6ff5",
  "#2f8a42",
  "#d98d1f",
  "#7c6fb0",
  "#c77d8a",
  "#0b5e73",
];

export function pickUserColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return USER_COLORS[Math.abs(hash) % USER_COLORS.length];
}
