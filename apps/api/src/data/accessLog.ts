/**
 * EMR access log (append-only audit trail): every patient lookup — and, from
 * phase 2, every record view / add / print / prescription fulfilment — by a
 * doctor, pharmacy or laboratory.
 *
 * Not part of the in-memory cache (data/persistence): rows are written straight
 * to Postgres (access_logs; UPDATE/DELETE rejected by a trigger) and the caller
 * AWAITS the insert, so clinical data is only returned once its access is on
 * record. Fake mode keeps them in memory.
 */
import type { AccessLogAction, AccessLogEntry, AccountRole } from "@doctoresrd/shared";
import { useFakeData } from "../config/dataMode";
import { newEntityId } from "./ids";

export type AccessLogInput = {
  actorType: AccountRole;
  actorId: string;
  patientId: string | null;
  action: AccessLogAction;
  entity?: string | null;
  ipHash?: string | null;
  userAgent?: string | null;
  now?: Date;
};

export type LookupHistoryRow = { patientId: string; lastViewedAt: string; views: number };

export interface AccessLogRepository {
  readonly storage: "memory" | "database";
  append(input: AccessLogInput): Promise<AccessLogEntry>;
  /** Patients this actor looked up (action patient.lookup), most recent first. */
  lookupHistory(actorType: AccountRole, actorId: string, limit: number): Promise<LookupHistoryRow[]>;
  /** Newest first (admin / patient "who saw my record", phase 2+). */
  forPatient(patientId: string, limit: number): Promise<AccessLogEntry[]>;
  /**
   * Phase 2: did this actor ever find this patient with a (logged) cédula lookup?
   * Opening a record requires it: knowing the cédula is the patient's consent.
   */
  hasLookedUp(actorType: AccountRole, actorId: string, patientId: string): Promise<boolean>;
}

const USER_AGENT_MAX = 300;

export function toAccessLogEntry(input: AccessLogInput): AccessLogEntry {
  return {
    id: newEntityId("acc"),
    actorType: input.actorType,
    actorId: input.actorId,
    patientId: input.patientId,
    action: input.action,
    entity: input.entity ?? null,
    ipHash: input.ipHash ?? null,
    userAgent: input.userAgent ? String(input.userAgent).slice(0, USER_AGENT_MAX) : null,
    createdAt: (input.now ?? new Date()).toISOString(),
  };
}

export class MemoryAccessLogRepository implements AccessLogRepository {
  readonly storage = "memory" as const;
  private rows: AccessLogEntry[] = [];

  async append(input: AccessLogInput): Promise<AccessLogEntry> {
    const e = toAccessLogEntry(input);
    this.rows.push(Object.freeze(e) as AccessLogEntry);
    return e;
  }

  async lookupHistory(actorType: AccountRole, actorId: string, limit: number): Promise<LookupHistoryRow[]> {
    const by = new Map<string, LookupHistoryRow>();
    for (const r of this.rows) {
      if (r.actorType !== actorType || r.actorId !== actorId || r.action !== "patient.lookup" || !r.patientId) continue;
      const cur = by.get(r.patientId);
      if (!cur) by.set(r.patientId, { patientId: r.patientId, lastViewedAt: r.createdAt, views: 1 });
      else {
        cur.views += 1;
        if (r.createdAt > cur.lastViewedAt) cur.lastViewedAt = r.createdAt;
      }
    }
    return [...by.values()].sort((a, b) => b.lastViewedAt.localeCompare(a.lastViewedAt)).slice(0, limit);
  }

  async forPatient(patientId: string, limit: number): Promise<AccessLogEntry[]> {
    return this.rows.filter((r) => r.patientId === patientId).reverse().slice(0, limit);
  }

  async hasLookedUp(actorType: AccountRole, actorId: string, patientId: string): Promise<boolean> {
    return this.rows.some(
      (r) => r.actorType === actorType && r.actorId === actorId && r.patientId === patientId && r.action === "patient.lookup"
    );
  }

  /** Tests: every row, oldest first (read-only copies). */
  all(): AccessLogEntry[] {
    return this.rows.map((r) => ({ ...r }));
  }
}

/** Minimal prisma.accessLog surface (tests don't need a generated client). */
export type AccessLogDelegate = {
  create(args: { data: Record<string, unknown> }): Promise<unknown>;
  findMany(args: Record<string, unknown>): Promise<Array<Record<string, unknown>>>;
  groupBy(args: Record<string, unknown>): Promise<Array<Record<string, unknown>>>;
};

function rowToEntry(r: Record<string, unknown>): AccessLogEntry {
  return {
    id: String(r.id),
    actorType: r.actorType as AccountRole,
    actorId: String(r.actorId),
    patientId: (r.patientId as string | null) ?? null,
    action: r.action as AccessLogAction,
    entity: (r.entity as string | null) ?? null,
    ipHash: (r.ipHash as string | null) ?? null,
    userAgent: (r.userAgent as string | null) ?? null,
    createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt),
  };
}

export class PrismaAccessLogRepository implements AccessLogRepository {
  readonly storage = "database" as const;
  constructor(private readonly table: AccessLogDelegate) {}

  async append(input: AccessLogInput): Promise<AccessLogEntry> {
    const e = toAccessLogEntry(input);
    // Throws on failure: callers must not return clinical data without the audit row.
    await this.table.create({ data: { ...e, createdAt: new Date(e.createdAt) } });
    return e;
  }

  async lookupHistory(actorType: AccountRole, actorId: string, limit: number): Promise<LookupHistoryRow[]> {
    const rows = await this.table.groupBy({
      by: ["patientId"],
      where: { actorType, actorId, action: "patient.lookup", patientId: { not: null } },
      _max: { createdAt: true },
      _count: { _all: true },
      orderBy: { _max: { createdAt: "desc" } },
      take: limit,
    });
    return rows.map((r) => {
      const max = (r._max as { createdAt: Date | string | null }).createdAt;
      return {
        patientId: String(r.patientId),
        lastViewedAt: max instanceof Date ? max.toISOString() : String(max),
        views: Number((r._count as { _all: number })._all),
      };
    });
  }

  async hasLookedUp(actorType: AccountRole, actorId: string, patientId: string): Promise<boolean> {
    const rows = await this.table.findMany({
      where: { actorType, actorId, patientId, action: "patient.lookup" },
      select: { id: true },
      take: 1,
    });
    return rows.length > 0;
  }

  async forPatient(patientId: string, limit: number): Promise<AccessLogEntry[]> {
    const rows = await this.table.findMany({ where: { patientId }, orderBy: { createdAt: "desc" }, take: limit });
    return rows.map(rowToEntry);
  }
}

let repo: AccessLogRepository | null = null;

export function getAccessLog(): AccessLogRepository {
  if (!repo) {
    if (useFakeData) repo = new MemoryAccessLogRepository();
    else {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { prisma } = require("../db/prisma") as typeof import("../db/prisma");
      repo = new PrismaAccessLogRepository(prisma.accessLog as unknown as AccessLogDelegate);
    }
  }
  return repo;
}

/** Tests: swap the repository; returns a fresh memory one when called with no argument. */
export function resetAccessLogForTests(next?: AccessLogRepository): AccessLogRepository {
  repo = next ?? new MemoryAccessLogRepository();
  return repo;
}
