import "dotenv/config";
/**
 * Database seed (Step 16).
 *
 *   node apps/api/dist/scripts/seed.js        (container / production build)
 *   npm run db:seed -w @doctoresrd/api         (dev, via tsx prisma/seed.ts)
 *
 * Always: syncs the specialties / subspecialties catalog (idempotent).
 * Only with SEED_DEMO=true: also writes the demo dataset used in fake mode
 * (7 demo doctors with password "password123", their consultorios, open slots,
 * reviews, bookings and plans) through the same persistence layer the API uses,
 * so a database-mode API looks exactly like USE_FAKE_DATA=true (CI e2e in DB
 * mode). Refused when NODE_ENV=production. No admin row is ever seeded: admin
 * login is ADMIN_USERNAME / ADMIN_PASSWORD.
 */

function truthy(v: string | undefined): boolean {
  return /^(1|true|yes)$/i.test(String(v ?? "").trim());
}

async function main(): Promise<void> {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required for seeding");
  const demo = truthy(process.env.SEED_DEMO);
  if (demo && process.env.NODE_ENV === "production") {
    throw new Error("SEED_DEMO=true is refused when NODE_ENV=production (demo doctors must never reach production)");
  }
  // Demo seed: build the fake-mode stores in memory, then write them to Postgres.
  // Must be set before any store module is loaded (they read it at import time).
  if (demo) process.env.USE_FAKE_DATA = "true";

  /* eslint-disable @typescript-eslint/no-var-requires */
  const { PrismaClient } = require("@prisma/client") as typeof import("@prisma/client");
  const { syncSpecialtyCatalog, PrismaDataBackend } = require("../data/persistence/backend") as typeof import("../data/persistence/backend");
  /* eslint-enable @typescript-eslint/no-var-requires */

  const prisma = new PrismaClient();
  try {
    console.log("Seeding specialties catalog…");
    const catalog = await syncSpecialtyCatalog(prisma);
    if (demo) {
      console.log("SEED_DEMO=true: writing the demo dataset (fake-mode data)…");
      const backend = new PrismaDataBackend(prisma);
      // Existing rows are updated, nothing that isn't demo data is deleted.
      await backend.primeExistingKeys();
      await backend.flush({ allowDeletes: false });
    } else {
      console.log("Demo data skipped (set SEED_DEMO=true for local/CI demo doctors).");
    }
    console.log("Seed complete:", {
      ...catalog,
      doctors: await prisma.doctor.count(),
      locations: await prisma.practiceLocation.count(),
      slots: await prisma.slot.count(),
      reviews: await prisma.review.count(),
    });
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
