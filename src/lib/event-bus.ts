/**
 * Galaxia Event Bus - lightweight client-side event system for cross-system awareness.
 *
 * When things happen in Galaxia (task completed, PR merged, etc.), components emit
 * events that can trigger proactive AI suggestions.
 */

export type HUDEvent =
  | { type: "task_completed"; taskId: string; taskName: string; outputs: string[] }
  | { type: "newsletter_prompt"; taskId: string; taskName: string; link: string | null }
  | { type: "pr_merged"; prNumber: number; title: string; files: string[] }
  | { type: "article_published"; path: string; title: string }
  | { type: "newsletter_section_added"; newsletterId: string; sectionTitle: string };

type HUDEventHandler = (event: HUDEvent) => void;

const handlers = new Set<HUDEventHandler>();

/** Rate limiting: max 1 emit per key per 60 seconds. Task-scoped events key by
 *  task so completing several different tasks each prompts, while a duplicate
 *  update to the same task within the window is coalesced. */
const lastEmitted = new Map<string, number>();
const RATE_LIMIT_MS = 60_000;

export function emitHUDEvent(event: HUDEvent) {
  const now = Date.now();
  const key = "taskId" in event ? `${event.type}:${event.taskId}` : event.type;
  const last = lastEmitted.get(key) || 0;
  if (now - last < RATE_LIMIT_MS) return;
  lastEmitted.set(key, now);

  for (const handler of handlers) {
    try {
      handler(event);
    } catch {
      // Don't let a handler crash break the emitter
    }
  }
}

export function onHUDEvent(handler: HUDEventHandler): () => void {
  handlers.add(handler);
  return () => handlers.delete(handler);
}
