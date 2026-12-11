/**
 * Nightly encrypted Postgres backups (MISPAS). pg_dump -Fc -> AES-256-GCM with
 * BACKUP_ENCRYPTION_KEY (env only, never in the DB) -> Google Drive (separate
 * free storage, OAuth refresh token) -> prune files older than BACKUP_RETENTION_DAYS.
 * File format: "DRDB1" | iv(12) | ciphertext | tag(16). See docs/backups.md.
 * BACKUP_LOCAL_DIR swaps Drive for a local folder (tests / restore drills).
 */
import { spawn } from "child_process";
import { createCipheriv, createDecipheriv, randomBytes } from "crypto";
import { promises as fs } from "fs";
import path from "path";
import { isDemoMode } from "../config/demoMode";
import { parseEncryptionKey } from "./tokenCrypto";

const MAGIC = Buffer.from("DRDB1");
const env = process.env;

/** Backup encryption key from the environment. */
function backupKey(): Buffer {
  const k = parseEncryptionKey(env.BACKUP_ENCRYPTION_KEY);
  if (!k) throw new Error("BACKUP_ENCRYPTION_KEY missing or not 32 bytes (hex/base64)");
  return k;
}
/** Encrypts a backup with AES-256-GCM. */
export function encryptBackup(plain: Buffer, key = backupKey()): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([MAGIC, iv, ct, c.getAuthTag()]);
}
/** Decrypts a backup. */
export function decryptBackup(blob: Buffer, key = backupKey()): Buffer {
  if (!blob.subarray(0, 5).equals(MAGIC)) throw new Error("not a DRDB1 backup");
  const iv = blob.subarray(5, 17), tag = blob.subarray(blob.length - 16);
  const d = createDecipheriv("aes-256-gcm", key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(blob.subarray(17, blob.length - 16)), d.final()]);
}

/** libpq rejects Prisma-only params (schema, pgbouncer, connection_limit...). */
export function libpqUrl(url: string): string {
  const u = new URL(url);
  for (const p of ["schema", "pgbouncer", "connection_limit", "pool_timeout", "socket_timeout", "statement_cache_size"]) u.searchParams.delete(p);
  return u.toString();
}
/** Runs a command, piping input, and returns stdout. */
function run(cmd: string, args: string[], input?: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"] });
    const out: Buffer[] = [], err: Buffer[] = [];
    p.stdout.on("data", (d) => out.push(d));
    p.stderr.on("data", (d) => err.push(d));
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(`${cmd} exit ${code}: ${Buffer.concat(err).toString().slice(0, 300)}`))));
    p.stdin.end(input);
  });
}
/** pg_dump in custom format. */
const pgDump = (dbUrl: string) => run(env.PG_DUMP_BIN || "pg_dump", ["-Fc", "--no-owner", "--no-acl", "-d", libpqUrl(dbUrl)]);
/** pg_restore of a dump. */
export const pgRestore = (dbUrl: string, dump: Buffer) =>
  run(env.PG_RESTORE_BIN || "pg_restore", ["--no-owner", "--no-acl", "--clean", "--if-exists", "-d", libpqUrl(dbUrl)], dump);

// ---- storage: Google Drive (or a local dir) ----
interface BackupFile { id: string; name: string; createdTime: string }
/** Google Drive access token from the refresh token. */
async function driveToken(): Promise<string> {
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({ client_id: env.GDRIVE_CLIENT_ID!, client_secret: env.GDRIVE_CLIENT_SECRET!, refresh_token: env.GDRIVE_REFRESH_TOKEN!, grant_type: "refresh_token" }),
  });
  if (!r.ok) throw new Error(`drive token HTTP ${r.status}`);
  return ((await r.json()) as { access_token: string }).access_token;
}
const DRIVE = "https://www.googleapis.com/drive/v3/files";
/** Encrypted backups on Google Drive: upload, list, download, prune. */
export const storage = {
  async list(): Promise<BackupFile[]> {
    if (env.BACKUP_LOCAL_DIR) {
      const names = (await fs.readdir(env.BACKUP_LOCAL_DIR).catch(() => [])).filter((n) => n.endsWith(".enc"));
      return Promise.all(names.map(async (n) => ({ id: n, name: n, createdTime: (await fs.stat(path.join(env.BACKUP_LOCAL_DIR!, n))).mtime.toISOString() })));
    }
    const q = encodeURIComponent(`'${env.GDRIVE_FOLDER_ID}' in parents and trashed=false and name contains '.enc'`);
    const r = await fetch(`${DRIVE}?q=${q}&fields=files(id,name,createdTime)&pageSize=1000&orderBy=createdTime`, { headers: { Authorization: `Bearer ${await driveToken()}` } });
    if (!r.ok) throw new Error(`drive list HTTP ${r.status}`);
    return ((await r.json()) as { files: BackupFile[] }).files;
  },
  async upload(name: string, data: Buffer): Promise<void> {
    if (env.BACKUP_LOCAL_DIR) { await fs.mkdir(env.BACKUP_LOCAL_DIR, { recursive: true }); return fs.writeFile(path.join(env.BACKUP_LOCAL_DIR, name), data); }
    const b = "drdbackup" + randomBytes(8).toString("hex");
    const meta = JSON.stringify({ name, parents: [env.GDRIVE_FOLDER_ID] });
    const body = Buffer.concat([
      Buffer.from(`--${b}\r\nContent-Type: application/json\r\n\r\n${meta}\r\n--${b}\r\nContent-Type: application/octet-stream\r\n\r\n`), data, Buffer.from(`\r\n--${b}--`),
    ]);
    const r = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart", {
      method: "POST", headers: { Authorization: `Bearer ${await driveToken()}`, "Content-Type": `multipart/related; boundary=${b}` }, body,
    });
    if (!r.ok) throw new Error(`drive upload HTTP ${r.status}`);
  },
  async download(f: BackupFile): Promise<Buffer> {
    if (env.BACKUP_LOCAL_DIR) return fs.readFile(path.join(env.BACKUP_LOCAL_DIR, f.id));
    const r = await fetch(`${DRIVE}/${f.id}?alt=media`, { headers: { Authorization: `Bearer ${await driveToken()}` } });
    if (!r.ok) throw new Error(`drive download HTTP ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  },
  async remove(f: BackupFile): Promise<void> {
    if (env.BACKUP_LOCAL_DIR) return fs.unlink(path.join(env.BACKUP_LOCAL_DIR, f.id));
    const r = await fetch(`${DRIVE}/${f.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${await driveToken()}` } });
    if (!r.ok && r.status !== 404) throw new Error(`drive delete HTTP ${r.status}`);
  },
};

/** Whether backups are configured. */
export function backupConfigured(): boolean {
  if (isDemoMode()) return false;
  return !!(env.DATABASE_URL && env.BACKUP_ENCRYPTION_KEY && (env.BACKUP_LOCAL_DIR || (env.GDRIVE_CLIENT_ID && env.GDRIVE_CLIENT_SECRET && env.GDRIVE_REFRESH_TOKEN && env.GDRIVE_FOLDER_ID)));
}
/** Today's date in Dominican time (YYYY-MM-DD). */
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Santo_Domingo" });

/** One backup per DR calendar day (idempotent across restarts / cron + timer). */
export async function runBackup(opts: { force?: boolean } = {}): Promise<{ name: string; bytes: number; pruned: number } | { skipped: string }> {
  if (!backupConfigured()) return { skipped: "not configured" };
  const files = await storage.list();
  const prefix = `doctoresrd-${today()}`;
  if (!opts.force && files.some((f) => f.name.startsWith(prefix))) return { skipped: "already done today" };
  // Cloudflare Workers can't spawn pg_dump: there we write a JSON dump of every table instead.
  const logical = !!env.DRD_WORKER;
  const enc = encryptBackup(logical ? await logicalDump() : await pgDump(env.DATABASE_URL!));
  const name = `${prefix}T${new Date().toISOString().slice(11, 19).replace(/:/g, "")}Z.${logical ? "json.gz" : "dump"}.enc`;
  await storage.upload(name, enc);
  const cutoff = Date.now() - Number(env.BACKUP_RETENTION_DAYS || 30) * 864e5;
  const old = files.filter((f) => Date.parse(f.createdTime) < cutoff);
  for (const f of old) await storage.remove(f);
  return { name, bytes: enc.length, pruned: old.length };
}

/**
 * Every public table as JSON (gzip): { format, at, tables: { name: rows[] } }. Values are as
 * stored (field-encrypted columns stay encrypted; bytea as "\\x…" hex). Raw SQL, so the
 * field-crypto extension does not touch it.
 */
async function logicalDump(): Promise<Buffer> {
  const { prisma } = await import("../db/prisma");
  const { gzipSync } = await import("node:zlib");
  const tables = await prisma.$queryRawUnsafe<{ t: string }[]>(
    `select table_name::text as t from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1`
  );
  const out: Record<string, unknown> = {};
  for (const { t } of tables) {
    const [r] = await prisma.$queryRawUnsafe<{ j: string }[]>(`select coalesce(json_agg(x), '[]'::json)::text as j from "${t.replace(/"/g, '""')}" x`);
    out[t] = JSON.parse(r?.j ?? "[]");
  }
  return gzipSync(Buffer.from(JSON.stringify({ format: "doctoresrd-json-v1", at: new Date().toISOString(), tables: out })));
}

let running = false;
/** Runs the daily backup once per day (or now when forced). */
export async function backupTick(log: (o: object, m: string) => void, force = false) {
  if (running) return { skipped: "in progress" };
  running = true;
  try {
    const r = await runBackup({ force });
    if (!("skipped" in r) || r.skipped !== "already done today") log(r, "backup");
    return r;
  } catch (e) {
    const message = String((e as Error)?.message ?? e).slice(0, 300);
    log({ err: message }, "backup failed");
    // Also in the admin Registro (Workers logs are not kept).
    void import("../observability/events").then((m) => m.recordEvent({ type: "error.unhandled", level: "error", summary: "Falló el respaldo nocturno", details: { message } })).catch(() => {});
    throw e;
  } finally { running = false; }
}
