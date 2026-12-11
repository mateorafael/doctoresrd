/** Patient review tag catalog and aggregation (no star ratings). */

export const FEATURED_TAG_MIN_COUNT = 5;

/**
 * Canonical tag ids used in API + UI.
 * Labels live in i18n; ids are stable Spanish keys for DR doctor reviews.
 */
export const REVIEW_TAG_IDS = [
  "puntualidad",
  "explica_bien",
  "amable",
  "consultorio_limpio",
  "escucha",
  "recomendado",
  "profesional",
  "trato_cercano",
] as const;

/** Review tag id. */
export type ReviewTagId = (typeof REVIEW_TAG_IDS)[number];

/** @deprecated Prefer REVIEW_TAG_IDS; kept for older seeds that used these ids. */
export const LEGACY_REVIEW_TAG_ALIASES: Record<string, ReviewTagId> = {
  amabilidad: "amable",
  explicacion: "explica_bien",
};

/** Canonical tag id, or null. */
export function normalizeReviewTagId(raw: string): ReviewTagId | null {
  const key = String(raw).trim().toLowerCase();
  if ((REVIEW_TAG_IDS as readonly string[]).includes(key)) {
    return key as ReviewTagId;
  }
  const aliased = LEGACY_REVIEW_TAG_ALIASES[key];
  return aliased ?? null;
}

/** Unique valid tags. */
export function sanitizeReviewTags(tags: unknown): ReviewTagId[] {
  if (!Array.isArray(tags)) return [];
  const out: ReviewTagId[] = [];
  const seen = new Set<string>();
  for (const t of tags) {
    const id = normalizeReviewTagId(String(t));
    if (id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

/** Tag count. */
export type TagCount = { id: ReviewTagId; count: number };

/** Count tags across reviews (after normalizing legacy aliases). */
export function countReviewTags(
  reviews: { tags?: string[] | null }[]
): TagCount[] {
  const map = new Map<ReviewTagId, number>();
  for (const r of reviews) {
    for (const raw of r.tags ?? []) {
      const id = normalizeReviewTagId(raw);
      if (!id) continue;
      map.set(id, (map.get(id) ?? 0) + 1);
    }
  }
  return REVIEW_TAG_IDS.map((id) => ({ id, count: map.get(id) ?? 0 })).filter(
    (t) => t.count > 0
  );
}

/**
 * Profile aggregate badges: only tags with count >= FEATURED_TAG_MIN_COUNT (default 5).
 * Sorted by count desc, then id.
 */
export function featuredReviewTags(
  reviews: { tags?: string[] | null }[],
  minCount: number = FEATURED_TAG_MIN_COUNT
): TagCount[] {
  return countReviewTags(reviews)
    .filter((t) => t.count >= minCount)
    .sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
}

/** "Muy recomendado" highlight when enough patients tagged recomendado. */
export const RECOMENDADO_TAG: ReviewTagId = "recomendado";
/** Tag count for "Altamente recomendado". */
export const HIGHLY_RECOMMENDED_MIN_TAG_COUNT = FEATURED_TAG_MIN_COUNT;

/** Punctuality tag. */
export const PUNCTUAL_TAG: ReviewTagId = "puntualidad";
/** Reviews needed for the punctuality badge. */
export const PUNCTUAL_MIN_REVIEWS = FEATURED_TAG_MIN_COUNT;
