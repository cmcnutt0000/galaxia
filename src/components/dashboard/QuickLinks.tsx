"use client";

import { ExternalLink } from "lucide-react";

// No links by default - an instance adds its own (GitHub, live sites, tools).
const QUICK_LINKS: { label: string; href: string; color: string }[] = [];

export default function QuickLinks() {
  return (
    <div className="flex h-full flex-col p-4">
      {QUICK_LINKS.length === 0 ? (
        <div className="flex flex-1 items-center justify-center text-center text-xs text-muted">
          No quick links yet.
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {QUICK_LINKS.map((link) => (
            <a
              key={link.label}
              href={link.href}
              target="_blank"
              rel="noopener noreferrer"
              className="hud-btn hud-btn--secondary flex items-center gap-1.5 px-2.5 py-1.5 text-xs"
            >
              <ExternalLink className={`h-2.5 w-2.5 ${link.color}`} />
              {link.label}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
