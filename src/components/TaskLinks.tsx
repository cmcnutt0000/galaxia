"use client";

import { Fragment } from "react";
import type { TaskLink } from "@/types/pm";

/** Clean display label for a link — its fetched title, else the hostname. */
export function linkLabel(link: TaskLink): string {
  if (link.title) return link.title;
  try {
    return new URL(link.url).hostname.replace(/^www\./, "");
  } catch {
    return link.url;
  }
}

/**
 * Renders a task's reference links as clickable labels separated by " | ".
 * Shows the full label (wrapping when needed) rather than truncating. Clicks
 * open in a new tab and never bubble (so they don't trigger a row/card click
 * that opens the task).
 */
export default function TaskLinks({
  links,
  className = "",
}: {
  links?: TaskLink[];
  className?: string;
}) {
  if (!links || links.length === 0) return null;
  return (
    <div className={`text-xs leading-snug break-words ${className}`}>
      {links.map((link, i) => (
        <Fragment key={i}>
          {i > 0 && <span className="px-1 text-muted/40">|</span>}
          <a
            href={link.url}
            target="_blank"
            rel="noopener noreferrer"
            title={link.url}
            onClick={(e) => e.stopPropagation()}
            className="text-hblue-600 hover:text-hblue-700 hover:underline"
          >
            {linkLabel(link)}
          </a>
        </Fragment>
      ))}
    </div>
  );
}
