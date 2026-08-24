/**
 * Image helper for vision input.
 *
 * Phone photos and high-res screenshots routinely exceed Claude's vision input
 * limits (file size / dimensions), which made the receipt scanner skip them.
 * `fitImageForVision` downscales an oversized image to Anthropic's recommended
 * long-edge cap and re-encodes it as JPEG so it always fits.
 *
 * This is only ever applied to the bytes SENT to the model - the original file
 * is what gets stored on approval, so receipts keep their full resolution. The
 * Drive scanner caches extraction results per file, so a given image is only
 * ever downscaled once (and never again unless it changes in Drive).
 *
 * Server-only. sharp is libvips-backed (low memory, streaming) and installs the
 * correct native binary in Vercel's Linux build.
 */

import sharp from "sharp";

// Anthropic downsizes anything past ~1568px on the long edge anyway, so there's
// no benefit to sending larger - this both fits the limit and cuts tokens/cost.
const MAX_EDGE = 1568;
// Re-encode even non-oversized images once they're this big, to stay well under
// the per-image payload limit (e.g. a 1200px-wide but 5MB PNG screenshot).
const SAFE_BYTES = 4 * 1024 * 1024;

export interface FittedImage {
  buf: Buffer;
  mediaType: string;
  downscaled: boolean;
}

/**
 * Return image bytes safe to send to the vision API. PDFs and non-images pass
 * through untouched. If sharp fails for any reason, the original is returned so
 * a resize problem never blocks extraction.
 */
export async function fitImageForVision(buf: Buffer, mediaType: string): Promise<FittedImage> {
  if (!/^image\//i.test(mediaType)) return { buf, mediaType, downscaled: false };
  try {
    const img = sharp(buf, { failOn: "none" });
    const meta = await img.metadata();
    const oversized =
      (meta.width ?? 0) > MAX_EDGE || (meta.height ?? 0) > MAX_EDGE || buf.length > SAFE_BYTES;
    if (!oversized) return { buf, mediaType, downscaled: false };

    const out = await img
      .rotate() // bake in EXIF orientation so rotated phone photos read upright
      .resize(MAX_EDGE, MAX_EDGE, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 82 })
      .toBuffer();
    return { buf: out, mediaType: "image/jpeg", downscaled: true };
  } catch {
    return { buf, mediaType, downscaled: false };
  }
}
