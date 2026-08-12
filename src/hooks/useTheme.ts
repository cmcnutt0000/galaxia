"use client";

import { useState, useEffect, useCallback } from "react";
import { syncThemeToServer } from "@/lib/widget-store";

export type ThemeMode = "light" | "dark" | "system";
type ResolvedTheme = "light" | "dark";

const STORAGE_KEY = "galaxia-theme";

function getSystemTheme(): ResolvedTheme {
  if (typeof window === "undefined") return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

function resolveTheme(mode: ThemeMode): ResolvedTheme {
  return mode === "system" ? getSystemTheme() : mode;
}

function applyTheme(theme: ResolvedTheme) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.classList.remove("light", "dark");
  root.classList.add(theme);
  root.style.colorScheme = theme;
}

export function useTheme() {
  // Light is the default, matching the public site. "system" is still a valid
  // stored value from earlier versions, but nothing writes it any more — the
  // switcher only ever emits "light" or "dark".
  const [mode, setModeState] = useState<ThemeMode>("light");

  // Load saved preference on mount
  useEffect(() => {
    const saved = localStorage.getItem(STORAGE_KEY) as ThemeMode | null;
    const initial = saved || "light";
    setModeState(initial);
    applyTheme(resolveTheme(initial));

    // Only follow the OS for users who explicitly stored "system"; an absent
    // preference means light, so an OS change must not flip it.
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = () => {
      const current = localStorage.getItem(STORAGE_KEY) as ThemeMode | null;
      if (current === "system") {
        applyTheme(getSystemTheme());
      }
    };
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  const setMode = useCallback((newMode: ThemeMode) => {
    setModeState(newMode);
    localStorage.setItem(STORAGE_KEY, newMode);
    applyTheme(resolveTheme(newMode));
    syncThemeToServer(newMode);
  }, []);

  return { mode, setMode, resolved: resolveTheme(mode) };
}
