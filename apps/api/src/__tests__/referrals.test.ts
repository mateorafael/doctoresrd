/**
 * Doctor-to-doctor referrals: who can send / see, access granting, audit rows,
 * the email trigger (no clinical details), rate limiting and the PDF.
 */
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import type { AccessLogEntry } from "@doctoresrd/shared";
import { formatCedula } from "@doctoresrd/shared";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import { DEMO_PATIENT_CEDULA, findPatientByCedula, getPatient, resetAccountsForTests } from "../data/accountStore";
import { MemoryAccessLogRepository, resetAccessLogForTests, type AccessLogInput } from "../data/accessLog";
import { resetRecordStoreForTests } from "../data/recordStore";
import { resetReferralStoreForTests } from "../data/referralStore";
import { getDoctor } from "../data/fake";
import { resetAllRateLimitsForTests } from "../services/rateLimit";
import { resetMailHttpClient, setMailHttpClient } from "../services/mail";
import { extractPdfText } from "../services/prescriptionPdf";
import { REFERRALS_PER_DOCTOR_PER_DAY, decodeSignaturePng } from "../routes/referrals";

type Res = { status: number; body: any; raw?: Buffer; headers?: Headers };

class FlakyAccessLog extends MemoryAccessLogRepository {
  failActions = new Set<string>();
  override async append(input: AccessLogInput): Promise<AccessLogEntry> {
    if (this.failActions.has(input.action)) throw new Error("db down");
    return super.append(input);
  }
}

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const SENDER = "doc-1";
const RECEIVER = "doc-2";
const OTHER = "doc-3";
const tok = (id: string, role = "doctor") => signToken({ sub: id, role: role as "doctor", email: `${id}@example.com` });

let server: Server;
let base = "";
let accessLog: FlakyAccessLog;
let sent: Array<{ to: string[]; subject: string; text: string; html?: string }> = [];
const savedEnv = { RESEND_API_KEY: process.env.RESEND_API_KEY, MAIL_FROM: process.env.MAIL_FROM };

async function call(path: string, init: { method?: string; token?: string; json?: unknown } = {}): Promise<Res> {
  const res = await fetch(`${base}${path}`, {
    method: init.method ?? (init.json !== undefined ? "POST" : "GET"),
    headers: {
      ...(init.json !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
    },
    body: init.json !== undefined ? JSON.stringify(init.json) : undefined,
  });
  const raw = Buffer.from(await res.arrayBuffer());
  let body: any = null;
  if ((res.headers.get("content-type") ?? "").includes("json")) body = JSON.parse(raw.toString("utf8"));
  return { status: res.status, body, raw, headers: res.headers };
}

const lookup = (id: string) => call("/patients/lookup", { token: tok(id), json: { cedula: DEMO_PATIENT_CEDULA } });
const refer = (extra: Record<string, unknown> = {}, from = SENDER) =>
  call("/referrals", {
    token: from ? tok(from) : undefined,
    json: {
      toDoctorId: RECEIVER,
      cedula: DEMO_PATIENT_CEDULA,
      note: "Paciente con dolor torácico atípico, favor evaluar.",
      signed: true,
      signedAt: new Date().toISOString(),
      ...extra,
    },
  });

before(async () => {
  const app = createApp();
  server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no address");
  base = `http://127.0.0.1:${addr.port}`;
  process.env.RESEND_API_KEY = "re_test_key";
  process.env.MAIL_FROM = "DoctoresRD <no-reply@doctoresrd.com>";
  setMailHttpClient({
    fetch: (async (_u: unknown, init?: { body?: unknown }) => {
      sent.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ id: "em_1" }), { status: 200 });
    }) as typeof fetch,
  });
});

after(async () => {
  resetMailHttpClient();
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

/** The receiver must pass the same gate to open the record: make doc-2 verified like doc-1. */
function verifyReceiver(): () => void {
  const d = getDoctor(RECEIVER)!;
  const src = getDoctor(SENDER)!;
  const prev = { verificationStatus: d.verificationStatus, licenseVerifiedUntil: d.licenseVerifiedUntil };
  d.verificationStatus = src.verificationStatus;
  d.licenseVerifiedUntil = src.licenseVerifiedUntil;
  return () => Object.assign(d, prev);
}

beforeEach(() => {
  verifyReceiver(); // Receiving public referrals now requires directory verification.
  resetAllRateLimitsForTests();
  resetAccountsForTests();
  accessLog = resetAccessLogForTests(new FlakyAccessLog()) as FlakyAccessLog;
  resetRecordStoreForTests();
  resetReferralStoreForTests();
  sent = [];
});

describe("who can send", () => {
  it("rejects visitors, patients, pharmacies and labs", async () => {
    assert.equal((await refer({}, "")).status, 401);
    for (const role of ["patient", "pharmacy", "laboratory"]) {
      const r = await call("/referrals", { token: tok("x-1", role), json: { toDoctorId: RECEIVER } });
      assert.equal(r.status, 403, role);
    }
  });

  it("can-refer is false on your own profile and true for another public doctor", async () => {
    assert.equal((await call(`/referrals/can-refer/${SENDER}`, { token: tok(SENDER) })).body.canRefer, false);
    assert.equal((await call(`/referrals/can-refer/${RECEIVER}`, { token: tok(SENDER) })).body.canRefer, true);
    assert.equal((await call(`/referrals/can-refer/${RECEIVER}`, { token: tok("p", "patient") })).status, 403);
    assert.equal((await call(`/referrals/can-refer/${RECEIVER}`)).status, 401);
  });

  it("refuses self-referral, unknown doctors, bad cédula, missing note / signature", async () => {
    await lookup(SENDER);
    assert.equal((await refer({ toDoctorId: SENDER })).body.code, "SELF_REFERRAL");
    assert.equal((await refer({ toDoctorId: "doc-nope" })).status, 404);
    assert.equal((await refer({ cedula: "123" })).body.code, "INVALID_CEDULA");
    assert.equal((await refer({ note: "  " })).body.code, "NOTE_REQUIRED");
    assert.equal((await refer({ signed: false })).body.code, "SIGNATURE_REQUIRED");
    assert.equal((await refer({ signed: undefined, signedAt: undefined })).body.code, "SIGNATURE_REQUIRED");
    assert.equal((await refer({ signedAt: "2001-01-01T00:00:00Z" })).body.code, "SIGNATURE_REQUIRED");
    assert.equal((await refer({ signedAt: new Date(Date.now() + 3600_000).toISOString() })).body.code, "SIGNATURE_REQUIRED");
    assert.equal(sent.length, 0);
  });

  it("requires that the sender already has access to the patient (no probing)", async () => {
    const r = await refer();
    assert.equal(r.status, 404);
    assert.equal(r.body.code, "PATIENT_NOT_ACCESSIBLE");
    assert.equal(sent.length, 0);
  });

  it("applies the lookup gate (verification)", async () => {
    await lookup(SENDER);
    const d = getDoctor(SENDER)!;
    const prev = d.verificationStatus;
    d.verificationStatus = "pending";
    try {
      assert.notEqual((await refer()).status, 201);
    } finally {
      d.verificationStatus = prev;
    }
  });
});

describe("sending, access and email", () => {
  it("stores the referral, grants access, logs both rows and emails the receiver without clinical details", async () => {
    await lookup(SENDER);
    const pid = findPatientByCedula(DEMO_PATIENT_CEDULA)!.id;
    assert.equal((await call(`/patients/${pid}/record`, { token: tok(RECEIVER) })).status, 403);
    const r = await refer();
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const restore = verifyReceiver();
    assert.equal(r.body.emailSent, true);
    const rows = accessLog.all().filter((x) => x.action.startsWith("referral."));
    assert.deepEqual(
      rows.map((x) => `${x.actorId}:${x.action}:${x.patientId === pid}`),
      [`${SENDER}:referral.send:true`, `${RECEIVER}:referral.received:true`]
    );
    { const rr = await call(`/patients/${pid}/record`, { token: tok(RECEIVER) }); assert.equal(rr.status, 200, JSON.stringify(rr.body)); }
    assert.equal((await call("/patients/lookup", { token: tok(RECEIVER), json: { patientId: pid } })).status, 200);
    assert.equal((await call(`/patients/${pid}/record`, { token: tok(OTHER) })).status, 403);
    restore();

    assert.equal(sent.length, 1);
    assert.equal(sent[0].subject, "Te refirieron un paciente");
    assert.ok(sent[0].text.includes(getDoctor(SENDER)!.name));
    assert.ok(sent[0].text.includes("/buscar-paciente?tab=referidos"));
    const patientName = getPatient(pid)!.name;
    for (const body of [sent[0].text, sent[0].html ?? ""]) {
      assert.ok(!body.includes("torácico"), "no clinical note in the email");
      assert.ok(!body.includes(patientName), "no patient name in the email");
      assert.ok(!body.includes(DEMO_PATIENT_CEDULA.slice(3, 10)), "no cédula in the email");
    }
  });

  it("patient access log shows 'Referido por Dr. X'", async () => {
    await lookup(SENDER);
    await refer();
    const pid = findPatientByCedula(DEMO_PATIENT_CEDULA)!.id;
    const r = await call("/patients/me/access-log", { token: signToken({ sub: pid, role: "patient", email: "p@example.com" }) });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const row = r.body.items.find((x: any) => x.action === "referral.received");
    assert.equal(row.detail, `Referido por ${getDoctor(SENDER)!.name}`);
  });

  it("fails closed when the access log is down (nothing stored, no email)", async () => {
    await lookup(SENDER);
    accessLog.failActions.add("referral.received");
    const r = await refer();
    assert.equal(r.status, 503);
    assert.equal(sent.length, 0);
    assert.equal((await call("/referrals/received", { token: tok(RECEIVER) })).body.items.length, 0);
  });

  it("rate limits per doctor per day", async () => {
    await lookup(SENDER);
    for (let i = 0; i < REFERRALS_PER_DOCTOR_PER_DAY; i++) assert.equal((await refer()).status, 201);
    assert.equal((await refer()).status, 429);
  });
});

describe("who can see", () => {
  it("receiver inbox (unread badge), sender list, detail, PDF; strangers get 404", async () => {
    await lookup(SENDER);
    const id = (await refer()).body.id;
    let inbox = await call("/referrals/received", { token: tok(RECEIVER) });
    assert.equal(inbox.body.unread, 1);
    assert.equal(inbox.body.items[0].from.id, SENDER);
    assert.match(inbox.body.items[0].patientCedulaMasked, /\*/);
    assert.equal((await call("/referrals/received", { token: tok(SENDER) })).body.items.length, 0);
    assert.equal((await call("/referrals/sent", { token: tok(SENDER) })).body.items[0].to.id, RECEIVER);

    const asSender = await call(`/referrals/${id}`, { token: tok(SENDER) });
    assert.equal(asSender.status, 200);
    assert.equal(asSender.body.patientCedula, formatCedula(DEMO_PATIENT_CEDULA));
    assert.equal((await call("/referrals/received/unread", { token: tok(RECEIVER) })).body.unread, 1);

    const asReceiver = await call(`/referrals/${id}`, { token: tok(RECEIVER) });
    assert.equal(asReceiver.body.patientCedula, formatCedula(DEMO_PATIENT_CEDULA));
    assert.equal(asReceiver.body.signatureDataUrl, null, "no drawn image any more");
    assert.ok(asReceiver.body.signedAt);
    assert.ok(asReceiver.body.signerName.length >= 3);
    assert.ok(asReceiver.body.signerExequatur);
    assert.ok(asReceiver.body.note.includes("torácico"));
    inbox = await call("/referrals/received", { token: tok(RECEIVER) });
    assert.equal(inbox.body.unread, 0);

    assert.equal((await call(`/referrals/${id}`, { token: tok(OTHER) })).status, 404);
    assert.equal((await call(`/referrals/${id}/pdf`, { token: tok(OTHER) })).status, 404);
    assert.equal((await call(`/referrals/${id}`, { token: tok("p", "patient") })).status, 403);

    const pdf = await call(`/referrals/${id}/pdf?compress=0`, { token: tok(RECEIVER) });
    assert.equal(pdf.status, 200);
    assert.equal(pdf.headers!.get("content-type"), "application/pdf");
    const text = extractPdfText(pdf.raw!);
    assert.ok(text.includes("REFERENCIA"), text.slice(0, 300));
    assert.ok(!text.includes(DEMO_PATIENT_CEDULA), "cédula is masked in the PDF");
    assert.ok(text.includes("Firmado electr"), "click-to-sign note in the PDF");
  });

  it("signature preview comes from the doctor's profile (no saved image is reused)", async () => {
    const s = await call("/referrals/signature", { token: tok(SENDER) });
    assert.equal(s.status, 200);
    assert.equal(s.body.signatureDataUrl, undefined);
    assert.ok(s.body.signerName);
    assert.equal((await call("/referrals/signature", { token: tok("p", "patient") })).status, 403);
    assert.equal((await call("/referrals/signature")).status, 401);
  });

  it("body can't forge the signer snapshot", async () => {
    await lookup(SENDER);
    const r = await refer({ signerName: "Dr. Falso", signerExequatur: "999" });
    assert.equal(r.status, 201);
    const d = await call(`/referrals/${r.body.id}`, { token: tok(SENDER) });
    assert.notEqual(d.body.signerName, "Dr. Falso");
  });

  it("old referrals (drawn image, no signedAt) still render in the PDF", async () => {
    const { renderReferralPdf } = await import("../services/referralPdf");
    const buf = await renderReferralPdf(
      { createdAt: new Date().toISOString(), from: { name: "A", specialty: null, exequatur: null, institution: null }, to: { name: "B", specialty: null }, patientName: "P", patientCedulaMasked: "***", note: "nota larga aquí", signaturePng: Buffer.from(PNG.split(",")[1], "base64"), signerName: "Dr. Viejo", signerExequatur: "1" },
      { compress: false }
    );
    assert.ok(extractPdfText(buf).includes("Dr. Viejo"));
  });

  it("decodeSignaturePng only accepts PNGs", () => {
    assert.ok(decodeSignaturePng(PNG));
    assert.equal(decodeSignaturePng("data:image/png;base64," + Buffer.from("GIF89a" + "x".repeat(80)).toString("base64")), null);
    assert.equal(decodeSignaturePng(42), null);
  });
});
