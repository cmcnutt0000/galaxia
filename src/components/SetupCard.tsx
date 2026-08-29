"use client";

/**
 * Shown in place of a tab whose integration isn't configured yet. Admins get a
 * button straight to Admin → Integrations; members are told who to ask.
 */

import { Plug, ArrowRight } from "lucide-react";
import { VIEW_REQUIREMENTS } from "@/lib/view-requirements";
import { SETTING_DEFS } from "@/lib/settings-schema";
import type { ViewMode } from "@/types/views";

export default function SetupCard({
  view,
  label,
  missingKeys,
  isAdmin,
  onOpenAdmin,
}: {
  view: ViewMode;
  label: string;
  missingKeys: string[];
  isAdmin: boolean;
  onOpenAdmin: () => void;
}) {
  const req = VIEW_REQUIREMENTS[view];
  const missingLabels = missingKeys.map(
    (k) => SETTING_DEFS.find((d) => d.key === k)?.label ?? k
  );

  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="hud-card w-full max-w-md p-8 text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-hblue-50">
          <Plug className="h-6 w-6 text-hblue-500" />
        </div>
        <h2 className="text-lg font-bold text-foreground">
          {label} needs setup
        </h2>
        <p className="mt-2 text-sm text-muted">
          {req?.help ?? `This tab connects to ${req?.service ?? "an external service"}.`}
        </p>

        {missingLabels.length > 0 && (
          <div className="mt-4 rounded-lg border border-border-light bg-surface-alt/50 p-3 text-left">
            <div className="text-[11px] font-semibold lowercase tracking-wide text-muted/70">
              Still needed
            </div>
            <ul className="mt-1.5 space-y-1">
              {missingLabels.map((l) => (
                <li key={l} className="text-sm text-foreground/90">
                  {l}
                </li>
              ))}
            </ul>
          </div>
        )}

        {isAdmin ? (
          <button
            onClick={onOpenAdmin}
            className="hud-btn hud-btn--primary mt-6 inline-flex items-center gap-1.5 px-4 py-2 text-sm"
          >
            Set up in Admin
            <ArrowRight className="h-4 w-4" />
          </button>
        ) : (
          <p className="mt-6 text-xs text-muted">
            Ask an admin to configure {req?.service ?? "this integration"} in
            Admin &rarr; Integrations.
          </p>
        )}
      </div>
    </div>
  );
}
