import type { PrismaClient } from "@prisma/client";
import { useFakeData } from "../config/dataMode";

/** Instituciones writes inst_* tables DIRECTLY in Postgres (never the in-memory cache), like Auxiliares/Facturación. */
let client: PrismaClient | null = null;
let override = false;
export function instDb(): PrismaClient {
  if (!client) client = (require("../db/prisma") as typeof import("../db/prisma")).prisma; // eslint-disable-line @typescript-eslint/no-var-requires
  return client;
}
export function setInstDbForTests(c: PrismaClient | null): void {
  client = c;
  override = !!c;
}
export function instAvailable(): boolean {
  return override || !useFakeData;
}
