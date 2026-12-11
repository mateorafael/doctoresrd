/**
 * Item 23: every review tag TYPE gets its own soft color, the same everywhere
 * (profile aggregate chips, reviews list, review form, doctor pending reviews).
 *
 * Each swatch is a soft background + dark text (WCAG AA >= 4.5:1 on the background)
 * + a mid-tone border/dot. Orange stays reserved for brand elements (buttons, links),
 * so no tag uses it.
 */

type TagSwatch = {
  /** Palette name (stable; used in tests and as a data attribute). */
  name: string;
  /** Soft background. */
  bg: string;
  /** Text / check-mark color (AA contrast on bg and on white). */
  fg: string;
  /** Border and dot color. */
  border: string;
};

/** ~10 accessible soft pairs (Tailwind 100 bg / 800 text / 300 border scale). */
export const TAG_PALETTE: readonly TagSwatch[] = [
  { name: "rose", bg: "#FFE4E6", fg: "#9F1239", border: "#FDA4AF" },
  { name: "blue", bg: "#DBEAFE", fg: "#1E40AF", border: "#93C5FD" },
  { name: "violet", bg: "#EDE9FE", fg: "#5B21B6", border: "#C4B5FD" },
  { name: "yellow", bg: "#FEF9C3", fg: "#854D0E", border: "#FDE047" },
  { name: "cyan", bg: "#CFFAFE", fg: "#155E75", border: "#67E8F9" },
  { name: "green", bg: "#DCFCE7", fg: "#166534", border: "#86EFAC" },
  { name: "slate", bg: "#E2E8F0", fg: "#1E293B", border: "#94A3B8" },
  { name: "fuchsia", bg: "#FAE8FF", fg: "#86198F", border: "#F0ABFC" },
  { name: "lime", bg: "#ECFCCB", fg: "#3F6212", border: "#A3E635" },
  { name: "indigo", bg: "#E0E7FF", fg: "#3730A3", border: "#A5B4FC" },
] as const;

/** Swatch by color name. */
const byName = (name: string): TagSwatch => {
  const s = TAG_PALETTE.find((p) => p.name === name);
  if (!s) throw new Error(`Unknown tag swatch ${name}`);
  return s;
};

/**
 * Explicit map for the catalog tags so the most distinct hues go to tags that could be
 * confused (amable / escucha / trato_cercano are similar in meaning, so they get
 * yellow / green / fuchsia rather than neighbouring shades).
 */
export const TAG_COLOR_MAP: Readonly<Record<string, string>> = {
  recomendado: "rose",
  puntualidad: "blue",
  explica_bien: "violet",
  amable: "yellow",
  consultorio_limpio: "cyan",
  escucha: "green",
  profesional: "slate",
  trato_cercano: "fuchsia",
};

/** Legacy ids from older seeds share the color of their canonical tag. */
const TAG_COLOR_ALIASES: Readonly<Record<string, string>> = {
  amabilidad: "amable",
  explicacion: "explica_bien",
};

/** Canonical key of a tag id. */
export function canonicalTagKey(tagId: string): string {
  const key = String(tagId ?? "").trim().toLowerCase();
  return TAG_COLOR_ALIASES[key] ?? key;
}

/** FNV-1a 32-bit: small, stable across runtimes/builds. */
function hashTagKey(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Deterministic swatch for a tag id: explicit map first, hash fallback for unknown ids. */
export function reviewTagColor(tagId: string): TagSwatch {
  const key = canonicalTagKey(tagId);
  const mapped = TAG_COLOR_MAP[key];
  if (mapped) return byName(mapped);
  return TAG_PALETTE[hashTagKey(key) % TAG_PALETTE.length];
}

/** WCAG 2.x relative luminance / contrast ratio (used by tests). */
function channel(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}
/** Relative luminance of a hex color. */
function luminance(hex: string): number {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.replace(/./g, "$&$&") : h, 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}
/** WCAG contrast ratio of two colors. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
