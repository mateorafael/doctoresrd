import assert from "node:assert/strict";
import { it } from "node:test";
import { PrismaSigningRepository } from "../auxiliares/signing/store";
import { getRecordStore, MemoryRecordRepository } from "../data/recordStore";

it("Prisma signing locks the document and clinical handlers reuse its transaction", async () => {
  let transactions = 0, committed = 0, rolledBack = 0, inTx = false;
  const rows: string[] = [];
  const delegate = { create: async () => { assert.ok(inTx); rows.push("signature"); } };
  const tx = {
    facilitySigner: {}, signableDocument: {}, documentSignature: delegate,
    $queryRawUnsafe: async (sql: string, id: string) => { assert.match(sql, /FOR UPDATE$/); assert.equal(id, "sd-test"); },
    accessLog: { create: async () => { assert.ok(inTx); rows.push("audit"); } },
    medicalRecordEntry: { create: async ({ data }: any) => { assert.ok(inTx); rows.push("entry"); return { ...data, attachments: [], createdAt: new Date() }; } },
  };
  const root = { ...tx, $transaction: async (fn: (tx: unknown) => unknown) => {
    transactions++; inTx = true;
    try { const value = await fn(tx); committed++; return value; }
    catch (e) { rows.length = 0; rolledBack++; throw e; }
    finally { inTx = false; }
  } };
  const repo = new PrismaSigningRepository(root as never);
  const unscoped = getRecordStore();
  await assert.rejects(repo.withDocumentTransaction("sd-test", async (signing) => {
    assert.equal(getRecordStore().storage, "database");
    await getRecordStore().create({ id: "e1", patientId: "p1", type: "prescription", title: "Receta", body: "", occurredAt: new Date().toISOString(), authorType: "doctor", authorId: "d1", signedByName: "Médico", signedByCredential: null, institution: null, data: { kind: "basic" }, amendsEntryId: null } as never, [], { actorType: "doctor", actorId: "d1", action: "record.add", patientId: "p1" } as never);
    await signing.createSignature({ id: "sg1" } as never);
    assert.deepEqual(rows, ["audit", "entry", "signature"]);
    throw new Error("crash before final status");
  }), /crash/);
  assert.equal(transactions, 1);
  assert.equal(committed, 0);
  assert.equal(rolledBack, 1);
  assert.deepEqual(rows, []);
  assert.equal(getRecordStore(), unscoped);
});

import { afterRecordCommit, withRecordCommitEffects } from "../data/recordCommitEffects";
it("clinical notifications are discarded on rollback and run only after commit", async () => {
  let committed = false, notified = 0;
  await assert.rejects(withRecordCommitEffects(async () => {
    afterRecordCommit(() => { notified++; });
    assert.equal(notified, 0);
    throw new Error("rollback");
  }));
  assert.equal(notified, 0);
  await withRecordCommitEffects(async () => {
    afterRecordCommit(() => { assert.ok(committed); notified++; });
    assert.equal(notified, 0);
    committed = true;
  });
  assert.equal(notified, 1);
});

it("fake signing rollback preserves an unrelated concurrent clinical entry", async () => {
  const records = new MemoryRecordRepository();
  const entry = { patientId: "p1", type: "prescription", title: "Receta", body: "", occurredAt: new Date().toISOString(), authorType: "doctor", authorId: "d1", signedByName: "Médico", signedByCredential: null, institution: null, data: { kind: "basic" }, amendsEntryId: null };
  const audit = { actorType: "doctor", actorId: "d1", action: "record.add", patientId: "p1" };
  await assert.rejects(records.atomic(async () => {
    await getRecordStore().create({ ...entry, id: "rolled-back" } as never, [], audit as never);
    await records.create({ ...entry, id: "unrelated" } as never, [], audit as never);
    throw new Error("signature failed");
  }));
  assert.equal(await records.get("rolled-back"), null);
  assert.ok(await records.get("unrelated"));
});
