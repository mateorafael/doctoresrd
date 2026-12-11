/** Registro de eventos de webhook HandyPay (idempotencia por id). Prisma en producción, memoria en pruebas/modo fake. */
import type { PrismaClient } from "@prisma/client";
import { useFakeData } from "../config/dataMode";

type EventRow = { id: string; type: string; status: string; eventAt: Date | null; error: string | null; receivedAt: Date; processedAt: Date | null };

interface HpEventStore {
  /** Reclama el evento: "new" (primera vez), "retry" (visto pero no procesado) o "duplicate" (ya procesado / ignorado). */
  claim(id: string, type: string, eventAt: Date | null): Promise<"new" | "retry" | "duplicate">;
  finish(id: string, status: "processed" | "ignored" | "failed" | "unmatched", error?: string | null): Promise<void>;
  get(id: string): Promise<EventRow | null>;
}

const DONE = ["processed", "ignored"];

/** In-memory processed-event store (tests and demo mode). */
export class MemoryHpEventStore implements HpEventStore {
  rows = new Map<string, EventRow>();
  async claim(id: string, type: string, eventAt: Date | null) {
    const r = this.rows.get(id);
    if (r) {
      if (DONE.includes(r.status)) return "duplicate" as const;
      r.status = "processing";
      return "retry" as const;
    }
    this.rows.set(id, { id, type, status: "processing", eventAt, error: null, receivedAt: new Date(), processedAt: null });
    return "new" as const;
  }
  async finish(id: string, status: "processed" | "ignored" | "failed" | "unmatched", error: string | null = null) {
    const r = this.rows.get(id);
    if (r) Object.assign(r, { status, error, processedAt: new Date() });
  }
  async get(id: string) { const r = this.rows.get(id); return r ? { ...r } : null; }
}

/** Postgres processed-event store (webhook idempotency). */
export class PrismaHpEventStore implements HpEventStore {
  constructor(private db: () => PrismaClient) {}
  async claim(id: string, type: string, eventAt: Date | null) {
    try {
      await this.db().handypayWebhookEvent.create({ data: { id, type, status: "processing", eventAt } });
      return "new" as const;
    } catch (e) {
      if ((e as { code?: string }).code !== "P2002") throw e;
    }
    // Ya existe: solo se reprocesa si quedó fallido/en curso (los efectos son idempotentes).
    const n = await this.db().handypayWebhookEvent.updateMany({ where: { id, status: { notIn: DONE } }, data: { status: "processing" } });
    return n.count ? ("retry" as const) : ("duplicate" as const);
  }
  async finish(id: string, status: "processed" | "ignored" | "failed" | "unmatched", error: string | null = null) {
    await this.db().handypayWebhookEvent.update({ where: { id }, data: { status, error: error?.slice(0, 300) ?? null, processedAt: new Date() } });
  }
  get(id: string) { return this.db().handypayWebhookEvent.findUnique({ where: { id } }); }
}

let store: HpEventStore | null = null;
/** Current event store. */
export function hpEventStore(): HpEventStore {
  if (!store) {
    store = useFakeData
      ? new MemoryHpEventStore()
      : new PrismaHpEventStore(() => (require("../db/prisma") as typeof import("../db/prisma")).prisma);  
  }
  return store;
}
/** Test hook: replaces the event store. */
export function setHpEventStoreForTests(s: HpEventStore | null): void {
  store = s;
}
