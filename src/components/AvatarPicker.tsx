"use client";

import { useState } from "react";
import { X, Check, Dices, ChevronLeft, ChevronRight } from "lucide-react";
import {
  AVATAR_VARIANTS,
  AVATAR_SHAPE_COLORS,
  AVATAR_COLORS,
  DEFAULT_SHAPE_COLOR,
  DEFAULT_BACKGROUND,
  avatarUrl,
  safeVariant,
  safeShapeColor,
  safeColor,
  type AvatarChoice,
} from "@/lib/avatar";

/**
 * Pick your thumb, its colour, and the colour behind it.
 *
 * Every preview is drawn from the seed the rest of Galaxia already uses (your
 * email), so what you see here is exactly what everyone else sees. The thumb
 * grid re-renders in whatever colours are currently picked, so you are always
 * choosing between the real options rather than a neutral sample.
 */

interface AvatarPickerProps {
  /** Email the picture is seeded from — the same seed every view uses. */
  seed: string;
  name: string;
  variant: number;
  shapeColor: string;
  color: string;
  onSave: (choice: { variant: number; shapeColor: string; color: string }) => Promise<void>;
  onClose: () => void;
}

function Swatch({
  color,
  active,
  onClick,
  title,
}: {
  color: string;
  active: boolean;
  onClick: () => void;
  title: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={`flex h-7 w-7 items-center justify-center rounded-full border-2 ${
        active ? "border-hblue-500" : "border-border hover:border-ring"
      }`}
      style={{ backgroundColor: `#${color}` }}
    >
      {active && <Check className="h-3.5 w-3.5 text-neutral-800/70" />}
    </button>
  );
}

export default function AvatarPicker({
  seed,
  name,
  variant,
  shapeColor,
  color,
  onSave,
  onClose,
}: AvatarPickerProps) {
  // An unset choice opens on the first of each palette, matching how the
  // member's avatar already renders everywhere else.
  const initial = {
    variant: safeVariant(variant),
    shapeColor: safeShapeColor(shapeColor) || DEFAULT_SHAPE_COLOR,
    color: safeColor(color) || DEFAULT_BACKGROUND,
  };
  const [picked, setPicked] = useState<Required<AvatarChoice>>(initial);
  const [saving, setSaving] = useState(false);

  // A page of thumbs at a time — every thumbnail is its own request to
  // DiceBear, so all 200 at once would be 200 of them. Opens on the page
  // holding whatever is already picked.
  const PER_PAGE = 24;
  const pageCount = Math.ceil(AVATAR_VARIANTS / PER_PAGE);
  const [page, setPage] = useState(() => Math.floor(safeVariant(variant) / PER_PAGE));
  const pageStart = page * PER_PAGE;
  const thumbs = Array.from(
    { length: Math.min(PER_PAGE, AVATAR_VARIANTS - pageStart) },
    (_, i) => pageStart + i
  );

  /** Jump to a random thumb, bringing its page along. */
  const shuffle = () => {
    const n = Math.floor(Math.random() * AVATAR_VARIANTS);
    setPicked((p) => ({ ...p, variant: n }));
    setPage(Math.floor(n / PER_PAGE));
  };

  const dirty =
    picked.variant !== initial.variant ||
    picked.shapeColor !== initial.shapeColor ||
    picked.color !== initial.color;

  const save = async () => {
    setSaving(true);
    try {
      await onSave({
        variant: picked.variant!,
        shapeColor: picked.shapeColor!,
        color: picked.color!,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-neutral-900/50 backdrop-blur-sm" onClick={onClose} />

      <div className="relative mx-4 flex max-h-[85vh] w-full max-w-sm flex-col rounded-xl border-2 border-border-strong bg-surface shadow-xl">
        <div className="flex shrink-0 items-center justify-between border-b border-border px-5 py-3">
          <h2 className="text-base font-semibold text-foreground">Your avatar</h2>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-muted hover:bg-surface-alt hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={avatarUrl(seed, picked, 96)} alt="" className="h-12 w-12 rounded-full" />
            <p className="min-w-0 truncate text-sm font-medium text-foreground">{name}</p>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <p className="text-xs font-medium text-muted">
                Thumb{" "}
                <span className="tabular-nums text-muted/60">
                  {picked.variant! + 1}/{AVATAR_VARIANTS}
                </span>
              </p>
              <button
                type="button"
                onClick={shuffle}
                className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-muted hover:bg-surface-alt hover:text-foreground"
              >
                <Dices className="h-3.5 w-3.5" />
                Shuffle
              </button>
            </div>

            <div className="grid grid-cols-6 gap-1.5">
              {thumbs.map((i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setPicked((p) => ({ ...p, variant: i }))}
                  title={`Thumb ${i + 1}`}
                  className={`rounded-lg border-2 p-0.5 ${
                    picked.variant === i
                      ? "border-hblue-500"
                      : "border-transparent hover:border-border"
                  }`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={avatarUrl(seed, { ...picked, variant: i }, 64)}
                    alt=""
                    className="h-8 w-8 rounded-full"
                  />
                </button>
              ))}
            </div>

            <div className="mt-2 flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                disabled={page === 0}
                className="rounded p-1 text-muted hover:bg-surface-alt hover:text-foreground disabled:opacity-30 disabled:hover:bg-transparent"
                title="Previous page"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="text-[11px] tabular-nums text-muted">
                {page + 1} / {pageCount}
              </span>
              <button
                type="button"
                onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
                disabled={page === pageCount - 1}
                className="rounded p-1 text-muted hover:bg-surface-alt hover:text-foreground disabled:opacity-30 disabled:hover:bg-transparent"
                title="Next page"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div>
            <p className="mb-1.5 text-xs font-medium text-muted">Thumb colour</p>
            <div className="flex flex-wrap gap-1.5">
              {AVATAR_SHAPE_COLORS.map((c) => (
                <Swatch
                  key={c}
                  color={c}
                  active={picked.shapeColor === c}
                  onClick={() => setPicked((p) => ({ ...p, shapeColor: c }))}
                  title={`#${c}`}
                />
              ))}
            </div>
          </div>

          <div>
            <p className="mb-1.5 text-xs font-medium text-muted">Background</p>
            <div className="flex flex-wrap gap-1.5">
              {AVATAR_COLORS.map((c) => (
                <Swatch
                  key={c}
                  color={c}
                  active={picked.color === c}
                  onClick={() => setPicked((p) => ({ ...p, color: c }))}
                  title={`#${c}`}
                />
              ))}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border px-5 py-3">
          <button
            onClick={onClose}
            className="rounded-lg px-3 py-1.5 text-sm font-medium text-muted hover:bg-surface-alt hover:text-foreground"
          >
            Cancel
          </button>
          <button
            onClick={() => void save()}
            disabled={!dirty || saving}
            className="hud-btn hud-btn--primary px-4 py-1.5 text-sm"
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
