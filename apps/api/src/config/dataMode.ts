/**
 * Data mode, decided once at process start (Step 16).
 *
 *   USE_FAKE_DATA=true  (default) — everything lives in memory and starts from the
 *                                   demo data in data/fake.ts (tests, local dev).
 *   USE_FAKE_DATA=false            — Postgres via Prisma is the source of truth:
 *                                   no demo data, every store is loaded from and
 *                                   written to the database (data/persistence).
 *
 * No Prisma import here, so in-memory modules can read it without a DB client.
 */
export const useFakeData =
  (process.env.USE_FAKE_DATA ?? "true").toLowerCase() !== "false";

/** True when demo data (doctors, reviews, bookings…) should be built in memory. */
export const seedDemoInMemory = useFakeData;
