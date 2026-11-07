/**
 * Doctor-created "no reclamado" patient profiles + claim / recovery codes:
 *  - a verified, paying doctor creates a profile (valid check digit, name, DOB,
 *    confirmation) when the cédula isn't found; logged fail-closed; unique cédula;
 *    no email / password → can't log in;
 *  - the doctor generates a single-use code (hashed, 30 days, a new one replaces
 *    the old), logged fail-closed;
 *  - sign-up with an existing cédula only says "Esta cédula ya tiene un perfil";
 *    code + email + password claims the profile (records kept);
 *  - the same code recovers a claimed account (new email/password, old sessions revoked);
 *  - code attempts are locked out per cédula and per IP.
 */
import { LEGAL_VERSION } from "@doctoresrd/shared";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import {
  RECOVERY_CODE_ALPHABET,
  cedulaCheckDigitOk,
  formatRecoveryCode,
  normalizeRecoveryCode,
  type AccessLogEntry,
} from "@doctoresrd/shared";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import {
  DEMO_PATIENT_CEDULA,
  generateRecoveryCode,
  getPatient,
  resetAccountsForTests,
} from "../data/accountStore";
import { MemoryAccessLogRepository, resetAccessLogForTests, type AccessLogInput } from "../data/accessLog";
import { resetRecordStoreForTests } from "../data/recordStore";
import { resetPatientTagHistoryForTests } from "../data/patientTagHistory";
import { getDoctor } from "../data/fake";
import { resetAllRateLimitsForTests } from "../services/rateLimit";
import { setMediaStore, type MediaStore } from "../services/media";
import { resetLoginFailEventsForTests } from "../routes/auth";
import { CLAIM_FAILS_PER_CEDULA } from "../routes/accounts";

type Res = { status: number; body: any };

class FlakyAccessLog extends MemoryAccessLogRepository {
  failActions = new Set<string>();
  override async append(input: AccessLogInput): Promise<AccessLogEntry> {
    if (this.failActions.has(input.action)) throw new Error("db down");
    return super.append(input);
  }
}

/** In-memory media store so photo uploads don't touch the disk. */
const savedMedia: Array<{ ownerType?: string; doctorId: string; kind: string; mimeType: string; bytes: number }> = [];
const memoryMedia = {
  storage: "database",
  async save(input: { ownerType?: string; doctorId: string; kind: string; mimeType: string; data: Buffer; baseUrl: string }) {
    savedMedia.push({ ownerType: input.ownerType, doctorId: input.doctorId, kind: input.kind, mimeType: input.mimeType, bytes: input.data.length });
    return { id: `img-${savedMedia.length}`, url: `${input.baseUrl}/media/img-${savedMedia.length}` };
  },
  async get() {
    return null;
  },
} as unknown as MediaStore;
/** 1×1 PNG. */
const PNG_1PX = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

let server: Server;
let base = "";
let accessLog: FlakyAccessLog;

async function call(path: string, init: { method?: string; token?: string; json?: unknown; ip?: string } = {}): Promise<Res> {
  const res = await fetch(`${base}${path}`, {
    method: init.method ?? (init.json !== undefined ? "POST" : "GET"),
    headers: {
      ...(init.json !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
      ...(init.ip ? { "X-Forwarded-For": init.ip } : {}),
    },
    body: init.json !== undefined ? JSON.stringify(init.json) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const doctorToken = (id = "doc-1") => signToken({ sub: id, role: "doctor", email: `${id}@example.com` });

/** 10 digits + the JCE check digit. */
function validCedula(first10: string): string {
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    let n = Number(first10[i]) * (i % 2 === 0 ? 1 : 2);
    if (n > 9) n -= 9;
    sum += n;
  }
  return `${first10}${(10 - (sum % 10)) % 10}`;
}
const CED = validCedula("4021111111");
const CED_FMT = `${CED.slice(0, 3)}-${CED.slice(3, 10)}-${CED.slice(10)}`;
const badCheck = `${CED.slice(0, 10)}${(Number(CED[10]) + 1) % 10}`;

async function createProfile(token = doctorToken(), extra: Record<string, unknown> = {}): Promise<Res> {
  return call("/patients/unclaimed", {
    token,
    json: { cedula: CED_FMT, name: "  María   Rodríguez ", birthDate: "1985-03-02", phone: "809-555-0199", confirmed: true, ...extra },
  });
}

async function newCode(patientId: string, token = doctorToken()): Promise<string> {
  const r = await call(`/patients/${patientId}/recovery-code`, { token, json: {} });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.code;
}

const PW = "Clave-segura-2026";

before(async () => {
  setMediaStore(memoryMedia);
  const app = createApp();
  server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no address");
  base = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  setMediaStore(null);
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  resetAllRateLimitsForTests();
  resetLoginFailEventsForTests();
  resetAccountsForTests();
  accessLog = resetAccessLogForTests(new FlakyAccessLog()) as FlakyAccessLog;
  resetRecordStoreForTests();
  resetPatientTagHistoryForTests();
  savedMedia.length = 0;
});

describe("codes", () => {
  it("are 10 chars from the human-friendly alphabet and normalize from user input", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const c = generateRecoveryCode();
      assert.equal(c.length, 10);
      for (const ch of c) assert.ok(RECOVERY_CODE_ALPHABET.includes(ch), ch);
      seen.add(c);
    }
    assert.equal(seen.size, 200);
    assert.equal(formatRecoveryCode("ABCDE23456"), "ABCDE-23456");
    assert.equal(normalizeRecoveryCode(" abcde-23456 "), "ABCDE23456");
    assert.equal(normalizeRecoveryCode("ABCDE 23456"), "ABCDE23456");
    assert.equal(normalizeRecoveryCode("ABCDE-2345O"), null, "O is not in the alphabet");
    assert.equal(normalizeRecoveryCode("ABC"), null);
    assert.ok(cedulaCheckDigitOk(CED));
    assert.ok(!cedulaCheckDigitOk(badCheck));
  });
});

describe("doctor creates a 'no reclamado' profile", () => {
  it("creates it (logged create + lookup), opens its record, can't log in, cédula unique", async () => {
    const doc = doctorToken();
    const r = await createProfile(doc);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.name, "María Rodríguez");
    assert.equal(r.body.birthDate, "1985-03-02");
    assert.equal(r.body.claimed, false);
    const p = getPatient(r.body.id)!;
    assert.equal(p.email, null);
    assert.equal(p.passwordHash, null);
    assert.equal(p.createdByDoctorId, "doc-1");
    const rows = accessLog.all().filter((x) => x.patientId === p.id);
    assert.deepEqual(rows.map((x) => `${x.actorType}:${x.actorId}:${x.action}`), ["doctor:doc-1:patient.create", "doctor:doc-1:patient.lookup"]);

    const rec = await call(`/patients/${p.id}/record`, { token: doc });
    assert.equal(rec.status, 200, JSON.stringify(rec.body));
    assert.equal(rec.body.patient.claimed, false);

    const dup = await createProfile(doc);
    assert.equal(dup.status, 409);
    assert.equal(dup.body.code, "CEDULA_TAKEN");
    const demo = await call("/patients/unclaimed", {
      token: doc,
      json: { cedula: DEMO_PATIENT_CEDULA, name: "X Y Z", birthDate: "1990-01-01", confirmed: true },
    });
    assert.ok([400, 409].includes(demo.status), "existing patient (or invalid check digit) is never overwritten");

    // No email / password: nothing can log in to it.
    const login = await call("/auth/patient/login", { json: { email: "", password: "x" } });
    assert.equal(login.status, 400);
  });

  it("validates check digit, name, DOB, phone and requires the confirmation", async () => {
    const doc = doctorToken();
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ cedula: badCheck }, "INVALID_CEDULA_CHECK_DIGIT"],
      [{ cedula: "123" }, "INVALID_CEDULA"],
      [{ name: "A" }, "INVALID_NAME"],
      [{ birthDate: "" }, "INVALID_BIRTH_DATE"],
      [{ birthDate: "2999-01-01" }, "INVALID_BIRTH_DATE"],
      [{ phone: "abc" }, "INVALID_PHONE"],
      [{ phone: "" }, "PHONE_REQUIRED"],
      [{ phone: "   " }, "PHONE_REQUIRED"],
      [{ phone: undefined }, "PHONE_REQUIRED"],
      [{ confirmed: false }, "CONFIRMATION_REQUIRED"],
      [{ confirmed: "true" }, "CONFIRMATION_REQUIRED"],
    ];
    for (const [extra, code] of cases) {
      const r = await createProfile(doc, extra);
      assert.equal(r.status, 400, `${JSON.stringify(extra)} → ${JSON.stringify(r.body)}`);
      assert.equal(r.body.code, code);
    }
    assert.equal(accessLog.all().length, 0, "nothing logged for a rejected create");
    const ok = await createProfile(doc);
    assert.equal(ok.status, 201);
    assert.equal(getPatient(ok.body.id)!.phone, "809-555-0199");
    assert.equal(getPatient(ok.body.id)!.photoUrl, null, "photo is optional");
    assert.equal(savedMedia.length, 0);
  });

  it("optional photo: stored as the patient's photo; type checked by magic bytes, ≤ 5 MB", async () => {
    const doc = doctorToken();
    // Bad photos are refused before anything is logged or created.
    const html = Buffer.from("<html><script>alert(1)</script></html>").toString("base64");
    const bad = await createProfile(doc, { photoBase64: html });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.code, "UNSUPPORTED_IMAGE_TYPE");
    const disguised = await createProfile(doc, { photoBase64: `data:image/png;base64,${html}` });
    assert.equal(disguised.body.code, "UNSUPPORTED_IMAGE_TYPE", "the declared type is ignored");
    const huge = await createProfile(doc, { photoBase64: Buffer.alloc(5 * 1024 * 1024 + 1, 0xff).toString("base64") });
    assert.equal(huge.status, 400);
    assert.equal(huge.body.code, "PHOTO_TOO_LARGE");
    assert.equal(accessLog.all().length, 0);
    assert.equal(savedMedia.length, 0);

    const ok = await createProfile(doc, { photoBase64: PNG_1PX });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    const p = getPatient(ok.body.id)!;
    assert.match(p.photoUrl ?? "", /\/media\/img-1$/);
    // Stored unsigned; handed out as a short-lived signed URL (patient photos are private).
    assert.match(ok.body.photoUrl, new RegExp(`^${p.photoUrl!.replace(/[.?]/g, "\\$&")}\\?exp=\\d+&sig=`));
    assert.deepEqual(savedMedia, [{ ownerType: "patient", doctorId: p.id, kind: "photo", mimeType: "image/png", bytes: Buffer.from(PNG_1PX, "base64").length }]);
  });

  it("only verified + paying doctors; never pharmacies, labs or patients", async () => {
    const d = getDoctor("doc-1")!;
    const prev = d.verificationStatus;
    d.verificationStatus = "pending";
    try {
      const r = await createProfile();
      assert.equal(r.status, 403);
      assert.equal(r.body.code, "VERIFICATION_REQUIRED");
    } finally {
      d.verificationStatus = prev;
    }
    for (const role of ["pharmacy", "laboratory", "patient"] as const) {
      const r = await createProfile(signToken({ sub: "x", role, email: "x@example.com" }));
      assert.equal(r.status, 403, role);
      const withPhoto = await createProfile(signToken({ sub: "x", role, email: "x@example.com" }), { photoBase64: PNG_1PX });
      assert.equal(withPhoto.status, 403, `${role} (with photo)`);
    }
    assert.equal(savedMedia.length, 0);
    assert.equal((await call("/patients/unclaimed", { json: {} })).status, 401);
    assert.equal(accessLog.all().filter((x) => x.action === "patient.create").length, 0);
  });

  it("fail closed: no audit row → 503 and no profile", async () => {
    accessLog.failActions.add("patient.create");
    const r = await createProfile();
    assert.equal(r.status, 503);
    assert.equal(r.body.code, "ACCESS_LOG_FAILED");
    accessLog.failActions.clear();
    const again = await createProfile();
    assert.equal(again.status, 201, "nothing was created the first time");
  });
});

describe("recovery code (doctor)", () => {
  it("shown once, stored hashed, 30 days, a new one replaces the old; logged fail-closed", async () => {
    const doc = doctorToken();
    const id = (await createProfile(doc)).body.id;
    const r = await call(`/patients/${id}/recovery-code`, { token: doc, json: {} });
    assert.equal(r.status, 201);
    assert.match(r.body.code, /^[2-9A-Z]{5}-[2-9A-Z]{5}$/);
    assert.equal(r.body.purpose, "claim");
    assert.equal(r.body.cedula, CED_FMT);
    assert.equal(r.body.patientName, "María Rodríguez");
    const days = (Date.parse(r.body.expiresAt) - Date.now()) / 86_400_000;
    assert.ok(days > 29.9 && days <= 30, String(days));
    const p = getPatient(id)!;
    assert.ok(p.recoveryCode!.hash.startsWith("$2"), "bcrypt hash");
    assert.ok(!JSON.stringify(p).includes(normalizeRecoveryCode(r.body.code)!), "never stored in clear");
    assert.equal(accessLog.all().filter((x) => x.action === "patient.recovery_code" && x.actorId === "doc-1").length, 1);

    const first = r.body.code;
    const second = await newCode(id, doc);
    assert.notEqual(first, second);
    const old = await call("/auth/patient/claim/verify", { json: { cedula: CED, code: first } });
    assert.equal(old.status, 400, "the old code stopped working");
    const cur = await call("/auth/patient/claim/verify", { json: { cedula: CED, code: second } });
    assert.equal(cur.status, 200);
    assert.equal(cur.body.purpose, "claim");

    accessLog.failActions.add("patient.recovery_code");
    const failed = await call(`/patients/${id}/recovery-code`, { token: doc, json: {} });
    assert.equal(failed.status, 503);
    accessLog.failActions.clear();
    const still = await call("/auth/patient/claim/verify", { json: { cedula: CED, code: second, reservationToken: cur.body.reservationToken } });
    assert.equal(still.status, 200, "a failed (unlogged) generation doesn't replace the code");
  });

  it("needs the doctor's logged lookup (other doctors / roles can't)", async () => {
    const id = (await createProfile()).body.id;
    const other = await call(`/patients/${id}/recovery-code`, { token: doctorToken("doc-2"), json: {} });
    assert.equal(other.status, 403);
    const pharm = await call(`/patients/${id}/recovery-code`, { token: signToken({ sub: "f", role: "pharmacy", email: "f@x.com" }), json: {} });
    assert.equal(pharm.status, 403);
  });
});

describe("patient sign-up with an existing cédula (claim)", () => {
  it("only says 'Esta cédula ya tiene un perfil'; code + email + password claims it (records kept)", async () => {
    const doc = doctorToken();
    const id = (await createProfile(doc)).body.id;
    const note = await call(`/patients/${id}/records`, {
      token: doc,
      json: { type: "note", title: "Consulta inicial", body: "Paciente estable." },
    });
    assert.equal(note.status, 201, JSON.stringify(note.body));

    const signup = await call("/auth/patient/register", {
      json: { acceptTerms: true, email: "maria@example.com", password: PW, name: "Otra Persona", cedula: CED_FMT },
    });
    assert.equal(signup.status, 409);
    const err = signup.body.error;
    assert.equal(err.code, "CEDULA_TAKEN");
    assert.equal(err.message, "Esta cédula ya tiene un perfil.");
    assert.deepEqual(Object.keys(signup.body).sort(), ["code", "error", "requestId"], "no extra fields");
    assert.deepEqual(Object.keys(err).sort(), ["code", "message", "requestId"], "nothing else (claimed? by whom?) is revealed");

    const noCode = await call("/auth/patient/claim", { json: { acceptTerms: true, cedula: CED, code: "", email: "maria@example.com", password: PW } });
    assert.equal(noCode.status, 400);
    assert.equal(noCode.body.code, "INVALID_CLAIM_CODE");

    const code = await newCode(id, doc);
    // The claim creates the login: the terms checkbox is required here (the doctor never accepts for the patient).
    assert.equal(getPatient(id)!.termsVersion ?? null, null, "a doctor-created profile has no acceptance");
    const noTerms = await call("/auth/patient/claim", { json: { cedula: CED_FMT, code: code.toLowerCase(), email: "Maria@Example.com", password: PW } });
    assert.equal(noTerms.status, 400);
    assert.equal(noTerms.body.code, "TERMS_REQUIRED");
    const claim = await call("/auth/patient/claim", { json: { acceptTerms: true, cedula: CED_FMT, code: code.toLowerCase(), email: "Maria@Example.com", password: PW } });
    assert.equal(claim.status, 201, JSON.stringify(claim.body));
    assert.equal(claim.body.purpose, "claim");
    assert.equal(claim.body.patient.id, id);
    assert.equal(claim.body.patient.name, "María Rodríguez", "the doctor-confirmed name stays");
    const p = getPatient(id)!;
    assert.equal(p.email, "maria@example.com");
    assert.ok(p.claimedAt);
    assert.equal(p.recoveryCode, null, "single use");
    assert.equal(p.termsVersion, LEGAL_VERSION);
    assert.ok(p.termsAcceptedAt);
    assert.ok(accessLog.all().some((x) => x.action === "patient.claim" && x.actorType === "patient" && x.actorId === id));

    const mine = await call("/patients/me/record", { token: claim.body.token });
    assert.equal(mine.status, 200, JSON.stringify(mine.body));
    assert.ok(mine.body.entries.some((e: { title: string }) => e.title === "Consulta inicial"), "records kept");

    const login = await call("/auth/patient/login", { json: { email: "maria@example.com", password: PW } });
    assert.equal(login.status, 200);

    const reuse = await call("/auth/patient/claim", { json: { acceptTerms: true, cedula: CED, code, email: "x@example.com", password: PW } });
    assert.equal(reuse.status, 400, "the code can't be used twice");
    const rec = await call(`/patients/${id}/record`, { token: doc });
    assert.equal(rec.body.patient.claimed, true);
  });

  it("verification reserves the code for one form; only its proof can complete or release", async () => {
    const doc = doctorToken(), id = (await createProfile(doc)).body.id, code = await newCode(id, doc);
    const first = await call("/auth/patient/claim/verify", { json: { cedula: CED, code } });
    assert.equal(first.status, 200); assert.match(first.body.reservationToken, /^[a-f0-9]{64}$/);
    assert.ok(Date.parse(first.body.expiresAt) > Date.now());
    assert.equal(getPatient(id)!.claimedAt, null, "verification is a reservation, not a login grant");
    assert.equal((await call("/auth/patient/claim/verify", { json: { cedula: CED, code } })).status, 409);
    assert.equal((await call("/auth/patient/claim", { json: { acceptTerms: true, cedula: CED, code, email: "reserved@example.com", password: PW } })).status, 409);
    await call("/auth/patient/claim/release", { json: { cedula: CED, reservationToken: "f".repeat(64) } });
    assert.equal((await call("/auth/patient/claim/verify", { json: { cedula: CED, code } })).status, 409, "a different proof cannot release it");
    await call("/auth/patient/claim/release", { json: { cedula: CED, reservationToken: first.body.reservationToken } });
    const next = await call("/auth/patient/claim/verify", { json: { cedula: CED, code } });
    assert.equal(next.status, 200);
    const done = await call("/auth/patient/claim", { json: { acceptTerms: true, cedula: CED, code, reservationToken: next.body.reservationToken, email: "reserved@example.com", password: PW } });
    assert.equal(done.status, 201); assert.ok(getPatient(id)!.claimedAt);
  });

  it("an email used by another patient is refused and the code is NOT spent", async () => {
    const doc = doctorToken();
    const id = (await createProfile(doc)).body.id;
    const code = await newCode(id, doc);
    const r = await call("/auth/patient/claim", { json: { acceptTerms: true, cedula: CED, code, email: "paciente@example.com", password: PW } });
    assert.equal(r.status, 409);
    assert.equal(r.body.code, "EMAIL_TAKEN");
    const ok = await call("/auth/patient/claim", { json: { acceptTerms: true, cedula: CED, code, email: "maria2@example.com", password: PW } });
    assert.equal(ok.status, 201);
  });

  it("expired codes don't work", async () => {
    const doc = doctorToken();
    const id = (await createProfile(doc)).body.id;
    const code = await newCode(id, doc);
    getPatient(id)!.recoveryCode!.expiresAt = new Date(Date.now() - 1000).toISOString();
    const r = await call("/auth/patient/claim/verify", { json: { cedula: CED, code } });
    assert.equal(r.status, 400);
  });

  it("fail closed: the claim isn't logged → 503, nothing changes, the code still works", async () => {
    const doc = doctorToken();
    const id = (await createProfile(doc)).body.id;
    const code = await newCode(id, doc);
    accessLog.failActions.add("patient.claim");
    const r = await call("/auth/patient/claim", { json: { acceptTerms: true, cedula: CED, code, email: "maria@example.com", password: PW } });
    assert.equal(r.status, 503);
    assert.equal(getPatient(id)!.email, null);
    accessLog.failActions.clear();
    const ok = await call("/auth/patient/claim", { json: { acceptTerms: true, cedula: CED, code, email: "maria@example.com", password: PW } });
    assert.equal(ok.status, 201);
  });
});

describe("lockout", () => {
  it(`locks a cédula after ${CLAIM_FAILS_PER_CEDULA} wrong codes (even the right code then gets 429), and per IP`, async () => {
    const doc = doctorToken();
    const id = (await createProfile(doc)).body.id;
    const code = await newCode(id, doc);
    for (let i = 0; i < CLAIM_FAILS_PER_CEDULA; i++) {
      const r = await call("/auth/patient/claim/verify", { json: { cedula: CED, code: "ZZZZZ-ZZZZZ" }, ip: `10.0.0.${i + 1}` });
      assert.equal(r.status, 400);
    }
    const locked = await call("/auth/patient/claim/verify", { json: { cedula: CED, code }, ip: "10.0.1.1" });
    assert.equal(locked.status, 429);
    assert.ok(Number(locked.body.retryAfterSeconds ?? 1) > 0);

    // Per IP: many cédulas from one address.
    resetAllRateLimitsForTests();
    let last: Res | null = null;
    for (let i = 0; i < 25; i++) {
      last = await call("/auth/patient/claim/verify", { json: { cedula: validCedula(`40220000${String(i).padStart(2, "0")}`), code: "ZZZZZ-ZZZZZ" }, ip: "10.9.9.9" });
      if (last.status === 429) break;
    }
    assert.equal(last!.status, 429, "the IP gets locked too");
    const fromElsewhere = await call("/auth/patient/claim/verify", { json: { cedula: CED, code }, ip: "10.8.8.8" });
    assert.equal(fromElsewhere.status, 200);
  });
});

describe("recovery of a claimed account", () => {
  it("code + new email/password replaces the login, logs it and revokes old sessions", async () => {
    const doc = doctorToken();
    const id = (await createProfile(doc)).body.id;
    const claim = await call("/auth/patient/claim", { json: { acceptTerms: true, cedula: CED, code: await newCode(id, doc), email: "maria@example.com", password: PW } });
    const oldToken = claim.body.token;
    assert.equal((await call("/patients/me", { token: oldToken })).status, 200);

    const code = await newCode(id, doc);
    const verify = await call("/auth/patient/claim/verify", { json: { cedula: CED, code } });
    assert.equal(verify.body.purpose, "recovery");
    const rec = await call("/auth/patient/claim", { json: { acceptTerms: true, cedula: CED, code, reservationToken: verify.body.reservationToken, email: "maria.nueva@example.com", password: "Otra-clave-2026" } });
    assert.equal(rec.status, 200, JSON.stringify(rec.body));
    assert.equal(rec.body.purpose, "recovery");
    assert.ok(accessLog.all().some((x) => x.action === "patient.recover" && x.actorId === id));

    assert.equal((await call("/patients/me", { token: oldToken })).status, 401, "old session revoked");
    assert.equal((await call("/patients/me", { token: rec.body.token })).status, 200);
    assert.equal((await call("/auth/patient/login", { json: { email: "maria@example.com", password: PW } })).status, 401);
    assert.equal((await call("/auth/patient/login", { json: { email: "maria.nueva@example.com", password: "Otra-clave-2026" } })).status, 200);
  });

  it("works for a self-registered patient too (code from their doctor)", async () => {
    const doc = doctorToken();
    const sign = await call("/auth/patient/register", { json: { acceptTerms: true, email: "pepe@example.com", password: PW, name: "Pepe Pérez", cedula: "40299999999" } });
    assert.equal(sign.status, 201);
    const lk = await call("/patients/lookup", { token: doc, json: { cedula: "40299999999" } });
    assert.equal(lk.status, 200);
    assert.equal(lk.body.claimed, true);
    const code = await newCode(lk.body.id, doc);
    const r = await call("/auth/patient/claim", { json: { acceptTerms: true, cedula: "402-9999999-9", code, email: "pepe.nuevo@example.com", password: PW } });
    assert.equal(r.status, 200);
    assert.equal((await call("/patients/me", { token: sign.body.token })).status, 401);
  });
});
