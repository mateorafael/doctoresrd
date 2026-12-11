/**
 * Prisma access for the Facturación module (requires Postgres).
 */
import type { PrismaClient } from "@prisma/client";
import { useFakeData } from "../config/dataMode";

/**
 * Facturación writes fact_* tables DIRECTLY in Postgres (never the in-memory cache),
 * like Auxiliares. In demo mode (USE_FAKE_DATA, no DB) the module answers 503.
 */
let client: PrismaClient | null = null;
/** Prisma client used by Facturación. */
export function factDb(): PrismaClient {
  if (!client) {
     
    client = (require("../db/prisma") as typeof import("../db/prisma")).prisma;
  }
  return client;
}
let override = false;
/** Test hook: replaces the client. */
export function setFactDbForTests(c: PrismaClient | null): void {
  client = c;
  override = !!c;
}
/** True when a database is available. */
export function factAvailable(): boolean {
  return override || !useFakeData;
}
/** Prisma client type used across Facturación. */
export type Db = PrismaClient;
/** Interactive-transaction client */
export type Tx = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];
