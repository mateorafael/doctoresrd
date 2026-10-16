/**
 * Imágenes dentales (new record type): doctors only, multi-file images/PDF, hidden from pharmacies and labs.
 *  - only doctors (verified + paying, after a logged cédula lookup) add / remove;
 *  - every change is logged (patient.tag_add / patient.tag_remove) fail-closed and
 *    kept in a visible change history (who, what, when) in the record;
 *  - patients, pharmacies and labs see the tags + history read-only;
 *  - PATCH /bio no longer edits the lists (blood type only).
 */
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import { RECORD_ENTRY_TYPES, canViewEntryType, addableEntryTypes } from "@doctoresrd/shared";
import sharp from "sharp";
import { extractPdfText } from "../services/prescriptionPdf";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import { DEMO_LAB_EMAIL, DEMO_PATIENT_CEDULA, DEMO_PATIENT_EMAIL, DEMO_PHARMACY_EMAIL, resetAccountsForTests } from "../data/accountStore";
import { MemoryAccessLogRepository, resetAccessLogForTests } from "../data/accessLog";
import { resetRecordStoreForTests } from "../data/recordStore";
import { getDoctor } from "../data/fake";
import { resetAllRateLimitsForTests } from "../services/rateLimit";
import { resetLoginFailEventsForTests } from "../routes/auth";

const DEMO_PASSWORD = "password123";
type Res = { status: number; body: any; headers: Headers; bytes: Buffer };

let server: Server;
let base = "";
let accessLog: MemoryAccessLogRepository;

async function call(path: string, init: { method?: string; token?: string; json?: unknown } = {}): Promise<Res> {
  const res = await fetch(`${base}${path}`, {
    method: init.method ?? (init.json !== undefined ? "POST" : "GET"),
    headers: {
      ...(init.json !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
    },
    body: init.json !== undefined ? JSON.stringify(init.json) : undefined,
  });
  const bytes = Buffer.from(await res.arrayBuffer());
  const text = res.headers.get("content-type")?.includes("json") ? bytes.toString("utf8") : "";
  return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers, bytes };
}

const doctorToken = (id = "doc-1") => signToken({ sub: id, role: "doctor", email: `${id}@example.com` });

async function login(kind: "patient" | "pharmacy" | "laboratory", email: string): Promise<string> {
  const r = await call(`/auth/${kind}/login`, { json: { email, password: DEMO_PASSWORD } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.token;
}

async function lookup(token: string): Promise<string> {
  const r = await call("/patients/lookup", { token, json: { cedula: DEMO_PATIENT_CEDULA } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.id;
}

before(async () => {
  const app = createApp();
  server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no address");
  base = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  resetAllRateLimitsForTests();
  resetLoginFailEventsForTests();
  resetAccountsForTests();
  accessLog = resetAccessLogForTests() as MemoryAccessLogRepository;
  resetRecordStoreForTests();
});



async function png(w: number, h: number) {
  const raw = Buffer.alloc(w * h * 3);
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 2654435761) >>> 24;
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
}
const att = (name: string, b: Buffer) => ({ fileName: name, dataBase64: b.toString("base64") });

async function addImages(token = doctorToken(), over: Record<string, unknown> = {}) {
  const id = await lookup(token);
  const files = [att("pano.png", await png(300, 200)), att("peri.png", await png(120, 90))];
  return call(`/patients/${id}/records`, {
    token,
    json: { type: "dental_images", locationId: "loc-1", imageKind: "panoramica", teeth: ["11", "21"], body: "Control post-operatorio", attachments: files, ...over },
  });
}

describe("dental images: permissions", () => {
  it("type exists; only doctors can add / see it", () => {
    assert.equal(RECORD_ENTRY_TYPES.dental_images.labelEs, "Imágenes dentales");
    assert.ok(addableEntryTypes("doctor").includes("dental_images"));
    assert.ok(!addableEntryTypes("laboratory").includes("dental_images"));
    assert.ok(canViewEntryType("patient", "dental_images"));
    assert.ok(!canViewEntryType("pharmacy", "dental_images"));
    assert.ok(!canViewEntryType("laboratory", "dental_images"));
  });
  it("pharmacy / lab / patient / anonymous cannot create one", async () => {
    const id = await lookup(doctorToken());
    const json = { type: "dental_images", imageKind: "bitewing", attachments: [att("a.png", await png(50, 50))] };
    const lab = await login("laboratory", DEMO_LAB_EMAIL);
    assert.equal((await call(`/patients/${id}/records`, { token: lab, json })).status, 403);
    const pt = await login("patient", DEMO_PATIENT_EMAIL);
    assert.equal((await call(`/patients/${id}/records`, { token: pt, json })).status, 403);
    assert.equal((await call(`/patients/${id}/records`, { json })).status, 401);
  });
});

describe("dental images: creation", () => {
  it("stores kind, FDI teeth and several files (optimised), signed snapshot; logs record.add", async () => {
    const r = await addImages();
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const e = r.body;
    assert.equal(e.type, "dental_images");
    assert.equal(e.data.imageKind, "panoramica");
    assert.deepEqual(e.data.teeth.map((x: any) => x.tooth), ["11", "21"]);
    assert.equal(e.attachments.length, 2);
    assert.match(e.title, /panor/i);
    assert.ok(accessLog.all().some((x) => x.action === "record.add" && x.entity?.startsWith(`record:${e.id}`)));
  });

  it("validation: image required, bad kind, bad tooth, too many files, non-image; nothing stored", async () => {
    const id = await lookup(doctorToken());
    const t = doctorToken();
    const ok = [att("a.png", await png(40, 40))];
    const post = (j: Record<string, unknown>) => call(`/patients/${id}/records`, { token: t, json: { type: "dental_images", imageKind: "periapical", attachments: ok, ...j } });
    assert.equal((await post({ attachments: [] })).body.code, "IMAGES_REQUIRED");
    assert.equal((await post({ attachments: undefined })).body.code, "IMAGES_REQUIRED");
    assert.equal((await post({ imageKind: "selfie" })).body.code, "INVALID_IMAGE_KIND");
    assert.equal((await post({ teeth: ["99"] })).body.code, "INVALID_TEETH");
    assert.equal((await post({ attachments: Array.from({ length: 6 }, () => ok[0]) })).body.code, "TOO_MANY_ATTACHMENTS");
    assert.equal((await post({ attachments: [att("x.txt", Buffer.from("hola"))] })).body.code, "UNSUPPORTED_ATTACHMENT_TYPE");
    assert.equal(accessLog.all().filter((x) => x.action === "record.add").length, 0);
  });

  it("images are capped at 2400 px and EXIF-free; a PDF is stored untouched", async () => {
    const raw = Buffer.alloc(3000 * 2000 * 3, 120);
    for (let i = 0; i < raw.length; i += 7) raw[i] = (i * 31) & 255;
    const big = await sharp(raw, { raw: { width: 3000, height: 2000, channels: 3 } }).withExif({ IFD0: { Copyright: "x" } }).jpeg({ quality: 95 }).toBuffer();
    const pdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");
    const r = await addImages(doctorToken(), { attachments: [att("big.jpg", big), att("informe.pdf", pdf)] });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const [a, b] = r.body.attachments;
    const f = await call(`/records/${r.body.id}/attachments/${a.id}`, { token: doctorToken() });
    assert.equal(f.status, 200);
    const m = await sharp(f.bytes).metadata();
    assert.equal(m.width, 2400);
    assert.ok(!m.exif);
    assert.ok(f.bytes.length < big.length);
    const g = await call(`/records/${r.body.id}/attachments/${b.id}`, { token: doctorToken() });
    assert.equal(g.headers.get("content-type"), "application/pdf");
    assert.deepEqual(g.bytes, pdf);
  });
});

describe("dental images: visibility and PDF", () => {
  it("patient and doctor see it; pharmacies and labs don't (lists, attachments, PDF → 404)", async () => {
    const r = await addImages();
    assert.equal(r.status, 201);
    const id = r.body.id as string;
    const attId = r.body.attachments[0].id as string;
    const doc = await call("/patients/pat-1/record", { token: doctorToken() });
    assert.ok(doc.body.entries.some((x: any) => x.id === id));
    assert.ok(doc.body.canAddTypes.includes("dental_images"));
    const pt = await login("patient", DEMO_PATIENT_EMAIL);
    assert.ok((await call("/patients/me/record", { token: pt })).body.entries.some((x: any) => x.id === id));
    assert.equal((await call(`/records/${id}/attachments/${attId}`, { token: pt })).status, 200);
    for (const [kind, email] of [["pharmacy", DEMO_PHARMACY_EMAIL], ["laboratory", DEMO_LAB_EMAIL]] as const) {
      const t = await login(kind, email);
      await lookup(t);
      const rec = await call("/patients/pat-1/record", { token: t });
      assert.ok(!rec.body.entries.some((x: any) => x.id === id), kind);
      assert.equal((await call(`/records/${id}/pdf`, { token: t })).status, 404, kind);
      assert.equal((await call(`/records/${id}/attachments/${attId}`, { token: t })).status, 404, kind);
    }
  });

  it("PDF: doctor and patient download (audited) with the metadata and the images", async () => {
    const r = await addImages();
    const id = r.body.id as string;
    const d = await call(`/records/${id}/pdf`, { token: doctorToken() });
    assert.equal(d.status, 200);
    assert.equal(d.headers.get("content-type"), "application/pdf");
    assert.ok(d.bytes.subarray(0, 5).toString() === "%PDF-");
    assert.ok(d.bytes.length > 3000, "embeds the pictures");
    assert.ok(accessLog.all().some((x) => x.action === "record.print" && x.entity === `record:${id}`));
    const pt = await login("patient", DEMO_PATIENT_EMAIL);
    assert.equal((await call(`/records/${id}/pdf`, { token: pt })).status, 200);
  });

  it("every attachment view is audited", async () => {
    const r = await addImages();
    await call(`/records/${r.body.id}/attachments/${r.body.attachments[0].id}`, { token: doctorToken() });
    assert.ok(accessLog.all().some((x) => x.action === "record.attachment_view"));
  });
});
