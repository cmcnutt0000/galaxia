/**
 * Agent tool introspection.
 *
 * GET /api/agent-tools
 *
 * Returns the tool surface as *this* caller would receive it, which is the
 * quickest way to answer "why won't the agent do X for me" - a tool missing
 * here means the caller lacks that tab, not that the tool is broken.
 *
 * Importing the registry also runs its structural validation, so a bad tool
 * definition surfaces here rather than mid-conversation.
 */

import { NextResponse } from "next/server";
import { requireHudUser } from "@/lib/require-view";
import { allTools, toolsFor } from "@/lib/agent";

export async function GET() {
  const gate = await requireHudUser();
  if (gate instanceof NextResponse) return gate;
  const { hudUser } = gate;

  const access = {
    role: hudUser.role,
    allowedViews: hudUser.allowedViews,
    editableViews: hudUser.editableViews,
  };
  const available = toolsFor(access);

  const summarize = (list: ReturnType<typeof allTools>) =>
    list
      .map((t) => ({ name: t.name, view: t.view, risk: t.risk }))
      .sort((a, b) => a.name.localeCompare(b.name));

  return NextResponse.json({
    user: { email: hudUser.email, role: hudUser.role },
    total: allTools().length,
    availableToYou: available.length,
    byRisk: {
      read: available.filter((t) => t.risk === "read").length,
      write: available.filter((t) => t.risk === "write").length,
      destructive: available.filter((t) => t.risk === "destructive").length,
    },
    tools: summarize(available),
    withheld: summarize(
      allTools().filter((t) => !available.some((a) => a.name === t.name)),
    ),
  });
}
