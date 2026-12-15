import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "crypto";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { gzipSync } from "zlib";
import { encryptBackup } from "../services/backup";
import { dbIdentity, insertSql, main, orderTables, parseLogicalBackup, plannedTables, protectedReason } from "../scripts/restoreLogicalBackup";

const key = randomBytes(32);
const sample = {
  format: "doctoresrd-json-v1",
  at: "2026-12-14T07:00:00.000Z",
  tables: { doctors: [{ id: "d1", name: "Ana" }, { id: "d2", name: "Luis" }], bookings: [{ id: "b1", doctor_id: "d1" }], empty: [], _prisma_migrations: [{ id: "m" }] },
};
const make = (obj: unknown = sample, k = key) => encryptBackup(gzipSync(Buffer.from(JSON.stringify(obj))), k);

test("parseLogicalBackup decrypts what the backup code encrypts and validates the format", () => {
  const b = parseLogicalBackup(make(), key);
  assert.equal(b.tables.doctors!.length, 2);
  assert.deepEqual(plannedTables(b), [{ table: "bookings", rows: 1 }, { table: "doctors", rows: 2 }, { table: "empty", rows: 0 }]);
  assert.throws(() => parseLogicalBackup(make(sample, randomBytes(32)), key));
  assert.throws(() => parseLogicalBackup(make({ ...sample, format: "other" }), key), /unsupported backup format/);
  assert.throws(() => parseLogicalBackup(make({ ...sample, tables: { "bad name;": [] } }), key), /invalid table name/);
  assert.throws(() => parseLogicalBackup(encryptBackup(Buffer.from("PGDMP-not-gzip"), key), key), /not a logical backup/);
});

test("production protection: same database, listed hosts, unparsable URL", () => {
  const env = { DATABASE_URL: "postgresql://u:p@ep-1.neon.tech/prod?sslmode=require", RESTORE_PROTECTED_HOSTS: "live.example" };
  assert.match(protectedReason("postgresql://x:y@ep-1.neon.tech:5432/prod", env) ?? "", /DATABASE_URL/);
  assert.match(protectedReason("postgresql://x:y@live.example/other", env) ?? "", /RESTORE_PROTECTED_HOSTS/);
  assert.equal(protectedReason("postgresql://x:y@localhost/scratch", env), null);
  assert.ok(protectedReason("not a url", env));
  assert.equal(dbIdentity("postgresql://u:secret@Host:6543/Db"), "host:6543/db");
});

test("orderTables puts parents first and keeps cycles last", () => {
  assert.deepEqual(orderTables(["bookings", "doctors", "z"], [{ child: "bookings", parent: "doctors" }]), ["doctors", "z", "bookings"]);
  assert.deepEqual(orderTables(["a", "b"], [{ child: "a", parent: "b" }, { child: "b", parent: "a" }]), ["a", "b"]);
  assert.match(insertSql("doctors"), /json_populate_recordset\(null::"doctors", \$1::json\)/);
  assert.throws(() => insertSql('x"; drop table y; --'));
});

test("CLI: dry run prints the plan without a database or secrets; real runs refuse production without --force", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "drd-restore-"));
  const file = path.join(dir, "doctoresrd-2026-12-14T070000Z.json.gz.enc");
  writeFileSync(file, make());
  const env = { BACKUP_ENCRYPTION_KEY: key.toString("hex"), RESTORE_DATABASE_URL: "postgresql://u:topsecret@ep-1.neon.tech/prod", DATABASE_URL: "postgresql://u:other@ep-1.neon.tech/prod" };
  const saved = process.env.BACKUP_ENCRYPTION_KEY;
  process.env.BACKUP_ENCRYPTION_KEY = env.BACKUP_ENCRYPTION_KEY;
  try {
    const lines: string[] = [];
    assert.equal(await main([file, "--dry-run"], env, { log: (m) => lines.push(m) }), 0);
    const out = lines.join("\n");
    assert.match(out, /2 tables|3 tables/);
    assert.match(out, /doctors: 2/);
    assert.match(out, /REFUSED without --force/);
    assert.match(out, /nothing was written/);
    assert.ok(!out.includes("topsecret") && !out.includes(env.BACKUP_ENCRYPTION_KEY));
    await assert.rejects(main([file], env, { log: () => undefined }), (e: Error) => /refusing to restore: the target is the same database as DATABASE_URL/.test(e.message) && !e.message.includes("topsecret"));
    await assert.rejects(main([file], { BACKUP_ENCRYPTION_KEY: env.BACKUP_ENCRYPTION_KEY }, { log: () => undefined }), /RESTORE_DATABASE_URL is required/);
  } finally {
    if (saved === undefined) delete process.env.BACKUP_ENCRYPTION_KEY; else process.env.BACKUP_ENCRYPTION_KEY = saved;
  }
});
