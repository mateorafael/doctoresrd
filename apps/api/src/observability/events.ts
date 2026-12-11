/**
 * Event log ("Registro"): important business / integration events for the admin.
 *
 * - recordEvent() is synchronous and never throws: callers fire and forget.
 * - Every event is also written to the structured log (Railway Logs).
 * - Storage goes through an EventRepository:
 *     memory  (USE_FAKE_DATA=true, today): ring buffer of the last 5,000 events,
 *             lost on restart/redeploy.
 *     database (Step 16, USE_FAKE_DATA=false): Prisma EventLog table, with the
 *             ring buffer kept as a fallback when the DB is unreachable; rows older
 *             than 90 days are pruned daily.
 */
import { randomBytes } from "node:crypto";
import type { AdminEventsPage, AdminEventsSummary, AppEvent, EventLevel, EventType } from "@doctoresrd/shared";
import { getEventReadStore, MAX_READ_IDS } from "./eventReads";
import { moduleLogger } from "./logger";
import { redactText, redactValue } from "./redact";
import { getRequestActor, getRequestId } from "./requestContext";

const log = moduleLogger("events");

/** Size of the in-memory event buffer. */
export const EVENT_RING_CAPACITY = 5000;
const EVENT_RETENTION_DAYS = 90;
const SUMMARY_MAX = 300;

/** Default level per type (callers may override). */
const DEFAULT_LEVEL: Partial<Record<EventType, EventLevel>> = {
  "payment.failed": "warn",
  "webhook.rejected": "warn",
  "mail.failed": "error",
  "mail.skipped_unconfigured": "warn",
  "gcal.sync_failed": "warn",
  "geocode.failed": "warn",
  "auth.login_failed": "warn",
  "error.unhandled": "error",
  "client.error": "error",
};

type RecordEventInput = {
  type: EventType;
  summary: string;
  level?: EventLevel;
  doctorId?: string | null;
  details?: Record<string, unknown> | null;
  /** Defaults to the current request's id (AsyncLocalStorage). */
  requestId?: string | null;
  actorId?: string | null;
  actorRole?: string | null;
  now?: Date;
};

/** Filters for the admin event log. */
export type EventQuery = {
  levels?: EventLevel[];
  /** Exact type, or a prefix ending in "." (e.g. "payment."). */
  type?: string;
  doctorId?: string;
  requestId?: string;
  /** Case-insensitive search in summary, type, ids and details. */
  q?: string;
  from?: Date;
  to?: Date;
  page?: number;
  pageSize?: number;
};

interface EventRepository {
  readonly storage: "memory" | "database";
  insert(event: AppEvent): Promise<void>;
  query(filter: EventQuery): Promise<AdminEventsPage>;
  countSince(since: Date, level: EventLevel): Promise<number>;
  lastAt(level: EventLevel): Promise<string | null>;
  pruneOlderThan(cutoff: Date): Promise<number>;
  /** Admin purge: events about / by the deleted accounts. `tx` = the purge's Prisma transaction. */
  purgeSubjects(ids: string[], tx?: unknown): Promise<number>;
}

/** Whether an event involves any of the given users. */
function eventTouchesSubjects(e: AppEvent, ids: ReadonlySet<string>): boolean {
  if ((e.doctorId && ids.has(e.doctorId)) || (e.actorId && ids.has(e.actorId))) return true;
  const d = e.details as Record<string, unknown> | null | undefined;
  return Boolean(d && ["userId", "patientId", "facilityId", "doctorId"].some((k) => typeof d[k] === "string" && ids.has(d[k] as string)));
}

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 200;

/** Clamped page and page size. */
function normalizePaging(filter: EventQuery): { page: number; pageSize: number } {
  const page = Math.max(1, Math.floor(Number(filter.page) || 1));
  const pageSize = Math.min(
    MAX_PAGE_SIZE,
    Math.max(1, Math.floor(Number(filter.pageSize) || DEFAULT_PAGE_SIZE))
  );
  return { page, pageSize };
}

/** Whether an event matches the filters. */
function matchesEvent(e: AppEvent, f: EventQuery): boolean {
  if (f.levels?.length && !f.levels.includes(e.level)) return false;
  if (f.type) {
    if (f.type.endsWith(".") ? !e.type.startsWith(f.type) : e.type !== f.type) return false;
  }
  if (f.doctorId && e.doctorId !== f.doctorId) return false;
  if (f.requestId && e.requestId !== f.requestId) return false;
  const t = Date.parse(e.createdAt);
  if (f.from && t < f.from.getTime()) return false;
  if (f.to && t >= f.to.getTime()) return false;
  if (f.q) {
    const needle = f.q.toLowerCase();
    const hay = [e.summary, e.type, e.requestId, e.doctorId, e.actorId, e.details ? JSON.stringify(e.details) : ""]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    if (!hay.includes(needle)) return false;
  }
  return true;
}

/** Ring buffer: keeps the newest `capacity` events in memory. */
export class MemoryEventRepository implements EventRepository {
  readonly storage = "memory" as const;
  private buf: AppEvent[] = [];
  constructor(readonly capacity = EVENT_RING_CAPACITY) {}

  async insert(event: AppEvent): Promise<void> {
    this.insertSync(event);
  }

  async purgeSubjects(ids: string[]): Promise<number> {
    const set = new Set(ids);
    const before = this.buf.length;
    this.buf = this.buf.filter((e) => !eventTouchesSubjects(e, set));
    return before - this.buf.length;
  }

  insertSync(event: AppEvent): void {
    this.buf.push(event);
    if (this.buf.length > this.capacity) this.buf.splice(0, this.buf.length - this.capacity);
  }

  /** Newest first. */
  all(): AppEvent[] {
    return [...this.buf].reverse();
  }

  async query(filter: EventQuery): Promise<AdminEventsPage> {
    const { page, pageSize } = normalizePaging(filter);
    const matched = this.all().filter((e) => matchesEvent(e, filter));
    const start = (page - 1) * pageSize;
    const items = matched.slice(start, start + pageSize);
    return { items, total: matched.length, page, pageSize, hasMore: start + items.length < matched.length };
  }

  async countSince(since: Date, level: EventLevel): Promise<number> {
    const t = since.getTime();
    let n = 0;
    for (const e of this.buf) if (e.level === level && Date.parse(e.createdAt) >= t) n++;
    return n;
  }

  async lastAt(level: EventLevel): Promise<string | null> {
    for (let i = this.buf.length - 1; i >= 0; i--) if (this.buf[i].level === level) return this.buf[i].createdAt;
    return null;
  }

  async pruneOlderThan(cutoff: Date): Promise<number> {
    const before = this.buf.length;
    this.buf = this.buf.filter((e) => Date.parse(e.createdAt) >= cutoff.getTime());
    return before - this.buf.length;
  }

  clear(): void {
    this.buf = [];
  }
}

/** Minimal shape of prisma.eventLog used here (keeps tests free of a generated client). */
export type EventLogDelegate = {
  create(args: { data: Record<string, unknown> }): Promise<unknown>;
  findMany(args: Record<string, unknown>): Promise<Array<Record<string, unknown>>>;
  count(args: Record<string, unknown>): Promise<number>;
  findFirst(args: Record<string, unknown>): Promise<Record<string, unknown> | null>;
  deleteMany(args: Record<string, unknown>): Promise<{ count: number }>;
};

/** Database row to event. */
function rowToEvent(row: Record<string, unknown>): AppEvent {
  const created = row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt);
  return {
    id: String(row.id),
    createdAt: created,
    level: row.level as EventLevel,
    type: row.type as EventType,
    summary: String(row.summary ?? ""),
    doctorId: (row.doctorId as string | null) ?? null,
    requestId: (row.requestId as string | null) ?? null,
    actorId: (row.actorId as string | null) ?? null,
    actorRole: (row.actorRole as string | null) ?? null,
    details: (row.details as Record<string, unknown> | null) ?? null,
  };
}

/**
 * Postgres (Prisma EventLog) repository, used once USE_FAKE_DATA=false (Step 16).
 * Writes also go to a ring buffer so the Registro keeps working if the DB is down.
 */
export class PrismaEventRepository implements EventRepository {
  readonly storage = "database" as const;
  readonly fallback = new MemoryEventRepository();
  constructor(
    private readonly table: EventLogDelegate,
    /** Ids of events whose details JSON contains `q` (case-insensitive), e.g. a booking id. */
    private readonly searchDetails?: (q: string) => Promise<string[]>
  ) {}

  async insert(event: AppEvent): Promise<void> {
    this.fallback.insertSync(event);
    try {
      await this.table.create({
        data: {
          id: event.id,
          createdAt: new Date(event.createdAt),
          level: event.level,
          type: event.type,
          summary: event.summary,
          doctorId: event.doctorId ?? null,
          requestId: event.requestId ?? null,
          actorId: event.actorId ?? null,
          actorRole: event.actorRole ?? null,
          details: event.details ?? undefined,
        },
      });
    } catch (err) {
      // Never recurse into recordEvent here.
      log.error({ err: { message: (err as Error)?.message } }, "event log: DB insert failed (kept in memory)");
    }
  }

  private async where(f: EventQuery): Promise<Record<string, unknown>> {
    const where: Record<string, unknown> = {};
    if (f.levels?.length) where.level = { in: f.levels };
    if (f.type) where.type = f.type.endsWith(".") ? { startsWith: f.type } : f.type;
    if (f.doctorId) where.doctorId = f.doctorId;
    if (f.requestId) where.requestId = f.requestId;
    if (f.from || f.to) {
      where.createdAt = { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lt: f.to } : {}) };
    }
    if (f.q) {
      where.OR = [
        { summary: { contains: f.q, mode: "insensitive" } },
        { type: { contains: f.q, mode: "insensitive" } },
        { requestId: { contains: f.q } },
        { doctorId: { contains: f.q } },
        { actorId: { contains: f.q } },
      ];
      if (this.searchDetails) {
        const ids = await this.searchDetails(f.q);
        if (ids.length) (where.OR as unknown[]).push({ id: { in: ids } });
      }
    }
    return where;
  }

  async query(filter: EventQuery): Promise<AdminEventsPage> {
    const { page, pageSize } = normalizePaging(filter);
    try {
      const where = await this.where(filter);
      const [rows, total] = await Promise.all([
        this.table.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * pageSize, take: pageSize }),
        this.table.count({ where }),
      ]);
      const items = rows.map(rowToEvent);
      return { items, total, page, pageSize, hasMore: (page - 1) * pageSize + items.length < total };
    } catch (err) {
      log.error({ err: { message: (err as Error)?.message } }, "event log: DB query failed; using memory");
      return this.fallback.query(filter);
    }
  }

  async countSince(since: Date, level: EventLevel): Promise<number> {
    try {
      return await this.table.count({ where: { level, createdAt: { gte: since } } });
    } catch {
      return this.fallback.countSince(since, level);
    }
  }

  async lastAt(level: EventLevel): Promise<string | null> {
    try {
      const row = await this.table.findFirst({ where: { level }, orderBy: { createdAt: "desc" } });
      return row ? rowToEvent(row).createdAt : null;
    } catch {
      return this.fallback.lastAt(level);
    }
  }

  async pruneOlderThan(cutoff: Date): Promise<number> {
    await this.fallback.pruneOlderThan(cutoff);
    const res = await this.table.deleteMany({ where: { createdAt: { lt: cutoff } } });
    return res.count;
  }

  async purgeSubjects(ids: string[], tx?: unknown): Promise<number> {
    await this.fallback.purgeSubjects(ids);
    const t = ((tx as { eventLog?: EventLogDelegate } | undefined)?.eventLog ?? this.table) as EventLogDelegate;
    const res = await t.deleteMany({
      where: {
        OR: [
          { doctorId: { in: ids } },
          { actorId: { in: ids } },
          ...ids.flatMap((id) => ["userId", "patientId", "facilityId", "doctorId"].map((k) => ({ details: { path: [k], equals: id } }))),
        ],
      },
    });
    return res.count;
  }
}

let repo: EventRepository | null = null;

/** Postgres repository when configured, otherwise memory. */
function createDefaultRepository(): EventRepository {
  const useFake = (process.env.USE_FAKE_DATA ?? "true").toLowerCase() !== "false";
  if (useFake) return new MemoryEventRepository();
  // Lazy: only DB mode needs the generated Prisma client.
   
  const { prisma } = require("../db/prisma") as typeof import("../db/prisma");
  return new PrismaEventRepository(prisma.eventLog as unknown as EventLogDelegate, async (q) => {
    // Same as the memory search: also match inside the details JSON (booking ids…).
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const rows = await prisma.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "event_logs" WHERE "details"::text ILIKE ${like} ORDER BY "createdAt" DESC LIMIT 500`;
    return rows.map((r) => r.id);
  });
}

/** Current event repository. */
export function getEventRepository(): EventRepository {
  if (!repo) repo = createDefaultRepository();
  return repo;
}

/** Tests: swap the repository (null → fresh default). */
export function setEventRepository(next: EventRepository | null): void {
  repo = next;
}

/** Tests: fresh in-memory log. Returns it for direct inspection. */
export function resetEventsForTests(): MemoryEventRepository {
  const mem = new MemoryEventRepository();
  repo = mem;
  return mem;
}

/** Random event id. */
function newEventId(): string {
  return `ev_${Date.now().toString(36)}${randomBytes(4).toString("hex")}`;
}

/** Record an event. Never throws. Returns the stored (redacted) event. */
export function recordEvent(input: RecordEventInput): AppEvent | null {
  try {
    const actor = getRequestActor();
    const event: AppEvent = {
      id: newEventId(),
      createdAt: (input.now ?? new Date()).toISOString(),
      level: input.level ?? DEFAULT_LEVEL[input.type] ?? "info",
      type: input.type,
      summary: redactText(input.summary, SUMMARY_MAX),
      doctorId: input.doctorId ?? null,
      requestId: input.requestId === undefined ? getRequestId() ?? null : input.requestId,
      actorId: input.actorId === undefined ? actor?.id ?? null : input.actorId,
      actorRole: input.actorRole === undefined ? actor?.role ?? null : input.actorRole,
      details: input.details ? (redactValue(input.details) as Record<string, unknown>) : null,
    };
    const line = {
      event: { id: event.id, type: event.type, doctorId: event.doctorId, details: event.details },
      ...(event.requestId && event.requestId !== getRequestId() ? { requestId: event.requestId } : {}),
    };
    log[event.level](line, event.summary);
    void getEventRepository()
      .insert(event)
      .catch(() => undefined);
    return event;
  } catch (err) {
    log.error({ err: { message: (err as Error)?.message } }, "recordEvent failed");
    return null;
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Does this event count toward the Registro badge (error in the last 24 h)? */
function isBadgeEvent(e: AppEvent, now: Date = new Date()): boolean {
  return e.level === "error" && Date.parse(e.createdAt) >= now.getTime() - DAY_MS;
}

/**
 * Registro page. With a viewer, each item carries `unread`: true for badge events
 * (errors of the last 24 h) that viewer has not opened yet.
 */
export async function queryEvents(filter: EventQuery, viewerId?: string, now: Date = new Date()): Promise<AdminEventsPage> {
  const page = await getEventRepository().query(filter);
  if (!viewerId) return page;
  const candidates = page.items.filter((e) => isBadgeEvent(e, now)).map((e) => e.id);
  const read = await getEventReadStore().readIds(viewerId, candidates);
  return {
    ...page,
    items: page.items.map((e) => ({ ...e, unread: isBadgeEvent(e, now) && !read.has(e.id) })),
  };
}

/** Errors of the last 24 h the viewer has not opened (the red tab badge). */
async function countUnreadErrors(viewerId: string, since: Date, total: number): Promise<number> {
  const r = getEventRepository();
  let readCount = 0;
  // Look at up to 10 pages (2,000 errors); beyond that the count is an upper bound.
  for (let page = 1; page <= 10; page++) {
    const res = await r.query({ levels: ["error"], from: since, page, pageSize: MAX_READ_IDS });
    const read = await getEventReadStore().readIds(
      viewerId,
      res.items.map((e) => e.id)
    );
    readCount += read.size;
    if (!res.hasMore) break;
  }
  return Math.max(0, total - readCount);
}

/** Counts for the admin dashboard (unread, errors, last 24 h). */
export async function getEventsSummary(now: Date = new Date(), viewerId?: string): Promise<AdminEventsSummary> {
  const r = getEventRepository();
  const since = new Date(now.getTime() - DAY_MS);
  const [errorsLast24h, warningsLast24h, lastErrorAt] = await Promise.all([
    r.countSince(since, "error"),
    r.countSince(since, "warn"),
    r.lastAt("error"),
  ]);
  const unreadErrorsLast24h =
    viewerId === undefined ? undefined : errorsLast24h ? await countUnreadErrors(viewerId, since, errorsLast24h) : 0;
  return {
    errorsLast24h,
    ...(unreadErrorsLast24h === undefined ? {} : { unreadErrorsLast24h }),
    warningsLast24h,
    lastErrorAt,
    storage: r.storage,
    capacity: r.storage === "memory" ? EVENT_RING_CAPACITY : null,
    retentionDays: r.storage === "database" ? EVENT_RETENTION_DAYS : null,
  };
}

/** Mark events as read by the viewer (opened in the Registro). Ids are sanitized by the caller. */
export async function markEventsRead(viewerId: string, eventIds: string[], now: Date = new Date()): Promise<void> {
  await getEventReadStore().markRead(viewerId, [...new Set(eventIds)].slice(0, MAX_READ_IDS), now);
}

/** Delete events older than the retention window (DB mode; runs daily). */
export async function pruneOldEvents(now: Date = new Date()): Promise<number> {
  const r = getEventRepository();
  if (r.storage !== "database") return 0;
  const cutoff = new Date(now.getTime() - EVENT_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  try {
    const n = await r.pruneOlderThan(cutoff);
    if (n) log.info({ pruned: n }, "event log: pruned old events");
    // Read marks only matter for the last 24 h of errors; keep them as long as events.
    await getEventReadStore()
      .pruneOlderThan(cutoff)
      .catch(() => 0);
    return n;
  } catch (err) {
    log.error({ err: { message: (err as Error)?.message } }, "event log: prune failed");
    return 0;
  }
}
