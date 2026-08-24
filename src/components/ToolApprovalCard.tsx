"use client";

import { useState } from "react";
import {
  AlertTriangle,
  ShieldAlert,
  Trash2,
  GitMerge,
  CalendarX,
  Receipt,
  Stamp,
  Check,
  X,
} from "lucide-react";
import { MANAGEABLE_VIEWS } from "@/types/views";

/**
 * The confirmation gate for a paused agent turn.
 *
 * The loop stops before running anything when a destructive tool comes up and
 * hands the calls back over SSE. This card is where a person decides. It never
 * decides for them: nothing is preselected, and the card locks itself the
 * moment a decision goes out so a second click can't resubmit the batch.
 */

/** Mirrors `PendingApproval` in lib/agent/loop.ts. Kept local so this stays client-only. */
export interface PendingApproval {
  id: string;
  name: string;
  input: Record<string, unknown>;
  view: string | null;
}

export interface ApprovalDecision {
  approved: string[];
  declined: string[];
}

type Choice = "approve" | "decline";

// ---------------------------------------------------------------------------
// Per-tool copy
// ---------------------------------------------------------------------------

/**
 * What each destructive tool actually does, in a person's terms.
 *
 * `consequence` is condensed from the tool's own description in
 * lib/agent/defs/*.ts - the model and the operator should be reading the same
 * warning. `reversible` splits the genuine one-way doors (hard deletes, a merge
 * to main, writes into the books) from the soft deletes that land in a trash
 * someone can dig them out of.
 */
interface ToolCopy {
  title: string;
  consequence: string;
  reversible: boolean;
  Icon: typeof Trash2;
}

const TOOL_COPY: Record<string, ToolCopy> = {
  pm_delete_task: {
    title: "Delete task",
    consequence:
      "Permanently deletes this task. Tasks have no trash, so this cannot be undone. Setting the task to Cancelled would take it off the board without losing it.",
    reversible: false,
    Icon: Trash2,
  },
  crm_delete_contact: {
    title: "Delete contact",
    consequence:
      "Permanently deletes this CRM contact. Contacts have no trash, and any deal or grant pointing at this contact is left with a dangling reference.",
    reversible: false,
    Icon: Trash2,
  },
  whiteboard_delete: {
    title: "Delete whiteboard",
    consequence:
      "Permanently deletes this board and everything drawn on it. Whiteboards have no trash and the scene cannot be reconstructed.",
    reversible: false,
    Icon: Trash2,
  },
  calendar_delete_event: {
    title: "Delete calendar event",
    consequence:
      "The event is gone for everyone on it and attendees are notified of the cancellation. There is no undo.",
    reversible: false,
    Icon: CalendarX,
  },
  github_merge_pr: {
    title: "Merge pull request into main",
    consequence:
      "Squash-merges into main, which auto-deploys the live sites. The change is public within minutes and cannot be cleanly undone - reverting means a new PR on top.",
    reversible: false,
    Icon: GitMerge,
  },
  receipts_approve: {
    title: "Attach receipt to the budget sheet",
    consequence:
      "Uploads the file to permanent storage and writes a live hyperlink into the budget sheet's receipt column. This is the moment the receipt becomes part of the books, and there is no undo from here.",
    reversible: false,
    Icon: Receipt,
  },
  receipts_ic_review: {
    title: "Record internal-controls sign-off",
    consequence:
      "Stamps this reviewer's name, checkboxes, and today's date into the budget sheet. It is an audit signature standing in for a human, so the reviewer must be the person who actually said so.",
    reversible: false,
    Icon: Stamp,
  },
  notes_delete: {
    title: "Trash meeting note",
    consequence:
      "Soft delete: the note leaves the list but stays recoverable from the Notes tab's trash.",
    reversible: true,
    Icon: Trash2,
  },
  pm_delete_wiki_page: {
    title: "Trash wiki page",
    consequence:
      "The page leaves every listing but is recoverable from the Wiki tab's trash. Confirm it is genuinely obsolete rather than merely out of date - an edit is usually the better fix.",
    reversible: true,
    Icon: Trash2,
  },
};

function copyFor(name: string): ToolCopy {
  return (
    TOOL_COPY[name] ?? {
      title: name.replace(/_/g, " "),
      consequence:
        "This tool is registered as destructive: it deletes data, ships code, spends money, or writes somewhere outside Galaxia. Check the arguments below before approving.",
      reversible: false,
      Icon: AlertTriangle,
    }
  );
}

const VIEW_LABELS: Record<string, string> = Object.fromEntries(
  MANAGEABLE_VIEWS.map((v) => [v.id, v.label]),
);

// ---------------------------------------------------------------------------
// Argument rendering
// ---------------------------------------------------------------------------

/** Words that read wrong in sentence case when a key is humanized. */
const ACRONYMS: Record<string, string> = {
  id: "ID",
  ids: "IDs",
  pr: "PR",
  url: "URL",
  ic: "IC",
};

function humanizeKey(key: string): string {
  const words = key.split("_").map((w) => ACRONYMS[w] ?? w);
  const joined = words.join(" ");
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}

interface RenderedValue {
  text: string;
  /** Long or structured values get a scrollable mono block instead of a line. */
  block: boolean;
}

function renderValue(value: unknown): RenderedValue {
  if (value === null || value === undefined || value === "") {
    return { text: "-", block: false };
  }
  if (typeof value === "boolean") {
    return { text: value ? "yes" : "no", block: false };
  }
  if (typeof value === "number") {
    return { text: String(value), block: false };
  }
  if (typeof value === "string") {
    return { text: value, block: value.includes("\n") || value.length > 160 };
  }
  if (Array.isArray(value)) {
    const primitives = value.every(
      (v) => typeof v === "string" || typeof v === "number" || typeof v === "boolean",
    );
    if (primitives) return { text: value.join(", "), block: false };
    return {
      text: `${value.length} ${value.length === 1 ? "entry" : "entries"}\n${JSON.stringify(value, null, 2)}`,
      block: true,
    };
  }
  return { text: JSON.stringify(value, null, 2), block: true };
}

function ArgumentList({ input }: { input: Record<string, unknown> }) {
  const entries = Object.entries(input);
  if (entries.length === 0) {
    return <p className="text-[11px] italic text-muted">No arguments.</p>;
  }
  return (
    <dl className="space-y-1">
      {entries.map(([key, value]) => {
        const { text, block } = renderValue(value);
        return (
          <div
            key={key}
            className={block ? "text-[11px]" : "flex gap-2 text-[11px]"}
          >
            <dt className="shrink-0 font-medium text-muted">{humanizeKey(key)}</dt>
            {block ? (
              <dd className="mt-0.5">
                <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-words rounded border border-border-light bg-surface-alt px-2 py-1 font-mono text-[10px] leading-relaxed text-foreground">
                  {text}
                </pre>
              </dd>
            ) : (
              <dd className="min-w-0 break-words text-foreground">{text}</dd>
            )}
          </div>
        );
      })}
    </dl>
  );
}

// ---------------------------------------------------------------------------
// Card
// ---------------------------------------------------------------------------

interface ToolApprovalCardProps {
  pending: PendingApproval[];
  /**
   * Set once the decision has gone back to the server. Present means the card
   * is history: it renders the outcome and takes no more input.
   */
  decision?: ApprovalDecision;
  onDecide: (approved: string[], declined: string[]) => void;
}

export default function ToolApprovalCard({
  pending,
  decision,
  onDecide,
}: ToolApprovalCardProps) {
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [submitted, setSubmitted] = useState(false);

  if (pending.length === 0) return null;

  const locked = submitted || !!decision;

  // Once locked, the server's copy of the decision is the truth to display.
  const finalChoice = (id: string): Choice | undefined => {
    if (decision) {
      if (decision.approved.includes(id)) return "approve";
      if (decision.declined.includes(id)) return "decline";
      return undefined;
    }
    return choices[id];
  };

  const decidedCount = pending.filter((p) => choices[p.id]).length;
  const allDecided = decidedCount === pending.length;
  const approveCount = pending.filter((p) => choices[p.id] === "approve").length;
  const declineCount = decidedCount - approveCount;

  function setAll(choice: Choice) {
    if (locked) return;
    const next: Record<string, Choice> = {};
    for (const p of pending) next[p.id] = choice;
    setChoices(next);
  }

  function submit() {
    if (locked || !allDecided) return;
    setSubmitted(true);
    onDecide(
      pending.filter((p) => choices[p.id] === "approve").map((p) => p.id),
      pending.filter((p) => choices[p.id] === "decline").map((p) => p.id),
    );
  }

  const submitLabel =
    approveCount === 0
      ? `Decline ${declineCount === 1 ? "this action" : "all actions"}`
      : declineCount === 0
        ? `Run ${approveCount} ${approveCount === 1 ? "action" : "actions"}`
        : `Run ${approveCount}, decline ${declineCount}`;

  return (
    <div className="mt-3 overflow-hidden rounded-lg border border-danger/50 bg-surface">
      <div className="flex items-center gap-2 border-b border-danger/30 bg-danger-light/50 px-3 py-2">
        <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-danger" />
        <p className="text-[11px] font-bold text-foreground">
          {locked
            ? "Decision sent"
            : pending.length === 1
              ? "This action needs your approval"
              : `${pending.length} actions need your approval`}
        </p>
        {!locked && (
          <p className="ml-auto text-[10px] text-muted">
            Nothing runs until you decide.
          </p>
        )}
      </div>

      <div className="flex flex-col divide-y divide-border-light">
        {pending.map((call) => {
          const { title, consequence, reversible, Icon } = copyFor(call.name);
          const choice = finalChoice(call.id);
          const viewLabel = call.view ? (VIEW_LABELS[call.view] ?? call.view) : null;

          return (
            <div
              key={call.id}
              className={`px-3 py-2.5 ${
                locked && choice === "decline" ? "opacity-50" : ""
              }`}
            >
              <div className="flex items-start gap-2">
                <Icon
                  className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                    reversible ? "text-amber-500" : "text-danger"
                  }`}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="text-xs font-semibold text-foreground">{title}</p>
                    {viewLabel && (
                      <span className="rounded-full border border-border bg-surface-alt px-1.5 py-px text-[9px] font-medium text-muted">
                        {viewLabel} tab
                      </span>
                    )}
                    <span
                      className={`rounded-full px-1.5 py-px text-[9px] font-medium ${
                        reversible
                          ? "bg-amber-100 text-amber-700"
                          : "bg-danger-light text-danger"
                      }`}
                    >
                      {reversible ? "Recoverable" : "No undo"}
                    </span>
                  </div>

                  <p className="mt-1 text-[11px] leading-relaxed text-muted">
                    {consequence}
                  </p>

                  <div className="mt-1.5 rounded-md bg-surface-alt/60 px-2 py-1.5">
                    <ArgumentList input={call.input} />
                  </div>

                  <p className="mt-1 font-mono text-[9px] text-muted-light">
                    {call.name}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  {locked ? (
                    choice === "approve" ? (
                      <span className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-success">
                        <Check className="h-3 w-3" />
                        Approved
                      </span>
                    ) : (
                      <span className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-muted">
                        <X className="h-3 w-3" />
                        Declined
                      </span>
                    )
                  ) : (
                    <>
                      <button
                        type="button"
                        aria-pressed={choice === "approve"}
                        onClick={() =>
                          setChoices((prev) => ({ ...prev, [call.id]: "approve" }))
                        }
                        className={`rounded border px-2 py-0.5 text-[10px] font-medium transition-colors ${
                          choice === "approve"
                            ? "border-danger bg-danger text-white"
                            : "border-border text-muted hover:border-danger/50 hover:text-foreground"
                        }`}
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        aria-pressed={choice === "decline"}
                        onClick={() =>
                          setChoices((prev) => ({ ...prev, [call.id]: "decline" }))
                        }
                        className={`rounded border px-2 py-0.5 text-[10px] font-medium transition-colors ${
                          choice === "decline"
                            ? "border-neutral-600 bg-neutral-600 text-white"
                            : "border-border text-muted hover:border-neutral-400 hover:text-foreground"
                        }`}
                      >
                        Decline
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {!locked && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border-light bg-surface-alt/40 px-3 py-2">
          {pending.length > 1 && (
            <>
              <button
                type="button"
                onClick={() => setAll("approve")}
                className="rounded px-1.5 py-0.5 text-[10px] font-medium text-muted transition-colors hover:text-foreground"
              >
                Approve all
              </button>
              <button
                type="button"
                onClick={() => setAll("decline")}
                className="rounded px-1.5 py-0.5 text-[10px] font-medium text-muted transition-colors hover:text-foreground"
              >
                Decline all
              </button>
            </>
          )}
          <p className="text-[10px] text-muted">
            {allDecided
              ? "Confirm to continue."
              : `${pending.length - decidedCount} still undecided.`}
          </p>
          <button
            type="button"
            onClick={submit}
            disabled={!allDecided}
            className={`ml-auto rounded px-2.5 py-1 text-[10px] font-semibold text-white transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
              approveCount > 0
                ? "bg-danger hover:bg-danger/85"
                : "bg-neutral-600 hover:bg-neutral-700"
            }`}
          >
            {submitLabel}
          </button>
        </div>
      )}
    </div>
  );
}
