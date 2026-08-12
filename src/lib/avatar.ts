/**
 * Member avatars.
 *
 * Every face in Galaxia is a DiceBear "thumbs" SVG seeded by the person's
 * email, so nobody uploads a file and the same person is the same picture
 * everywhere. Three things are theirs to choose, stored on their `members` row
 * so the choice reaches everyone else's screen: which thumb, what colour the
 * thumb is, and what colour sits behind it.
 *
 * "Which thumb" is a seed suffix rather than a set of feature switches. The
 * thumbs style has one body shape and draws the face from the seed, so varying
 * the seed is what actually produces a different-looking thumb — and variant 0
 * is the bare email, which is exactly the picture everyone already has.
 *
 * Client-safe: pure string building, no database.
 *
 * Every stored value is validated on the way out as well as the way in. These
 * end up inside a URL used as an `<img src>`, so an unrecognised one falls back
 * to the default rather than being interpolated.
 */

const API = "https://api.dicebear.com/9.x/thumbs/svg";

/**
 * How many thumbs the picker offers. Variant 0 is the plain email seed.
 *
 * The set is this big because a thumb is a random draw from its seed, not a
 * menu of designed options — there is no shortlist worth curating, so the
 * picker scrubs through them instead of laying them all out.
 */
export const AVATAR_VARIANTS = 200;

/**
 * ROYGBIV, twice over. Both lists run in spectrum order and line up index for
 * index, but the thumb takes the saturated tone and the disc behind it the
 * tint of the same hue — picking red for both has to stay legible, and a red
 * thumb on a red ground would not be.
 */
export const AVATAR_SHAPE_COLORS: string[] = [
  "e03131", // red
  "f76707", // orange
  "f2b705", // yellow
  "2f9e44", // green
  "1971c2", // blue
  "4342b8", // indigo
  "9333ea", // violet
];

export const AVATAR_COLORS: string[] = [
  "f8d7d7", // red
  "ffe3c7", // orange
  "fdf0c2", // yellow
  "d3f0da", // green
  "d0e2f7", // blue
  "dcdcf7", // indigo
  "eddaf7", // violet
];

/** What a member with no stored pick reads as. */
export const DEFAULT_SHAPE_COLOR = AVATAR_SHAPE_COLORS[0];
export const DEFAULT_BACKGROUND = AVATAR_COLORS[0];

const SHAPE_SET = new Set(AVATAR_SHAPE_COLORS);
const COLOR_SET = new Set(AVATAR_COLORS);

/** The subset of a member this module needs — anything member-shaped fits. */
export interface AvatarSubject {
  email?: string | null;
  name?: string | null;
  avatarVariant?: number | null;
  avatarShapeColor?: string | null;
  avatarColor?: string | null;
}

/** A variant index inside the offered range, or 0. */
export function safeVariant(variant: number | null | undefined): number {
  if (typeof variant !== "number" || !Number.isInteger(variant)) return 0;
  return variant >= 0 && variant < AVATAR_VARIANTS ? variant : 0;
}

/** A palette thumb colour, or "" for the seed's own colour. */
export function safeShapeColor(color: string | null | undefined): string {
  return color && SHAPE_SET.has(color) ? color : "";
}

/** A palette background, or "" for the style's own default. */
export function safeColor(color: string | null | undefined): string {
  return color && COLOR_SET.has(color) ? color : "";
}

/**
 * The seed a variant draws from. Variant 0 is the bare identifier, so someone
 * who has never opened the picker keeps the picture they already had.
 */
export function variantSeed(base: string, variant: number | null | undefined): string {
  const n = safeVariant(variant);
  return n === 0 ? base : `${base}#${n}`;
}

export interface AvatarChoice {
  variant?: number | null;
  shapeColor?: string | null;
  color?: string | null;
}

/** Avatar URL for an explicit choice — used by the picker's previews. */
export function avatarUrl(base: string, choice: AvatarChoice, size = 24): string {
  const params = new URLSearchParams({
    seed: variantSeed(base || "user", choice.variant),
    size: String(size),
    radius: "50",
  });
  const shape = safeShapeColor(choice.shapeColor);
  if (shape) params.set("shapeColor", shape);
  const bg = safeColor(choice.color);
  if (bg) params.set("backgroundColor", bg);
  return `${API}?${params}`;
}

/**
 * Avatar URL for a member, honouring everything they picked. Someone who has
 * never opened the picker reads as the first colour of each palette rather
 * than whatever the seed happened to draw, so every member sits in the same
 * scheme and the picker opens on a real selection instead of a blank one.
 */
export function memberAvatar(subject: AvatarSubject, size = 24): string {
  return avatarUrl(
    subject.email || subject.name || "user",
    {
      variant: subject.avatarVariant,
      shapeColor: subject.avatarShapeColor || DEFAULT_SHAPE_COLOR,
      color: subject.avatarColor || DEFAULT_BACKGROUND,
    },
    size
  );
}

/**
 * Avatar for a bare seed — an email or id with no member row behind it. Always
 * the default look, since there is no stored choice to honour.
 */
export function seedAvatar(seed: string, size = 24): string {
  return avatarUrl(seed, {}, size);
}
