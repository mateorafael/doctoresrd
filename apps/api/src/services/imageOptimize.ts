/**
 * Server-side image optimisation for every upload (profile photos, patient / dependent / facility
 * photos and image attachments of record entries). Uses sharp (free, prebuilt binaries):
 *
 *  - strips EXIF / GPS / ICC metadata (auto-rotates from EXIF first, so the picture keeps its orientation),
 *  - caps the dimensions (never enlarges),
 *  - re-encodes to WebP.
 *
 * Idempotent and conservative: an image that is already within the caps, carries no metadata and is
 * small is stored untouched, and a re-encode that does not make the file smaller is discarded.
 * PDFs never go through here. A file sharp cannot decode is returned as-is (it was already accepted
 * by the magic-number sniffing; a broken image cannot be displayed anyway).
 */
import sharp from "sharp";

/** Size/quality profile of an image. */
export type ImageProfile = "avatar" | "photo" | "xray";

const IMAGE_PROFILES: Record<ImageProfile, { maxSide: number; quality: number }> = {
  /** Profile pictures (doctor / patient / dependent / facility). */
  avatar: { maxSide: 512, quality: 80 },
  /** Doctor cover and general attachments. */
  photo: { maxSide: 1600, quality: 80 },
  /** Dental radiographs: larger and gentler to keep diagnostic detail. */
  xray: { maxSide: 2400, quality: 90 },
};

/** Files at or under this size, inside the caps and without metadata, are left alone. */
const KEEP_AS_IS_BYTES = 150 * 1024;

type OptimizedImage = { data: Buffer; mimeType: string; changed: boolean };

/** Resizes and recompresses an image for its profile. */
export async function optimizeImage(input: Buffer, mimeType: string, profile: ImageProfile): Promise<OptimizedImage> {
  const keep: OptimizedImage = { data: input, mimeType, changed: false };
  const { maxSide, quality } = IMAGE_PROFILES[profile];
  try {
    const meta = await sharp(input, { failOn: "none" }).metadata();
    const w = meta.width ?? 0;
    const h = meta.height ?? 0;
    if (!w || !h) return keep;
    const oversize = Math.max(w, h) > maxSide;
    const hasMeta = Boolean(meta.exif || meta.icc || meta.xmp || meta.iptc || (meta.orientation && meta.orientation > 1));
    // Already optimised (WebP within the caps, no metadata): never re-encode again (no generation loss).
    if (!oversize && !hasMeta && (input.length <= KEEP_AS_IS_BYTES || meta.format === "webp")) return keep;
    const out = await sharp(input, { failOn: "none" })
      .rotate()
      .resize({ width: maxSide, height: maxSide, fit: "inside", withoutEnlargement: true })
      .webp({ quality, effort: 4 })
      .toBuffer();
    // Smaller wins; if only metadata/size forced the re-encode and WebP is bigger, still strip when metadata is present.
    if (out.length >= input.length && !hasMeta && !oversize) return keep;
    return { data: out, mimeType: "image/webp", changed: true };
  } catch {
    return keep;
  }
}
