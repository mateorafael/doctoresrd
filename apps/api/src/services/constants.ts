/** Default appointment slot length in minutes (configurable constant). */
export const SLOT_LENGTH_MINUTES = Number(
  process.env.SLOT_LENGTH_MINUTES ?? 30
);

/** Default horizon when generating / regenerating slots. */
export const DEFAULT_GENERATE_DAYS = 14;
