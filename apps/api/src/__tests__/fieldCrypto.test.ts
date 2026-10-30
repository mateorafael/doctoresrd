import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "crypto";
import { decryptAny, encryptArgs, encryptData, isEncrypted } from "../db/fieldCrypto";

test("field crypto: text/json/list/bytes roundtrip, legacy plaintext passes, nested attachments", () => {
  const key = randomBytes(32);
  const row = { id: "e1", body: "Dx: diabetes", data: { rx: [1] }, title: "t", attachments: { create: [{ id: "a", data: Buffer.from("%PDF") }] } };
  const enc = encryptData("MedicalRecordEntry", row, key) as typeof row;
  assert.ok(isEncrypted(enc.body) && isEncrypted(enc.data) && isEncrypted(enc.attachments.create[0].data));
  assert.equal(enc.title, "t");
  const back = decryptAny({ ...enc, attachments: enc.attachments.create }, key) as Record<string, unknown>;
  assert.equal(back.body, "Dx: diabetes");
  assert.deepEqual(back.data, { rx: [1] });
  assert.equal(Buffer.from((back.attachments as { data: Buffer }[])[0].data).toString(), "%PDF");
  const p = encryptData("Patient", { cedula: "00112345678", allergies: { set: ["Penicilina"] } }, key) as { cedula: string; allergies: { set: string[] } };
  assert.equal(p.cedula, "00112345678");
  assert.deepEqual((decryptAny(p, key) as typeof p).allergies.set, ["Penicilina"]);
  assert.equal(decryptAny("legacy plaintext", key), "legacy plaintext");
  assert.throws(() => decryptAny(enc.body, randomBytes(32)));
});
test("field crypto: no key = pass-through", () => {
  delete process.env.FIELD_ENCRYPTION_KEY;
  assert.deepEqual(encryptArgs("Referral", "create", { data: { note: "x" } }), { data: { note: "x" } });
});
