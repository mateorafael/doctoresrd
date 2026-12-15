/**
 * restoreLogicalBackup against a real Postgres: parent/child tables with a foreign key, bytea, jsonb, timestamptz and a
 * serial column, restored into a throw-away database. Runs only when TEST_ADMIN_DATABASE_URL (an owner role that can
 * CREATE DATABASE) is set, like the other *Db tests (CI job "e2e-db").
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "crypto";
import { gzipSync } from "zlib";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { Client } from "pg";
import { encryptBackup } from "../services/backup";
import { main } from "../scripts/restoreLogicalBackup";

const ADMIN = process.env.TEST_ADMIN_DATABASE_URL;

function withDb(url: string, db: string): string {
  const u = new URL(url);
  u.pathname = "/" + db;
  return u.toString();
}

test("restores a logical backup in one transaction, in FK order, and refuses non-empty targets without --force", { skip: !ADMIN }, async () => {
  const name = "drd_restore_" + randomBytes(4).toString("hex");
  const admin = new Client({ connectionString: ADMIN });
  await admin.connect();
  await admin.query('create database "' + name + '"');
  const url = withDb(ADMIN!, name);
  const key = randomBytes(32);
  const saved = process.env.BACKUP_ENCRYPTION_KEY;
  process.env.BACKUP_ENCRYPTION_KEY = key.toString("hex");
  const c = new Client({ connectionString: url });
  try {
    await c.connect();
    await c.query(
      'create table doctors (id text primary key, name text not null, meta jsonb, created timestamptz, photo bytea);' +
        'create table bookings (id serial primary key, doctor_id text not null references doctors(id), note text);' +
        'create table _prisma_migrations (id text primary key)',
    );
    const backup = {
      format: "doctoresrd-json-v1",
      at: new Date().toISOString(),
      tables: {
        bookings: [{ id: 7, doctor_id: "d1", note: "ñ" }, { id: 9, doctor_id: "d2", note: null }],
        doctors: [
          { id: "d1", name: "Ana", meta: { a: [1, 2] }, created: "2026-12-01T10:00:00+00:00", photo: "\\x01ff" },
          { id: "d2", name: "Luis", meta: null, created: null, photo: null },
        ],
        _prisma_migrations: [{ id: "x" }],
      },
    };
    const file = path.join(mkdtempSync(path.join(tmpdir(), "drd-restore-db-")), "b.json.gz.enc");
    writeFileSync(file, encryptBackup(gzipSync(Buffer.from(JSON.stringify(backup))), key));
    const env = { RESTORE_DATABASE_URL: url, DATABASE_URL: withDb(ADMIN!, "some_other_prod_db") };
    const lines: string[] = [];
    assert.equal(await main([file], env, { log: (m) => lines.push(m) }), 0);
    assert.match(lines.join("\n"), /restore ok/);
    assert.equal((await c.query("select count(*)::int n from doctors")).rows[0].n, 2);
    assert.equal((await c.query("select count(*)::int n from _prisma_migrations")).rows[0].n, 0, "migration history is not restored");
    const d1 = (await c.query("select meta, photo, created from doctors where id = 'd1'")).rows[0];
    assert.deepEqual(d1.meta, { a: [1, 2] });
    assert.equal(Buffer.from(d1.photo).toString("hex"), "01ff");
    assert.equal(new Date(d1.created).toISOString(), "2026-12-01T10:00:00.000Z");
    assert.equal((await c.query("insert into bookings (doctor_id) values ('d1') returning id")).rows[0].id, 10, "serial continues after the restored max id");
    // a second run is refused (target has data) unless forced, and a failed restore leaves nothing half-loaded
    await assert.rejects(main([file], env, { log: () => undefined }), /already has rows in/);
    await c.query("delete from bookings; delete from doctors");
    const broken = { ...backup, tables: { ...backup.tables, bookings: [], doctors: [{ id: "ok", name: "Ok" }, { id: "bad", name: null }] } };
    const bad = path.join(path.dirname(file), "bad.json.gz.enc");
    writeFileSync(bad, encryptBackup(gzipSync(Buffer.from(JSON.stringify(broken))), key));
    await assert.rejects(main([bad], env, { log: () => undefined }));
    assert.equal((await c.query("select count(*)::int n from doctors")).rows[0].n, 0, "rolled back");
  } finally {
    await c.end().catch(() => undefined);
    if (saved === undefined) delete process.env.BACKUP_ENCRYPTION_KEY; else process.env.BACKUP_ENCRYPTION_KEY = saved;
    await admin.query('drop database if exists "' + name + '" with (force)');
    await admin.end();
  }
});
