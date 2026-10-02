import { PrismaClient } from "@prisma/client";

/**
 * Shared Prisma client for the API.
 * USE_FAKE_DATA=true (default): in-memory demo data, Prisma unused (except nothing).
 * USE_FAKE_DATA=false: every store is persisted through data/persistence (Step 16).
 */
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log:
      process.env.NODE_ENV === "development"
        ? ["error", "warn"]
        : ["error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

/** Default true so tests / local dev work without a live DB (see config/dataMode). */
export { useFakeData } from "../config/dataMode";
