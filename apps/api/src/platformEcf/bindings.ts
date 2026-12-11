/**
 * Cloudflare bindings for DoctoresRD's own e-CFs (Free plan, hard caps, no card):
 *  - D1 `ECF_DB`: index, metadata and the signed XML (rows < 2 MB).
 *  - Workers KV `ECF_KV`: PDF bytes (key `pdf/<id>`).
 * The Durable Object puts them on globalThis at boot (worker/index.ts). In Node (tests, local
 * dev) `useLocalBindings()` (localBindings.ts, never bundled) installs an in-process SQLite (node:sqlite) + Map with the same API.
 */
export type D1Result<T = Record<string, unknown>> = { results: T[]; meta?: { changes?: number } };
/** Minimal D1 prepared statement. */
export interface D1Stmt {
  bind(...v: unknown[]): D1Stmt;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<D1Result>;
}
/** Minimal D1 database. */
export interface D1Like {
  prepare(sql: string): D1Stmt;
  batch(stmts: D1Stmt[]): Promise<D1Result[]>;
  exec(sql: string): Promise<unknown>;
}
/** Minimal KV namespace. */
export interface KVLike {
  get(key: string, type: "arrayBuffer"): Promise<ArrayBuffer | null>;
  put(key: string, value: ArrayBuffer | Uint8Array | string, opts?: { metadata?: unknown }): Promise<void>;
}
/** Cloudflare bindings for platform e-CF records. */
export type EcfBindings = { db: D1Like; kv: KVLike };

type G = { __drdEcfBindings?: EcfBindings; __drdWaitUntil?: (p: Promise<unknown>) => void };
const g = globalThis as G;

/** Current bindings (null outside Workers). */
export function ecfBindings(): EcfBindings | null {
  return g.__drdEcfBindings ?? null;
}
/** Sets the bindings (Worker startup and tests). */
export function setEcfBindings(b: EcfBindings | null): void {
  g.__drdEcfBindings = b ?? undefined;
}
/** Keeps background work alive after the response inside the Durable Object (ctx.waitUntil). */
export function runInBackground(p: Promise<unknown>): void {
  const keep = p.catch(() => undefined);
  if (g.__drdWaitUntil) g.__drdWaitUntil(keep);
}
