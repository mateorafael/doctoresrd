import { PrismaClient } from "@prisma/client";

/**
 * Shared Prisma client for the API.
 * Routes still use fake in-memory data when USE_FAKE_DATA=true (default).
 * Set USE_FAKE_DATA=false once Step 10 wires real queries.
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

/** Default true so stub routes keep working without a live DB. */
export const useFakeData =
  (process.env.USE_FAKE_DATA ?? "true").toLowerCase() !== "false";
