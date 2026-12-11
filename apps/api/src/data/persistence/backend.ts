/**
 * Step 16 — data backends, chosen once at startup from USE_FAKE_DATA.
 *
 *   MemoryDataBackend  (USE_FAKE_DATA=true, default): the in-memory stores are the
 *                      whole truth; nothing to load or save (tests, local dev).
 *   PrismaDataBackend  (USE_FAKE_DATA=false): Postgres is the source of truth.
 *                      - init(): sync the specialties catalog, then load every
 *                        table into the in-memory stores (they become a cache).
 *                      - flush(): diff the stores against what was last written
 *                        and apply the changes in ONE transaction. Every
 *                        mutating request awaits it before its response is sent
 *                        (persistenceMiddleware), so a 2xx means "saved".
 *                      - on a failed write the cache is reloaded from Postgres,
 *                        so memory never drifts from the database.
 *
 * Routes and services keep their synchronous store API; only this layer talks to
 * Prisma. Constraint: ONE API instance per database (the cache is per process) —
 * do not scale the compute service to several replicas before moving reads to
 * direct queries.
 */
import type { PrismaClient } from "@prisma/client";
import { Prisma } from "@prisma/client";
import { SPECIALTY_CATALOG } from "@doctoresrd/shared";
import { moduleLogger } from "../../observability/logger";
import {
  LOAD_ORDER,
  TABLES,
  applySnapshot,
  buildCollectContext,
  takeRowsNeedingRewrite,
  type DbSnapshot,
  type Row,
  type TableName,
  type TableSpec,
} from "./tables";

const log = moduleLogger("persistence");

/** Where data lives: only in memory, or mirrored to Postgres. */
export type DataBackendMode = "memory" | "database";

/** Persistence contract: load everything at boot, then write each request's changes. */
export interface DataBackend {
  readonly mode: DataBackendMode;
  /** Bumped every time the cache is reloaded from the database. */
  readonly generation: number;
  /** False until init() has loaded the stores (requests get 503 meanwhile). */
  readonly ready: boolean;
  init(): Promise<void>;
  /** Persist pending in-memory changes (no-op in memory mode). */
  flush(): Promise<void>;
  /** Debounced background flush (after GETs, timers, post-response work). */
  scheduleFlush(delayMs?: number): void;
  /** Reload every store from the source of truth. */
  reload(): Promise<void>;
  stats(): Record<string, unknown>;
}

/** No-op backend for fake-data mode (data lives only in memory). */
export class MemoryDataBackend implements DataBackend {
  readonly mode = "memory" as const;
  readonly generation = 0;
  readonly ready = true;
  async init(): Promise<void> {}
  async flush(): Promise<void> {}
  scheduleFlush(): void {}
  async reload(): Promise<void> {}
  stats() {
    return { mode: this.mode };
  }
}

type TableChanges = {
  spec: TableSpec;
  current: Map<string, string>;
  creates: Row[];
  updates: Row[];
  deletes: string[];
};

const CHUNK = 500;

/** Splits a list into fixed-size chunks for batched writes. */
function chunks<T>(list: T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** Row (ISO strings) → Prisma data (Date objects, DbNull for empty Json). */
function toDb(spec: TableSpec, row: Row, dropKey = false): Row {
  const out: Row = { ...row };
  for (const f of spec.dateFields ?? []) {
    if (out[f] !== null && out[f] !== undefined) out[f] = new Date(String(out[f]));
  }
  for (const f of spec.dateOnlyFields ?? []) {
    if (out[f] !== null && out[f] !== undefined) out[f] = new Date(`${String(out[f]).slice(0, 10)}T00:00:00.000Z`);
  }
  for (const f of spec.nullableJsonFields ?? []) {
    if (out[f] === null || out[f] === undefined) out[f] = Prisma.DbNull;
  }
  if (dropKey) delete out[spec.key];
  return out;
}

/** Compare normalized cache fields against the row read inside a serializable
 * transaction. Concurrent direct writes abort rather than getting overwritten. */
function sameValue(a: unknown, b: unknown): boolean {
  const normalize = (v: unknown): unknown => {
    if (v instanceof Date) return v.toISOString();
    if (Array.isArray(v)) return v.map(normalize);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, normalize(x)]));
    return v;
  };
  return JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));
}
/** Optimistic concurrency check: refuses to overwrite a row another instance changed. */
function assertUnchanged(spec: TableSpec, stored: Row, base: Row, desired?: Row, fields = Object.keys(base)): void {
  for (const field of fields) {
    const value = spec.dateOnlyFields?.includes(field) && stored[field] instanceof Date
      ? (stored[field] as Date).toISOString().slice(0, 10) : stored[field];
    if (!sameValue(value, base[field]) && (!desired || !sameValue(value, desired[field])))
      throw new Error(`persistence conflict: ${spec.name}.${field}`);
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDelegate = any;

/** Postgres backend: diffs the in-memory tables against the last saved state and writes only the changes. */
export class PrismaDataBackend implements DataBackend {
  readonly mode = "database" as const;
  generation = 0;
  ready = false;
  lastInitError: string | null = null;
  private persisted = new Map<TableName, Map<string, string>>();
  private chain: Promise<void> = Promise.resolve();
  private timer: NodeJS.Timeout | null = null;
  private lastFlushAt: string | null = null;
  private lastFlushMs = 0;
  private flushCount = 0;
  private failures = 0;
  private warned = new Set<string>();

  constructor(private readonly prisma: PrismaClient) {
    for (const t of TABLES) this.persisted.set(t.name, new Map());
  }

  private delegate(client: unknown, name: TableName): AnyDelegate {
    return (client as Record<string, AnyDelegate>)[name];
  }

  async init(): Promise<void> {
    try {
      await this.prisma.$connect();
      await syncSpecialtyCatalog(this.prisma);
      await this.reload();
    } catch (err) {
      this.lastInitError = String((err as Error)?.message ?? err).split("\n").filter(Boolean).slice(-1)[0]?.slice(0, 300) ?? "error";
      throw err;
    }
    this.ready = true;
    this.lastInitError = null;
    log.info(this.stats(), "database backend ready: stores loaded from Postgres");
  }

  /** Load the whole database into the in-memory stores and reset the diff base. */
  reload(): Promise<void> {
    // A reload must never run beside an older flush and reset its diff base.
    const run = this.chain.then(() => this.reloadOnce());
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async reloadOnce(): Promise<void> {
    // Invalidate in-flight requests before the first database await.
    this.generation += 1;
    this.ready = false;
    const snapshot = {} as DbSnapshot;
    await this.prisma.$transaction(async (tx) => {
      await Promise.all(TABLES.map(async (t) => {
        snapshot[t.name] = await this.delegate(tx, t.name).findMany({
          ...(LOAD_ORDER[t.name] ? { orderBy: LOAD_ORDER[t.name] } : {}),
        });
      }));
    }, { isolationLevel: "RepeatableRead", maxWait: 10_000, timeout: 60_000 });
    applySnapshot(snapshot);
    // Diff base = what the stores look like right after loading.
    const ctx = buildCollectContext(() => undefined);
    for (const t of TABLES) {
      const m = new Map<string, string>();
      for (const row of t.collect(ctx)) m.set(String(row[t.key]), JSON.stringify(row));
      this.persisted.set(t.name, m);
    }
    // Rows whose stored form is outdated (e.g. plaintext token → encrypted): force an update.
    for (const ref of takeRowsNeedingRewrite()) {
      const [table, key] = [ref.slice(0, ref.indexOf(":")), ref.slice(ref.indexOf(":") + 1)];
      const m = this.persisted.get(table as TableName);
      if (m?.has(key)) m.set(key, "__rewrite__");
    }
    this.ready = true;
  }

  /**
   * Seed helper: mark every row already in the database as "known" so the next
   * flush updates instead of inserting, and never deletes rows missing in memory.
   */
  async primeExistingKeys(): Promise<void> {
    for (const t of TABLES) {
      const rows: Row[] = await this.delegate(this.prisma, t.name).findMany({ select: { [t.key]: true } });
      this.persisted.set(t.name, new Map(rows.map((r) => [String(r[t.key]), "__existing__"])));
    }
  }

  flush(opts: { allowDeletes?: boolean } = {}): Promise<void> {
    const run = this.chain.then(() => this.flushOnce(opts.allowDeletes !== false));
    // Keep the chain alive after failures.
    this.chain = run.catch(() => undefined);
    return run;
  }

  scheduleFlush(delayMs = 1000): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush().catch(() => undefined);
    }, delayMs);
    this.timer.unref?.();
  }

  private computeChanges(allowDeletes: boolean): TableChanges[] {
    const ctx = buildCollectContext((table, id, reason) => {
      const k = `${table}:${id}`;
      if (this.warned.has(k)) return;
      this.warned.add(k);
      log.warn({ table, id, reason }, "persistence: row not stored");
    });
    const out: TableChanges[] = [];
    for (const spec of TABLES) {
      const prev = this.persisted.get(spec.name)!;
      const current = new Map<string, string>();
      const creates: Row[] = [];
      const updates: Row[] = [];
      for (const row of spec.collect(ctx)) {
        const k = String(row[spec.key]);
        if (current.has(k)) continue; // duplicate key in memory: first wins
        const json = JSON.stringify(row);
        current.set(k, json);
        const before = prev.get(k);
        if (before === undefined) creates.push(row);
        else if (before !== json) updates.push(row);
      }
      const deletes = allowDeletes ? [...prev.keys()].filter((k) => !current.has(k)) : [];
      if (!allowDeletes) for (const k of prev.keys()) if (!current.has(k)) current.set(k, prev.get(k)!);
      out.push({ spec, current, creates, updates, deletes });
    }
    return out;
  }

  private async flushOnce(allowDeletes: boolean): Promise<void> {
    const changes = this.computeChanges(allowDeletes);
    const dirty = changes.filter((c) => c.creates.length || c.updates.length || c.deletes.length);
    if (!dirty.length) return;
    const started = Date.now();
    try {
      await this.prisma.$transaction(
        async (tx) => {
          for (const c of [...dirty].reverse()) {
            for (const key of c.deletes) {
              const d = this.delegate(tx, c.spec.name);
              const before = this.persisted.get(c.spec.name)!.get(key)!;
              const stored = await d.findUnique({ where: { [c.spec.key]: key } });
              if (!stored) continue;
              if (!before.startsWith("__")) assertUnchanged(c.spec, stored, JSON.parse(before));
              await d.deleteMany({ where: { [c.spec.key]: key } });
            }
          }
          for (const c of dirty) {
            const d = this.delegate(tx, c.spec.name);
            for (const part of chunks(c.creates)) {
              await d.createMany({ data: part.map((r) => toDb(c.spec, r)) });
            }
            for (const row of c.updates) {
              const key = String(row[c.spec.key]);
              const before = this.persisted.get(c.spec.name)!.get(key)!;
              const data = toDb(c.spec, row, true);
              if (!before.startsWith("__")) {
                const base = JSON.parse(before) as Row;
                // Only write changed columns, never a stale full cached row.
                for (const field of Object.keys(data))
                  if (sameValue(base[field], row[field])) delete data[field];
                const stored = await d.findUnique({ where: { [c.spec.key]: key } });
                if (!stored) throw new Error(`persistence conflict: ${c.spec.name}`);
                // A direct writer may already have saved our desired value.
                assertUnchanged(c.spec, stored, base, row, Object.keys(data));
              }
              await d.update({ where: { [c.spec.key]: row[c.spec.key] }, data });
            }
          }
        },
        { maxWait: 10_000, timeout: 60_000, isolationLevel: "Serializable" }
      );
    } catch (err) {
      this.failures += 1;
      log.error(
        {
          err: { message: (err as Error)?.message?.slice(0, 2000), code: (err as { code?: string })?.code },
          tables: dirty.map((c) => ({ table: c.spec.name, creates: c.creates.length, updates: c.updates.length, deletes: c.deletes.length })),
        },
        "persistence: write failed; reloading stores from Postgres"
      );
      try {
        await this.reloadOnce();
      } catch (reloadErr) {
        log.error({ err: { message: (reloadErr as Error)?.message } }, "persistence: reload after failure also failed");
      }
      throw err;
    }
    for (const c of changes) this.persisted.set(c.spec.name, c.current);
    this.flushCount += 1;
    this.lastFlushMs = Date.now() - started;
    this.lastFlushAt = new Date().toISOString();
    log.debug(
      { ms: this.lastFlushMs, tables: dirty.map((c) => `${c.spec.name}:+${c.creates.length}~${c.updates.length}-${c.deletes.length}`) },
      "persistence: flushed"
    );
  }

  stats() {
    const rows: Record<string, number> = {};
    for (const [k, v] of this.persisted) rows[k] = v.size;
    return {
      mode: this.mode,
      ready: this.ready,
      ...(this.lastInitError ? { initError: this.lastInitError } : {}),
      generation: this.generation,
      flushes: this.flushCount,
      failures: this.failures,
      lastFlushAt: this.lastFlushAt,
      lastFlushMs: this.lastFlushMs,
      rows,
    };
  }
}

/** Specialties / subspecialties catalog (shared/specialtiesCatalog) → DB. Idempotent. */
export async function syncSpecialtyCatalog(prisma: PrismaClient): Promise<{ specialties: number; subspecialties: number }> {
  const [specs, subs] = await Promise.all([
    prisma.specialty.findMany(),
    prisma.subspecialty.findMany(),
  ]);
  const specById = new Map(specs.map((s) => [s.id, s]));
  const subById = new Map(subs.map((s) => [s.id, s]));
  for (const s of SPECIALTY_CATALOG) {
    const cur = specById.get(s.id);
    if (!cur) await prisma.specialty.create({ data: { id: s.id, name: s.name, nameEs: s.nameEs } });
    else if (cur.name !== s.name || cur.nameEs !== s.nameEs) {
      await prisma.specialty.update({ where: { id: s.id }, data: { name: s.name, nameEs: s.nameEs } });
    }
    for (const sub of s.subspecialties) {
      const c = subById.get(sub.id);
      if (!c) {
        await prisma.subspecialty.create({ data: { id: sub.id, specialtyId: s.id, name: sub.name, nameEs: sub.nameEs } });
      } else if (c.name !== sub.name || c.nameEs !== sub.nameEs || c.specialtyId !== s.id) {
        await prisma.subspecialty.update({ where: { id: sub.id }, data: { specialtyId: s.id, name: sub.name, nameEs: sub.nameEs } });
      }
    }
  }
  return {
    specialties: SPECIALTY_CATALOG.length,
    subspecialties: SPECIALTY_CATALOG.reduce((n, s) => n + s.subspecialties.length, 0),
  };
}
