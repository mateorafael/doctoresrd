import assert from "node:assert/strict";
import { it } from "node:test";
import { PrismaSigningRepository } from "../auxiliares/signing/store";
import { getRecordStore } from "../data/recordStore";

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
