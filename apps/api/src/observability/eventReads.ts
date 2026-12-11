/**
 * Registro read state: which events each admin (viewer = JWT sub) has opened.
 * The red badge on the "Registro" tab counts errors of the last 24 h that the
 * viewer has not opened yet, so it goes down one by one as rows are expanded.
 *
 *   memory   (USE_FAKE_DATA=true): Map per viewer, lost on restart.
 *   database (USE_FAKE_DATA=false): Prisma EventRead table ("event_reads").
 */
import { moduleLogger } from "./logger";

const log = moduleLogger("eventReads");

/** Max ids accepted per mark-read call / looked up per query. */
export const MAX_READ_IDS = 200;

interface EventReadStore {
  markRead(viewerId: string, eventIds: string[], now?: Date): Promise<void>;
  /** Subset of `eventIds` the viewer has read. */
  readIds(viewerId: string, eventIds: string[]): Promise<Set<string>>;
  pruneOlderThan(cutoff: Date): Promise<number>;
}

/** In-memory read markers (tests). */
export class MemoryEventReadStore implements EventReadStore {
  private reads = new Map<string, Map<string, number>>();

  async markRead(viewerId: string, eventIds: string[], now: Date = new Date()): Promise<void> {
    let m = this.reads.get(viewerId);
    if (!m) this.reads.set(viewerId, (m = new Map()));
    for (const id of eventIds) if (!m.has(id)) m.set(id, now.getTime());
  }

  async readIds(viewerId: string, eventIds: string[]): Promise<Set<string>> {
    const m = this.reads.get(viewerId);
    return new Set(m ? eventIds.filter((id) => m.has(id)) : []);
  }

  async pruneOlderThan(cutoff: Date): Promise<number> {
    let n = 0;
    for (const m of this.reads.values()) {
      for (const [id, at] of m) if (at < cutoff.getTime()) {
        m.delete(id);
        n++;
      }
    }
    return n;
  }
}

/** Minimal shape of prisma.eventRead used here. */
type EventReadDelegate = {
  createMany(args: { data: Array<Record<string, unknown>>; skipDuplicates?: boolean }): Promise<{ count: number }>;
  findMany(args: Record<string, unknown>): Promise<Array<Record<string, unknown>>>;
  deleteMany(args: Record<string, unknown>): Promise<{ count: number }>;
};

/** Postgres read markers. */
export class PrismaEventReadStore implements EventReadStore {
  constructor(private readonly table: EventReadDelegate) {}

  async markRead(viewerId: string, eventIds: string[], now: Date = new Date()): Promise<void> {
    if (!eventIds.length) return;
    await this.table.createMany({
      data: eventIds.map((eventId) => ({ viewerId, eventId, readAt: now })),
      skipDuplicates: true,
    });
  }

  async readIds(viewerId: string, eventIds: string[]): Promise<Set<string>> {
    if (!eventIds.length) return new Set();
    try {
      const rows = await this.table.findMany({
        where: { viewerId, eventId: { in: eventIds } },
        select: { eventId: true },
      });
      return new Set(rows.map((r) => String(r.eventId)));
    } catch (err) {
      log.error({ err: { message: (err as Error)?.message } }, "event reads: DB lookup failed");
      return new Set();
    }
  }

  async pruneOlderThan(cutoff: Date): Promise<number> {
    const res = await this.table.deleteMany({ where: { readAt: { lt: cutoff } } });
    return res.count;
  }
}

let store: EventReadStore | null = null;

/** Current read-marker store. */
export function getEventReadStore(): EventReadStore {
  if (!store) {
    const useFake = (process.env.USE_FAKE_DATA ?? "true").toLowerCase() !== "false";
    if (useFake) store = new MemoryEventReadStore();
    else {
       
      const { prisma } = require("../db/prisma") as typeof import("../db/prisma");
      store = new PrismaEventReadStore(prisma.eventRead as unknown as EventReadDelegate);
    }
  }
  return store;
}

/** Tests: swap the store (null → fresh default). */
export function setEventReadStore(next: EventReadStore | null): void {
  store = next;
}
