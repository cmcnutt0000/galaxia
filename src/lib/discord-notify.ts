/**
 * Discord notifications - server-side only.
 *
 * Posts to incoming webhooks for task completions (Gantt/PM board, My Tasks)
 * and website PR events (Staging tab "Send for Review"). Separate from the
 * Feed → Zotero challenge bot in discord.ts (which uses a bot token); these
 * only need webhook URLs with no bot permissions.
 *
 * Env: DISCORD_TASK_WEBHOOK_URL - task completions
 *      DISCORD_PR_WEBHOOK_URL   - PR submitted/merged
 * Both are optional; each notifier no-ops when its webhook URL isn't set.
 */

import type { PMTask } from "@/types/pm";

// Discord requires a User-Agent on every request; Cloudflare 403s without one.
const USER_AGENT = "DiscordBot (Galaxia, 1.0)";
// U+2705 WHITE HEAVY CHECK MARK. Built from its codepoint so the source stays
// pure ASCII and the bytes can't be corrupted by an editor/tool re-encoding.
const CHECK = String.fromCodePoint(0x2705);
// U+1F4EC OPEN MAILBOX WITH RAISED FLAG - new PR submitted.
const MAILBOX = String.fromCodePoint(0x1f4ec);

function prWebhookUrl(): string {
  return process.env.DISCORD_PR_WEBHOOK_URL || "";
}

export function isNotifyConfigured(): boolean {
  return Boolean(process.env.DISCORD_TASK_WEBHOOK_URL);
}

/** "Ada" / "Ada & Bo" / "Ada, Bo & Cy" - null if no names. */
function joinNames(names: string[]): string | null {
  const clean = names.map((n) => n.trim()).filter(Boolean);
  if (clean.length === 0) return null;
  if (clean.length === 1) return clean[0];
  return `${clean.slice(0, -1).join(", ")} & ${clean[clean.length - 1]}`;
}

/**
 * Fire a completion message to the webhook, e.g.
 *   ✅ Alex Kim has completed Weekly Review in Marketing
 * Non-fatal: logs and returns on any failure so it never blocks the task
 * update or the impact-log write.
 */
export async function notifyTaskCompletion(
  task: PMTask,
  project: { identifier: string; name: string },
  assigneeNames: string[] = []
): Promise<void> {
  const webhookUrl = process.env.DISCORD_TASK_WEBHOOK_URL;
  if (!webhookUrl) return;

  const taskName = (task.name || "Untitled").trim();
  const who = joinNames(assigneeNames);
  const verb = assigneeNames.filter((n) => n.trim()).length > 1 ? "have" : "has";
  const sentence = who
    ? `${CHECK} ${who} ${verb} completed ${taskName} at ${project.identifier}`
    : `${CHECK} ${taskName} completed at ${project.identifier}`;

  try {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": USER_AGENT },
      body: JSON.stringify({ content: sentence.slice(0, 2000) }),
    });
    if (!res.ok) {
      console.error(
        `[discord-notify] webhook ${res.status}: ${(await res.text()).slice(0, 300)}`
      );
    }
  } catch (err) {
    console.error("[discord-notify] Failed to post completion:", err);
  }
}

/**
 * Announce a PR submitted from the website (Staging → "Send for Review"),
 * e.g. an embed titled "#42 - Update homepage hero" with who submitted it.
 * Non-fatal: logs and returns on any failure so it never blocks PR creation.
 * (Merge/"live" announcements come from the discord-pr-notify GitHub Action,
 * which sees every merge regardless of where it happened.)
 */
export async function notifyPRSubmitted(pr: {
  number: number;
  url: string;
  title: string;
  description?: string;
  submittedBy?: string | null;
}): Promise<void> {
  const webhookUrl = prWebhookUrl();
  if (!webhookUrl) return;

  const title = (pr.title || "Untitled change").trim();
  const who = (pr.submittedBy || "").trim();
  const description = (pr.description || "").trim();

  try {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": USER_AGENT },
      body: JSON.stringify({
        content: `${MAILBOX} New website PR submitted${who ? ` by **${who}**` : ""}`,
        embeds: [
          {
            title: `#${pr.number} - ${title}`.slice(0, 256),
            url: pr.url,
            description: description.slice(0, 1000) || undefined,
            color: 0x38687d,
            footer: { text: "Staging review" },
          },
        ],
      }),
    });
    if (!res.ok) {
      console.error(
        `[discord-notify] PR webhook ${res.status}: ${(await res.text()).slice(0, 300)}`
      );
    }
  } catch (err) {
    console.error("[discord-notify] Failed to post PR submission:", err);
  }
}
