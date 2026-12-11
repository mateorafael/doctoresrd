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

/**
 * Rows that give the actor access to a patient's record: a logged cédula lookup
 * (knowing the cédula is the patient's consent) or receiving a referral of that
 * patient from a doctor who already had access.
 */
const GRANTS_ACCESS: ReadonlySet<string> = new Set(["patient.lookup", "referral.received"]);

/** What is recorded when someone opens, prints or changes a patient's record. */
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

/** Filters for reading the access log. */
export type AccessLogFilters = {
  patientId?: string;
  /** Patient view: hide this actor's own rows. */
  excludeActor?: { actorType: AccountRole; actorId: string };
  actorType?: AccountRole;
  actorId?: string;
  action?: AccessLogAction;
  /** Inclusive / exclusive instants. */
  from?: Date;
  to?: Date;
};

/** In-memory filter matching, mirroring the Prisma where clause. */
function matchesAccessFilters(r: AccessLogEntry, f: AccessLogFilters): boolean {
  if (f.patientId !== undefined && r.patientId !== f.patientId) return false;
  if (f.excludeActor && r.actorType === f.excludeActor.actorType && r.actorId === f.excludeActor.actorId) return false;
  if (f.actorType && r.actorType !== f.actorType) return false;
  if (f.actorId && r.actorId !== f.actorId) return false;
  if (f.action && r.action !== f.action) return false;
  if (f.from && r.createdAt < f.from.toISOString()) return false;
  if (f.to && r.createdAt >= f.to.toISOString()) return false;
  return true;
}

/** A provider's lookup history entry (last view and count per patient). */
export type LookupHistoryRow = { patientId: string; lastViewedAt: string; views: number };

/** Storage contract of the patient-record access log (Ley 172-13: patients can see who accessed their record). */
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
  /** Filtered page, newest first, plus the total count. */
  search(filters: AccessLogFilters, offset: number, limit: number): Promise<{ items: AccessLogEntry[]; total: number }>;
  /**
   * Admin purge: deletes the rows ABOUT the deleted patients and redacts the free-text
   * `entity` of earlier admin edits of the deleted accounts (`redactPrefixes`, e.g.
   * "user:patient:pat-1 "). Rows where a deleted user was only the ACTOR stay
   * (ids only). `tx` = the purge's Prisma transaction (database mode).
   */
  purge?(patientIds: string[], redactPrefixes: string[], tx?: unknown): Promise<{ deleted: number; redacted: number }>;
}

const USER_AGENT_MAX = 300;

/** Builds a complete log entry (id, timestamp) from an input. */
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

/** In-memory access log (tests and demo mode). */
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
      if (r.actorType !== actorType || r.actorId !== actorId || !GRANTS_ACCESS.has(r.action) || !r.patientId) continue;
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
      (r) => r.actorType === actorType && r.actorId === actorId && r.patientId === patientId && GRANTS_ACCESS.has(r.action)
    );
  }

  async search(filters: AccessLogFilters, offset: number, limit: number): Promise<{ items: AccessLogEntry[]; total: number }> {
    const all = this.rows.filter((r) => matchesAccessFilters(r, filters)).reverse();
    return { items: all.slice(offset, offset + limit).map((r) => ({ ...r })), total: all.length };
  }

  async purge(patientIds: string[], redactPrefixes: string[]): Promise<{ deleted: number; redacted: number }> {
    const ids = new Set(patientIds);
    const before = this.rows.length;
    this.rows = this.rows.filter((r) => !(r.patientId && ids.has(r.patientId)));
    let redacted = 0;
    this.rows = this.rows.map((r) => {
      const p = r.action === "admin.user_edit" && r.entity ? redactPrefixes.find((x) => r.entity!.startsWith(x)) : undefined;
      if (!p || r.entity === `${p}[datos eliminados]`) return r;
      redacted++;
      return Object.freeze({ ...r, entity: `${p}[datos eliminados]` }) as AccessLogEntry;
    });
    return { deleted: before - this.rows.length, redacted };
  }

  /** Tests: every row, oldest first (read-only copies). */
  all(): AccessLogEntry[] {
    return this.rows.map((r) => ({ ...r }));
  }
}

/** Minimal prisma.accessLog surface (tests don't need a generated client). */
type AccessLogDelegate = {
  create(args: { data: Record<string, unknown> }): Promise<unknown>;
  findMany(args: Record<string, unknown>): Promise<Array<Record<string, unknown>>>;
  groupBy(args: Record<string, unknown>): Promise<Array<Record<string, unknown>>>;
  count?(args: Record<string, unknown>): Promise<number>;
  deleteMany?(args: Record<string, unknown>): Promise<{ count: number }>;
  updateMany?(args: Record<string, unknown>): Promise<{ count: number }>;
};

/** Prisma where clause for the filters. */
function prismaWhere(f: AccessLogFilters): Record<string, unknown> {
  const and: Array<Record<string, unknown>> = [];
  if (f.patientId !== undefined) and.push({ patientId: f.patientId });
  if (f.excludeActor) and.push({ NOT: { actorType: f.excludeActor.actorType, actorId: f.excludeActor.actorId } });
  if (f.actorType) and.push({ actorType: f.actorType });
  if (f.actorId) and.push({ actorId: f.actorId });
  if (f.action) and.push({ action: f.action });
  if (f.from || f.to) and.push({ createdAt: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lt: f.to } : {}) } });
  return and.length ? { AND: and } : {};
}

/** Maps a database row to an access log entry. */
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

class PrismaAccessLogRepository implements AccessLogRepository {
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
      where: { actorType, actorId, action: { in: [...GRANTS_ACCESS] }, patientId: { not: null } },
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
      where: { actorType, actorId, patientId, action: { in: [...GRANTS_ACCESS] } },
      select: { id: true },
      take: 1,
    });
    return rows.length > 0;
  }

  async forPatient(patientId: string, limit: number): Promise<AccessLogEntry[]> {
    const rows = await this.table.findMany({ where: { patientId }, orderBy: { createdAt: "desc" }, take: limit });
    return rows.map(rowToEntry);
  }

  async purge(patientIds: string[], redactPrefixes: string[], tx?: unknown): Promise<{ deleted: number; redacted: number }> {
    const t = ((tx as { accessLog?: AccessLogDelegate } | undefined)?.accessLog ?? this.table) as Required<AccessLogDelegate>;
    const del = await t.deleteMany({ where: { patientId: { in: patientIds } } });
    let redacted = 0;
    for (const p of redactPrefixes) {
      const r = await t.updateMany({
        where: { action: "admin.user_edit", entity: { startsWith: p, not: `${p}[datos eliminados]` } },
        data: { entity: `${p}[datos eliminados]` },
      });
      redacted += r.count;
    }
    return { deleted: del.count, redacted };
  }

  async search(filters: AccessLogFilters, offset: number, limit: number): Promise<{ items: AccessLogEntry[]; total: number }> {
    const where = prismaWhere(filters);
    const [rows, total] = await Promise.all([
      this.table.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: offset, take: limit }),
      this.table.count ? this.table.count({ where }) : Promise.resolve(0),
    ]);
    return { items: rows.map(rowToEntry), total };
  }
}

let repo: AccessLogRepository | null = null;

/** Current access log repository. */
export function getAccessLog(): AccessLogRepository {
  if (!repo) {
    if (useFakeData) repo = new MemoryAccessLogRepository();
    else {
       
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
