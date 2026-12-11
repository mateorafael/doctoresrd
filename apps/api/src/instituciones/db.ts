/**
 * Prisma client for the institutions module.
 */
import type { PrismaClient } from "@prisma/client";
import { useFakeData } from "../config/dataMode";

/** Instituciones writes inst_* tables DIRECTLY in Postgres (never the in-memory cache), like Auxiliares/Facturación. */
let client: PrismaClient | null = null;
let override = false;
/** The Prisma client. */
export function instDb(): PrismaClient {
  if (!client) client = (require("../db/prisma") as typeof import("../db/prisma")).prisma;  
  return client;
}
/** Test hook: replaces the client. */
export function setInstDbForTests(c: PrismaClient | null): void {
  client = c;
  override = !!c;
}
/** Whether the database is configured. */
export function instAvailable(): boolean {
  return override || !useFakeData;
}
