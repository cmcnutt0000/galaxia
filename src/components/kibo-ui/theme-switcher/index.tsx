"use client";

import { useControllableState } from "@radix-ui/react-use-controllable-state";
import { Moon, Sun } from "lucide-react";
import { motion } from "motion/react";
import { useCallback, useEffect, useState } from "react";
import { cn } from "@/lib/utils";

export type ThemeSwitcherProps = {
  value?: "light" | "dark" | "system";
  onChange?: (theme: "light" | "dark" | "system") => void;
  defaultValue?: "light" | "dark" | "system";
  className?: string;
};

export const ThemeSwitcher = ({
  value,
  onChange,
  defaultValue = "system",
  className,
}: ThemeSwitcherProps) => {
  const [theme, setTheme] = useControllableState({
    defaultProp: defaultValue,
    prop: value,
    onChange,
  });
  const [mounted, setMounted] = useState(false);

  const isDark = theme === "dark";

  const toggle = useCallback(() => {
    setTheme(isDark ? "light" : "dark");
  }, [isDark, setTheme]);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return null;
  }

  return (
    <button
      type="button"
      aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
      title={isDark ? "Switch to light mode" : "Switch to dark mode"}
      onClick={toggle}
      className={cn(
        "relative flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full ring-1 transition-colors",
        isDark
          ? "bg-zinc-700 ring-zinc-600 hover:bg-zinc-600"
          : "bg-amber-100 ring-amber-200 hover:bg-amber-200",
        className
      )}
    >
      <motion.span
        key="sun"
        className="absolute inset-0 flex items-center justify-center"
        initial={false}
        animate={{ opacity: isDark ? 0 : 1, rotate: isDark ? -90 : 0, scale: isDark ? 0.5 : 1 }}
        transition={{ duration: 0.25, ease: "easeInOut" }}
      >
        <Sun className="h-4 w-4 text-amber-500" />
      </motion.span>
      <motion.span
        key="moon"
        className="absolute inset-0 flex items-center justify-center"
        initial={false}
        animate={{ opacity: isDark ? 1 : 0, rotate: isDark ? 0 : 90, scale: isDark ? 1 : 0.5 }}
        transition={{ duration: 0.25, ease: "easeInOut" }}
      >
        <Moon className="h-4 w-4 text-blue-200" />
      </motion.span>
    </button>
  );
};
