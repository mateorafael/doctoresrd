/** Node only (tests / local dev): never imported by the Worker bundle. */
import { setEcfBindings, type D1Like, type D1Stmt, type EcfBindings, type KVLike } from "./bindings";

/** Node only: SQLite in memory (or a file) behind the D1 API subset used here. */
export async function useLocalBindings(file = ":memory:"): Promise<EcfBindings> {
  const { DatabaseSync } = await import("node:sqlite");
  const sqlite = new DatabaseSync(file);
  const norm = (v: unknown[]) => v.map((x) => (x === undefined ? null : typeof x === "boolean" ? Number(x) : x)) as never[];
  class Stmt implements D1Stmt {
    constructor(readonly sql: string, readonly args: unknown[] = []) {}
    bind(...v: unknown[]) { return new Stmt(this.sql, v); }
    async first<T>() { return ((sqlite.prepare(this.sql).get(...norm(this.args)) as T) ?? null); }
    async all<T>() { return { results: sqlite.prepare(this.sql).all(...norm(this.args)) as T[] }; }
    async run() { const r = sqlite.prepare(this.sql).run(...norm(this.args)); return { results: [], meta: { changes: Number(r.changes) } }; }
    runSync() { const r = sqlite.prepare(this.sql).run(...norm(this.args)); return { results: [], meta: { changes: Number(r.changes) } }; }
  }
  const db: D1Like = {
    prepare: (sql) => new Stmt(sql),
    async batch(stmts) {
      sqlite.exec("BEGIN");
      try {
        const out = stmts.map((s) => (s as Stmt).runSync());
        sqlite.exec("COMMIT");
        return out;
      } catch (e) {
        sqlite.exec("ROLLBACK");
        throw e;
      }
    },
    async exec(sql) { sqlite.exec(sql); },
  };
  const m = new Map<string, Uint8Array>();
  const kv: KVLike = {
    async get(k) { const v = m.get(k); return v ? (v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) as ArrayBuffer) : null; },
    async put(k, v) { m.set(k, typeof v === "string" ? new TextEncoder().encode(v) : v instanceof Uint8Array ? new Uint8Array(v) : new Uint8Array(v)); },
  };
  const b = { db, kv };
  setEcfBindings(b);
  return b;
}
