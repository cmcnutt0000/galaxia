"use client";

/**
 * useDebouncedCallback - debounce a callback and expose `trigger`, `flush`, `cancel`.
 * The latest `fn` and latest arguments are always used, so it's safe to pass an inline
 * closure that captures changing state.
 *
 * - `trigger(...args)` (re)schedules a trailing invocation after `delay` ms
 * - `flush()` runs any pending invocation immediately (e.g. on manual Save / leave)
 * - `cancel()` drops any pending invocation without running it
 */

import { useEffect, useMemo, useRef } from "react";

export interface DebouncedCallback<A extends unknown[]> {
  trigger: (...args: A) => void;
  flush: () => void;
  cancel: () => void;
}

export function useDebouncedCallback<A extends unknown[]>(
  fn: (...args: A) => void,
  delay: number,
): DebouncedCallback<A> {
  const fnRef = useRef(fn);
  useEffect(() => { fnRef.current = fn; }, [fn]);

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingArgs = useRef<A | null>(null);

  // Stable controller; reads refs only inside callbacks (never during render).
  const controller = useMemo<DebouncedCallback<A>>(() => {
    const cancel = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      pendingArgs.current = null;
    };
    const fire = () => {
      timer.current = null;
      const args = pendingArgs.current;
      pendingArgs.current = null;
      if (args) fnRef.current(...args);
    };
    return {
      trigger: (...args: A) => {
        pendingArgs.current = args;
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(fire, delay);
      },
      flush: () => {
        if (timer.current) clearTimeout(timer.current);
        fire();
      },
      cancel,
    };
  }, [delay]);

  // Drop any pending timer on unmount (callers should flush first if needed).
  useEffect(() => controller.cancel, [controller]);

  return controller;
}
