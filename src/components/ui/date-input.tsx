"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * DateInput — wraps a native date input so clicking anywhere opens the picker.
 * Drop-in replacement for <input type="date" />.
 */
const DateInput = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, onClick, ...props }, ref) => {
  const innerRef = React.useRef<HTMLInputElement>(null);
  const combinedRef = (node: HTMLInputElement | null) => {
    (innerRef as React.MutableRefObject<HTMLInputElement | null>).current = node;
    if (typeof ref === "function") ref(node);
    else if (ref) (ref as React.MutableRefObject<HTMLInputElement | null>).current = node;
  };

  const handleClick = (e: React.MouseEvent<HTMLInputElement>) => {
    try { innerRef.current?.showPicker(); } catch { /* not supported */ }
    onClick?.(e);
  };

  return (
    <input
      type="date"
      ref={combinedRef}
      className={cn("cursor-pointer", className)}
      onClick={handleClick}
      {...props}
    />
  );
});

DateInput.displayName = "DateInput";

export { DateInput };
