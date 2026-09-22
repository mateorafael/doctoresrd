/**
 * Boost fairness ranking for doctor search.
 *
 * Rules:
 * 1. Doctors with an active boost come first.
 * 2. Within the same boost group, exequátur-verified doctors rank above
 *    pending / none / rejected (only "verified" counts).
 * 3. Among boosted peers, sort by ascending scheduleFullness (0=empty → 1=full)
 *    so less-full schedules rise (fairness).
 * 4. Non-boosted follow, sorted by scheduleFullness asc then distance asc
 *    (when coords given). Star average is NOT used for ranking.
 */

export type RankableDoctor = {
  id: string;
  isBoosted: boolean;
  /** 0–1 fraction of near-term slots already booked. */
  scheduleFullness: number;
  /** @deprecated Unused in ranking; kept optional for callers that still pass it. */
  ratingsAvg?: number;
  /** Optional distance in miles from search origin; Infinity if unknown. */
  distanceMiles?: number;
  /**
   * True when verificationStatus === "verified".
   * Pending / none / rejected are treated as not verified.
   */
  exequaturVerified?: boolean;
};

export type SortDoctorsOptions = {
  /** Prefer closer doctors among non-boosted when true and distanceMiles set. */
  useDistance?: boolean;
};

function isVerified(d: RankableDoctor): boolean {
  return d.exequaturVerified === true;
}

/**
 * Pure comparator / sort for search ranking. Does not mutate input.
 */
export function sortDoctorsByBoostFairness<T extends RankableDoctor>(
  doctors: T[],
  options: SortDoctorsOptions = {}
): T[] {
  const useDistance = options.useDistance ?? true;
  return [...doctors].sort((a, b) => {
    if (a.isBoosted !== b.isBoosted) {
      return a.isBoosted ? -1 : 1;
    }

    const aVer = isVerified(a);
    const bVer = isVerified(b);
    if (aVer !== bVer) {
      return aVer ? -1 : 1;
    }

    if (a.isBoosted && b.isBoosted) {
      const fullness = a.scheduleFullness - b.scheduleFullness;
      if (fullness !== 0) return fullness;
      return a.id.localeCompare(b.id);
    }

    // Non-boosted: less-full schedules first, then distance
    const fullness = a.scheduleFullness - b.scheduleFullness;
    if (fullness !== 0) return fullness;

    if (useDistance) {
      const da = a.distanceMiles ?? Number.POSITIVE_INFINITY;
      const db = b.distanceMiles ?? Number.POSITIVE_INFINITY;
      if (da !== db) return da - db;
    }

    return a.id.localeCompare(b.id);
  });
}

/**
 * Compute schedule fullness over a slot set: booked / total (0 if no slots).
 */
export function computeScheduleFullness(
  slots: { status: string }[]
): number {
  if (slots.length === 0) return 0;
  const booked = slots.filter((s) => s.status === "booked").length;
  return Math.min(1, Math.max(0, booked / slots.length));
}

/**
 * Whether a boost is currently active.
 */
export function isBoostActive(
  boostEnabled: boolean,
  boostExpiresAt: Date | string | null | undefined,
  now: Date = new Date()
): boolean {
  if (!boostEnabled) return false;
  if (!boostExpiresAt) return true;
  const exp =
    typeof boostExpiresAt === "string"
      ? new Date(boostExpiresAt)
      : boostExpiresAt;
  return exp.getTime() > now.getTime();
}
