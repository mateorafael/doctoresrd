/**
 * Restores a production (Cloudflare Workers) logical backup into a Postgres database.
 *
 * Production writes doctoresrd-YYYY-MM-DDTHHMMSSZ.json.gz.enc: every table of the public schema as JSON,
 * gzipped, then AES-256-GCM encrypted with BACKUP_ENCRYPTION_KEY (see services/backup.ts and docs/backups.md).
 * The pg_dump files (.dump.enc) are restored by backupRestore.ts instead.
 *
 *   RESTORE_DATABASE_URL=postgresql://... BACKUP_ENCRYPTION_KEY=... [GDRIVE_*=...] \
 *     node dist/scripts/restoreLogicalBackup.js [--latest | <file name in Drive> | <local .json.gz.enc path>] \
 *       [--list] [--dry-run] [--force]
 *
 * - The key only comes from BACKUP_ENCRYPTION_KEY. Nothing secret is ever printed (not the key, not the URL).
 * - The target only comes from RESTORE_DATABASE_URL, never from DATABASE_URL.
 * - The target must already have the migrated schema (the _prisma_migrations table is not restored).
 * - Without --force the script refuses a target that looks like production: the same database as DATABASE_URL or
 *   PROD_DATABASE_URL, a host matching RESTORE_PROTECTED_HOSTS (comma separated), or any target that already
 *   holds rows in a table the backup would fill.
 * - --dry-run decrypts and validates the file and prints the rows per table. It opens no database connection.
 * - Everything is inserted in ONE transaction: any error rolls the whole restore back.
 */
import "dotenv/config";
import { existsSync, readFileSync } from "fs";
import { gunzipSync } from "zlib";
import { decryptBackup, storage } from "../services/backup";

export interface LogicalBackup {
  format: string;
  at: string;
  tables: Record<string, Record<string, unknown>[]>;
}

/** Tables that are never restored (the target keeps its own migration history). */
export const SKIP_TABLES = new Set(["_prisma_migrations"]);
const FORMAT = "doctoresrd-json-v1";
const TABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;
const BATCH_ROWS = 500;

/** Decrypts (BACKUP_ENCRYPTION_KEY unless a key is given), gunzips and validates a logical backup. */
export function parseLogicalBackup(blob: Buffer, key?: Buffer): LogicalBackup {
  const plain = key ? decryptBackup(blob, key) : decryptBackup(blob);
  let json: unknown;
  try {
    json = JSON.parse(gunzipSync(plain).toString("utf8"));
  } catch {
    throw new Error("not a logical backup: the decrypted content is not gzipped JSON (is this a pg_dump file? use backupRestore.js)");
  }
  const b = json as Partial<LogicalBackup> | null;
  if (!b || b.format !== FORMAT || typeof b.at !== "string" || !b.tables || typeof b.tables !== "object") {
    throw new Error("unsupported backup format (expected " + FORMAT + ")");
  }
  for (const [name, rows] of Object.entries(b.tables)) {
    if (!TABLE_NAME.test(name)) throw new Error("invalid table name in backup");
    if (!Array.isArray(rows)) throw new Error("invalid rows for table " + name);
  }
  return b as LogicalBackup;
}

/** Tables (and row counts) the restore would write, in name order. */
export function plannedTables(b: LogicalBackup): { table: string; rows: number }[] {
  return Object.entries(b.tables)
    .filter(([t]) => !SKIP_TABLES.has(t))
    .map(([table, rows]) => ({ table, rows: rows.length }))
    .sort((a, c) => a.table.localeCompare(c.table));
}

/** "host:port/database", lowercase, without credentials; null when the URL cannot be parsed. */
export function dbIdentity(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return (u.hostname + ":" + (u.port || "5432") + u.pathname).toLowerCase();
  } catch {
    return null;
  }
}

/** Why the target counts as production, or null when it does not. */
export function protectedReason(target: string, env: Record<string, string | undefined>): string | null {
  const id = dbIdentity(target);
  if (!id) return "the target URL cannot be parsed";
  for (const name of ["DATABASE_URL", "PROD_DATABASE_URL"]) {
    if (dbIdentity(env[name]) === id) return "the target is the same database as " + name;
  }
  const host = id.split(":")[0]!;
  for (const h of (env.RESTORE_PROTECTED_HOSTS ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean)) {
    if (host.includes(h)) return "the target host matches RESTORE_PROTECTED_HOSTS";
  }
  return null;
}

/** Parents before children (foreign keys); tables in a cycle go last, alphabetically. */
export function orderTables(tables: string[], fks: { child: string; parent: string }[]): string[] {
  const set = new Set(tables);
  const deps = new Map<string, Set<string>>(tables.map((t) => [t, new Set()]));
  for (const { child, parent } of fks) if (child !== parent && set.has(child) && set.has(parent)) deps.get(child)!.add(parent);
  const out: string[] = [];
  const left = new Set([...tables].sort());
  for (;;) {
    const ready = [...left].filter((t) => [...deps.get(t)!].every((p) => !left.has(p)));
    if (!ready.length) break;
    for (const t of ready) { out.push(t); left.delete(t); }
  }
  return [...out, ...left];
}

/** Insert of a JSON batch into one table; columns are matched by name. */
export function insertSql(table: string): string {
  if (!TABLE_NAME.test(table)) throw new Error("invalid table name");
  return "insert into \"" + table + "\" select * from json_populate_recordset(null::\"" + table + "\", $1::json)";
}

interface Conn {
  query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  close(): Promise<void>;
}

/** Connects with the Neon WebSocket driver (port 443) for Neon hosts, plain pg (port 5432) otherwise. */
async function connect(url: string): Promise<Conn> {
  const host = new URL(url).hostname;
  if (host.endsWith(".neon.tech")) {
    const { Pool, neonConfig } = await import("@neondatabase/serverless");
    const wsModule = (await import("ws" as string)) as { default: never };
    neonConfig.webSocketConstructor = wsModule.default;
    const pool = new Pool({ connectionString: url, max: 1 });
    const client = await pool.connect();
    return { query: (t, p) => client.query(t, p as unknown[]) as never, close: async () => { client.release(); await pool.end(); } };
  }
  const { Client } = await import("pg");
  const client = new Client({ connectionString: url });
  await client.connect();
  return { query: (t, p) => client.query(t, p as unknown[]) as never, close: () => client.end() };
}

export interface Io { log: (m: string) => void }

/** Reads the backup blob: a local path, a file name from the Drive folder, or the latest one. */
async function loadBlob(arg: string, io: Io): Promise<Buffer> {
  if (existsSync(arg)) return readFileSync(arg);
  const files = (await storage.list()).filter((f) => f.name.endsWith(".json.gz.enc"));
  const f = arg === "--latest" ? [...files].sort((a, b) => a.createdTime.localeCompare(b.createdTime)).pop() : files.find((x) => x.name === arg);
  if (!f) throw new Error("logical backup not found: " + arg);
  io.log("downloading " + f.name);
  return storage.download(f);
}

/** CLI entry: returns the process exit code. */
export async function main(argv: string[], env: Record<string, string | undefined>, io: Io = { log: console.log }): Promise<number> {
  const flags = new Set(argv.filter((a) => a.startsWith("--")));
  const positional = argv.filter((a) => !a.startsWith("--"))[0];
  if (flags.has("--list")) {
    for (const f of (await storage.list()).filter((x) => x.name.endsWith(".json.gz.enc"))) io.log(f.createdTime + " " + f.name);
    return 0;
  }
  const force = flags.has("--force");
  const dry = flags.has("--dry-run");
  const target = env.RESTORE_DATABASE_URL;
  if (!dry && !target) throw new Error("RESTORE_DATABASE_URL is required (it never defaults to DATABASE_URL)");

  const reason = target ? protectedReason(target, env) : null;
  if (reason && !force) {
    if (!dry) throw new Error("refusing to restore: " + reason + ". Pass --force only if overwriting this database is the decision.");
    io.log("dry run: a real run would be REFUSED without --force (" + reason + ")");
  }

  const backup = parseLogicalBackup(await loadBlob(positional ?? "--latest", io));
  const plan = plannedTables(backup);
  io.log("backup taken at " + backup.at + ": " + plan.length + " tables, " + plan.reduce((n, t) => n + t.rows, 0) + " rows");
  if (dry) {
    for (const t of plan) io.log("  " + t.table + ": " + t.rows);
    io.log("dry run: nothing was written");
    return 0;
  }

  const db = await connect(target!);
  try {
    const present = new Set((await db.query("select tablename from pg_tables where schemaname = 'public'")).rows.map((r) => String(r.tablename)));
    const missing = plan.filter((t) => t.rows > 0 && !present.has(t.table)).map((t) => t.table);
    if (missing.length) throw new Error("the target lacks tables from the backup (run the migrations first): " + missing.join(", "));
    const toLoad = plan.filter((t) => t.rows > 0).map((t) => t.table);
    if (!force) {
      for (const t of toLoad) {
        if ((await db.query("select 1 from \"" + t + "\" limit 1")).rows.length) {
          throw new Error("refusing to restore: the target already has rows in " + t + ". Pass --force only if that is the decision.");
        }
      }
    }
    const fks = (await db.query(
      "select cl.relname as child, pl.relname as parent from pg_constraint c join pg_class cl on cl.oid = c.conrelid join pg_class pl on pl.oid = c.confrelid where c.contype = 'f' and cl.relnamespace = 'public'::regnamespace",
    )).rows.map((r) => ({ child: String(r.child), parent: String(r.parent) }));

    await db.query("begin");
    try {
      await db.query("savepoint rep");
      try {
        await db.query("set local session_replication_role = replica"); // skips FK checks and append-only guards when allowed
      } catch {
        await db.query("rollback to savepoint rep");
      }
      for (const table of orderTables(toLoad, fks)) {
        const rows = backup.tables[table]!;
        for (let i = 0; i < rows.length; i += BATCH_ROWS) await db.query(insertSql(table), [JSON.stringify(rows.slice(i, i + BATCH_ROWS))]);
        io.log("  " + table + ": " + rows.length);
      }
      const seqs = (await db.query(
        "select t.relname as tbl, a.attname as col, s.relname as seq from pg_class s join pg_depend d on d.objid = s.oid and d.classid = 'pg_class'::regclass and d.refclassid = 'pg_class'::regclass and d.deptype in ('a','i') join pg_class t on t.oid = d.refobjid join pg_attribute a on a.attrelid = t.oid and a.attnum = d.refobjsubid where s.relkind = 'S' and t.relnamespace = 'public'::regnamespace",
      )).rows;
      for (const s of seqs) {
        const tbl = String(s.tbl), col = String(s.col), seq = String(s.seq);
        if (![tbl, col, seq].every((n) => TABLE_NAME.test(n)) || !toLoad.includes(tbl)) continue;
        await db.query("select setval('\"" + seq + "\"', coalesce((select max(\"" + col + "\") from \"" + tbl + "\"), 0) + 1, false)");
      }
      await db.query("commit");
    } catch (e) {
      await db.query("rollback").catch(() => undefined);
      throw e;
    }
    io.log("restore ok (" + toLoad.length + " tables with rows)");
    return 0;
  } finally {
    await db.close();
  }
}

if (require.main === module) {
  main(process.argv.slice(2), process.env).then(
    (code) => process.exit(code),
    (e) => { console.error(String((e as Error).message ?? e)); process.exit(1); },
  );
}
