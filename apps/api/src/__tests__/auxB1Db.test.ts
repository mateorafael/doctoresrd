/**
 * Auxiliares B1 against real Postgres. Runs only with TEST_DATABASE_URL (app role drd_app,
 * migrated). TEST_ADMIN_DATABASE_URL (owner/superuser) enables the tamper test.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { after, describe, it } from "node:test";
import { PrismaClient } from "@prisma/client";
import { audit, buildActorSnapshot, PrismaAuditRepository, setAuditRepositoryForTests, verifyAudit } from "../auxiliares/audit";
import { notify, PrismaNotificationRepository, setNotificationRepositoryForTests } from "../auxiliares/notifications";

const DB_URL = process.env.TEST_DATABASE_URL;
const ADMIN_URL = process.env.TEST_ADMIN_DATABASE_URL;

describe("B1 Postgres", { skip: !DB_URL && "TEST_DATABASE_URL not set" }, () => {
  const db = new PrismaClient({ datasources: { db: { url: DB_URL } } });
  const key = `doctor:dbtest-${Date.now()}`;
  const actor = buildActorSnapshot({ role: "doctor", name: "Dr. Prueba" });
  after(() => db.$disconnect());

  it("appends a verifiable chain, also under concurrency", async () => {
    setAuditRepositoryForTests(new PrismaAuditRepository(db as never));
    await Promise.all(Array.from({ length: 10 }, (_, i) => audit.log({ chainKey: key, actor, action: "db.test", after: { i } })));
    const [r] = await verifyAudit(key);
    assert.equal(r.events, 10);
    assert.ok(r.ok, JSON.stringify(r.problems));
  });

  it("(a) UPDATE / DELETE / TRUNCATE on audit_events fail for the app role", async () => {
    await assert.rejects(db.$executeRawUnsafe(`UPDATE audit_events SET action='x' WHERE "chainKey"=$1`, key));
    await assert.rejects(db.$executeRawUnsafe(`DELETE FROM audit_events WHERE "chainKey"=$1`, key));
    await assert.rejects(db.$executeRawUnsafe(`TRUNCATE audit_events`));
  });

  it("(a) even the owner is blocked by the trigger", { skip: !ADMIN_URL && "TEST_ADMIN_DATABASE_URL not set" }, async () => {
    const admin = new PrismaClient({ datasources: { db: { url: ADMIN_URL } } });
    try {
      await assert.rejects(admin.$executeRawUnsafe(`UPDATE audit_events SET action='x' WHERE "chainKey"=$1`, key), /append-only/);
      await assert.rejects(admin.$executeRawUnsafe(`DELETE FROM audit_events WHERE "chainKey"=$1`, key), /append-only/);
    } finally {
      await admin.$disconnect();
    }
  });

  it("(b) npm run audit:verify exits 1 after a row is tampered", { skip: !ADMIN_URL && "TEST_ADMIN_DATABASE_URL not set" }, async () => {
    const run = () => {
      try {
        execFileSync("npx", ["tsx", "src/scripts/auditVerify.ts", key], { env: { ...process.env, DATABASE_URL: DB_URL, USE_FAKE_DATA: "false" }, stdio: "pipe" });
        return 0;
      } catch (e) {
        return (e as { status: number }).status;
      }
    };
    assert.equal(run(), 0);
    const admin = new PrismaClient({ datasources: { db: { url: ADMIN_URL } } });
    try {
      await admin.$transaction([
        admin.$executeRawUnsafe(`ALTER TABLE audit_events DISABLE TRIGGER audit_events_no_update_delete`),
        admin.$executeRawUnsafe(`UPDATE audit_events SET "actorDisplay"='Otro' WHERE "chainKey"=$1 AND seq=3`, key),
        admin.$executeRawUnsafe(`ALTER TABLE audit_events ENABLE TRIGGER audit_events_no_update_delete`),
      ]);
    } finally {
      await admin.$disconnect();
    }
    assert.equal(run(), 1);
  });

  it("notifications persist; the app role cannot delete them", async () => {
    setNotificationRepositoryForTests(new PrismaNotificationRepository(db.notification as never));
    const n = await notify({ recipientType: "doctor", recipientId: "dbtest", type: "system.test" });
    assert.ok(await db.notification.findUnique({ where: { id: n.id } }));
    await assert.rejects(db.notification.delete({ where: { id: n.id } }));
  });
});
