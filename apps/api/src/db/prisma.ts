/**
 * Prisma client for Postgres (Neon). Only created when the API runs in database
 * mode; in fake-data mode nothing here connects. Sensitive columns are encrypted
 * and decrypted transparently by the fieldCrypto extension.
 */
import { PrismaClient } from "@prisma/client";
import { decryptAny, encryptArgs } from "./fieldCrypto";

/**
 * Shared Prisma client for the API.
 * USE_FAKE_DATA=true (default): in-memory demo data, Prisma unused (except nothing).
 * USE_FAKE_DATA=false: every store is persisted through data/persistence (Step 16).
 */
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

/** Field encryption (db/fieldCrypto.ts): encrypt clinical writes, decrypt every read by prefix. */
function withFieldCrypto(base: PrismaClient): PrismaClient {
  return base.$extends({
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          const res = await query(encryptArgs(model, operation, (args ?? {}) as Record<string, unknown>) as typeof args);
          return decryptAny(res);
        },
      },
    },
  }) as unknown as PrismaClient;
}

/** Shared Prisma client (null-safe proxy in fake-data mode). */
export const prisma =
  globalForPrisma.prisma ??
  withFieldCrypto(
    new PrismaClient({
      // Cloudflare Workers (worker/host.ts) installs the Neon driver adapter here first.
      ...((globalThis as { __drdPrismaAdapter?: unknown }).__drdPrismaAdapter
        ? ({ adapter: (globalThis as { __drdPrismaAdapter?: unknown }).__drdPrismaAdapter } as object)
        : {}),
      log:
        process.env.NODE_ENV === "development"
          ? ["error", "warn"]
          : ["error"],
    })
  );

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

/** Default true so tests / local dev work without a live DB (see config/dataMode). */
export { useFakeData } from "../config/dataMode";
