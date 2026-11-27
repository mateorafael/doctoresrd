#!/usr/bin/env node
/**
 * `prisma migrate deploy` over Neon's WebSocket driver (port 443), for hosts that can't reach
 * Postgres on 5432 (the box) now that the API runs on Cloudflare Workers.
 * Applies committed migrations missing from _prisma_migrations, each in its own transaction,
 * recording them exactly like Prisma (sha256 checksum of migration.sql), so Prisma stays in sync.
 *   DATABASE_URL=<owner/direct URL> node apps/api/scripts/neonMigrate.mjs [--dry-run]
 */
import { Pool, neonConfig } from "@neondatabase/serverless";
import { createHash, randomUUID } from "node:crypto";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import ws from "ws";

neonConfig.webSocketConstructor = ws;
const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "prisma", "migrations");
const dry = process.argv.includes("--dry-run");
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
try {
  const done = new Map((await pool.query(`select migration_name, finished_at, rolled_back_at from _prisma_migrations`)).rows.map((r) => [r.migration_name, r]));
  const failed = [...done.values()].filter((r) => !r.finished_at && !r.rolled_back_at);
  if (failed.length) throw new Error(`failed migration(s) need attention: ${failed.map((r) => r.migration_name).join(", ")}`);
  const pending = readdirSync(dir).filter((n) => existsSync(join(dir, n, "migration.sql")) && !done.has(n)).sort();
  console.log(`${done.size} applied, ${pending.length} pending${pending.length ? ": " + pending.join(", ") : ""}`);
  if (!dry) {
    for (const name of pending) {
      const sql = readFileSync(join(dir, name, "migration.sql"), "utf8");
      const c = await pool.connect();
      try {
        await c.query("begin");
        await c.query("select pg_advisory_xact_lock(72707369)");
        await c.query(sql);
        await c.query(
          `insert into _prisma_migrations (id, checksum, migration_name, started_at, finished_at, applied_steps_count) values ($1, $2, $3, now(), now(), 1)`,
          [randomUUID(), createHash("sha256").update(sql).digest("hex"), name]
        );
        await c.query("commit");
        console.log(`applied ${name}`);
      } catch (e) {
        await c.query("rollback").catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    }
  }
} finally {
  await pool.end();
}
