import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { createDependent, createUnclaimedPatient, getPatient, isPatientClaimed, registerPatient, resetAccountsForTests, setRecoveryCode, type PatientRecord } from "../data/accountStore";
import { CLAIM_RESERVATION_MS, ClaimReservationError, completePatientClaim, releasePatientClaim, reservePatientClaim, setPatientClaimDbForTests, startDependentHandoff } from "../services/patientClaim";

beforeEach(() => { resetAccountsForTests(); setPatientClaimDbForTests(null); });
afterEach(() => setPatientClaimDbForTests(undefined));
function patient() {
  const p = createUnclaimedPatient({ cedula: "40299999999", name: "Prueba", birthDate: "1990-01-01", phone: null, doctorId: "doc-1" });
  const state = setRecoveryCode(p, "hashed-code", "doc-1");
  return { p, state };
}
const codeIs = (code: string) => (e: ClaimReservationError) => e.code === code;
it("claimedAt is the authority, including self-registration and profiles with an email but no completed claim", async () => {
  const { p } = patient();
  p.email = "contact@example.com"; p.passwordHash = "not-a-completed-claim";
  assert.equal(isPatientClaimed(p), false);
  const signup = await registerPatient({ email: "self@example.com", cedula: "00199999999", password: "Clave-larga-2026", name: "Persona", phone: null, birthDate: null });
  assert.ok(signup.claimedAt); assert.equal(isPatientClaimed(signup), true);
});
it("expired reservations can be replaced, and an old proof cannot consume or release the new one", async () => {
  const { p, state } = patient(), now = new Date();
  const first = await reservePatientClaim(p, state, undefined, now);
  await assert.rejects(reservePatientClaim(p, state), codeIs("CLAIM_RESERVED"));
  const next = await reservePatientClaim(p, state, undefined, new Date(+now + CLAIM_RESERVATION_MS + 1));
  await releasePatientClaim(p.id, first.token);
  await assert.rejects(completePatientClaim(p, state, first.token, "old@example.com", "hash"), codeIs("INVALID_CLAIM_CODE"));
  assert.equal((await completePatientClaim(p, state, next.token, "new@example.com", "hash")).purpose, "claim");
});
it("replacing a recovery code invalidates an outstanding reservation without stranding the new code", async () => {
  const { p, state } = patient(), first = await reservePatientClaim(p, state);
  const replacement = setRecoveryCode(p, "different-code-hash", "doc-1");
  const next = await reservePatientClaim(p, replacement);
  await assert.rejects(completePatientClaim(p, state, first.token, "old@example.com", "hash"), codeIs("INVALID_CLAIM_CODE"));
  await completePatientClaim(p, replacement, next.token, "new@example.com", "hash");
});
it("a birthday alone does not remove guardian access, and an expired handoff never does either", async () => {
  const p = createDependent({ name: "Adulto", birthDate: "2000-01-01", cedula: null, guardianPatientId: "pat-1", guardianDoctorId: "doc-1" });
  assert.equal(p.isDependent, true); assert.equal(p.guardianPatientId, "pat-1");
  const ordinary = setRecoveryCode(p, "ordinary", "doc-1");
  await assert.rejects(reservePatientClaim(p, ordinary), codeIs("INVALID_CLAIM_CODE"));
  const state = await startDependentHandoff(p, "40299999999", "adult@example.com", "adult-code", "pat-1");
  const reservation = await reservePatientClaim(p, state);
  await assert.rejects(completePatientClaim(p, state, reservation.token, "adult@example.com", "hash", new Date(Date.parse(state.expiresAt) + 1)), codeIs("INVALID_CLAIM_CODE"));
  assert.equal(p.isDependent, true); assert.equal(p.guardianPatientId, "pat-1");
});

function dbFixture(p: PatientRecord) {
  let row: any = { ...p, claimedAt: p.claimedAt ? new Date(p.claimedAt) : null, birthDate: p.birthDate ? new Date(p.birthDate) : null,
    dependentHandoffAt: p.dependentHandoffAt ? new Date(p.dependentHandoffAt) : null, isDependent: !!p.isDependent, sessionVersion: p.sessionVersion ?? 0,
    recoveryCodeHash: p.recoveryCode?.hash, recoveryCodeExpiresAt: new Date(p.recoveryCode!.expiresAt), claimReservationHash: null, claimReservationCodeHash: null, claimReservationUntil: null };
  let chain = Promise.resolve(), locked = false, fail = false, resetsDeleted = false;
  const clone = (v: any) => structuredClone(v);
  const match = (w: any): boolean => Object.entries(w).every(([k, v]: [string, any]) => {
    if (k === "OR") return v.some(match);
    if (v && typeof v === "object" && !(v instanceof Date)) return Object.entries(v).every(([op, arg]: [string, any]) => op === "not" ? row[k] !== arg : op === "gt" ? row[k] > arg : op === "lte" ? row[k] <= arg : false);
    return v instanceof Date ? +row[k] === +v : (row[k] ?? null) === v;
  });
  const db: any = {
    patient: {
      updateMany: async ({ where, data }: any) => { if (!match(where)) return { count: 0 }; Object.assign(row, clone(data)); return { count: 1 }; },
      findUnique: async () => { assert.ok(locked); return clone(row); },
      update: async ({ data }: any) => { assert.ok(locked); const sv = row.sessionVersion; Object.assign(row, clone(data)); row.sessionVersion = sv + 1; return clone(row); },
    },
    passwordResetToken: { deleteMany: async () => { resetsDeleted = true; if (fail) throw new Error("crash committing claim"); return { count: 1 }; } },
    $queryRaw: async (sql: TemplateStringsArray) => { assert.match(sql.join("?"), /patients.*FOR UPDATE/); locked = true; return []; },
    $transaction: (fn: (tx: any) => Promise<any>) => {
      const result = chain.then(async () => { const before = clone(row), wasDeleted = resetsDeleted; try { return await fn(db); } catch (e) { row = before; resetsDeleted = wasDeleted; throw e; } finally { locked = false; } });
      chain = result.catch(() => undefined); return result;
    },
  };
  return { db, row: () => clone(row), failCommit: () => { fail = true; }, resetsDeleted: () => resetsDeleted };
}
it("two replicas cannot reserve or consume the same code twice (write-through transaction contract)", async () => {
  const { p, state } = patient(), f = dbFixture(p);
  setPatientClaimDbForTests(f.db);
  const reservation = await reservePatientClaim(p, state);
  await assert.rejects(reservePatientClaim(structuredClone(p), state), codeIs("CLAIM_RESERVED"));
  const results = await Promise.allSettled([completePatientClaim(p, state, reservation.token, "one@example.com", "hash"), completePatientClaim(structuredClone(p), state, reservation.token, "two@example.com", "hash")]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(f.row().sessionVersion, 1); assert.equal(f.row().recoveryCodeHash, null); assert.equal(f.row().claimReservationHash, null);
  assert.ok(f.row().claimedAt); assert.equal(getPatient(p.id)!.email, f.row().email); assert.equal(f.resetsDeleted(), true);
});
it("a failed database commit keeps code, reservation and guardian together; cache is not claimed", async () => {
  const p = createDependent({ name: "Adulto", birthDate: "2000-01-01", cedula: "40299999999", guardianPatientId: "pat-1", guardianDoctorId: "doc-1" });
  p.dependentHandoffAt = new Date().toISOString();
  const state = setRecoveryCode(p, "adult-code", "pat-1"), f = dbFixture(p);
  setPatientClaimDbForTests(f.db);
  const reservation = await reservePatientClaim(p, state); f.failCommit();
  await assert.rejects(completePatientClaim(p, state, reservation.token, "adult@example.com", "hash"), /crash committing claim/);
  assert.equal(p.claimedAt, null); assert.equal(p.isDependent, true); assert.equal(p.guardianPatientId, "pat-1");
  assert.equal(f.row().isDependent, true); assert.equal(f.row().guardianPatientId, "pat-1"); assert.ok(f.row().claimReservationHash); assert.equal(f.row().recoveryCodeHash, "adult-code");
});
