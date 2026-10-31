/** Auxiliares B2: identidad del personal, invitaciones, activación, portal propio (pruebas a–l). */
import { issueOwnerReauth } from "../auxiliares/reauth";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import { resetAllRateLimitsForTests } from "../services/rateLimit";
import { resetMailHttpClient, setMailHttpClient } from "../services/mail";
import { MemoryAuditRepository, setAuditRepositoryForTests, verifyAudit } from "../auxiliares/audit";
import { setNotificationRepositoryForTests } from "../auxiliares/notifications";
import { can } from "../auxiliares/can";
import { setStaffRepositoryForTests, type MemoryStaffRepository } from "../auxiliares/staff/store";
import { passwordProblem, totp, verifyTotp, base32Decode, hotp } from "../auxiliares/staff/crypto";
import { loginFailures } from "../auxiliares/staff/portal";

const doc1 = signToken({ sub: "doc-1", role: "doctor", email: "d1@x.com" });
const doc2 = signToken({ sub: "doc-2", role: "doctor", email: "d2@x.com" });
const pharm = signToken({ sub: "fac-1", role: "pharmacy", email: "f@x.com" });
const PW = "Caballo-Verde-Montaña-42";

/** Valid cédula (existing check-digit function) from a 10-digit prefix. */
function ced(prefix: string): string {
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    let n = Number(prefix[i]) * (i % 2 === 0 ? 1 : 2);
    if (n > 9) n -= 9;
    sum += n;
  }
  return prefix + String((10 - (sum % 10)) % 10);
}
const C1 = ced("0011234567");
const C2 = ced("4023456789");

let base = "";
let server: Server;
let sent: Array<{ to: string[]; subject: string; text: string }> = [];
let audits: MemoryAuditRepository;
let staff: MemoryStaffRepository;

async function call(path: string, init: { method?: string; body?: unknown; bearer?: string; cookie?: string; csrf?: boolean; reauth?: string } = {}) {
  const res = await fetch(`${base}${path}`, {
    method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
    headers: {
      "content-type": "application/json",
      ...(init.csrf === false ? {} : { "x-drd-csrf": "1" }),
      ...(init.bearer ? { authorization: `Bearer ${init.bearer}` } : {}),
      ...(init.cookie ? { cookie: init.cookie } : {}),
      ...(init.reauth ? { "x-drd-reauth": init.reauth } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  let body: any = text;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    /* binary */
  }
  const sc = res.headers.get("set-cookie") ?? "";
  const m = /drd_staff=([^;]*)/.exec(sc);
  return { status: res.status, body, cookie: m && m[1] ? `drd_staff=${m[1]}` : null };
}
const strip = (b: any) => JSON.stringify(b).replace(/"requestId":"[^"]*"/g, "");
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function mailTo(email: string, subjectPart: string): Promise<string> {
  for (let i = 0; i < 100; i++) {
    const m = [...sent].reverse().find((x) => x.to.includes(email) && x.subject.includes(subjectPart));
    if (m) return m.text;
    await wait(10);
  }
  throw new Error("no mail");
}
const tokenIn = (text: string) => /#t=([A-Za-z0-9_-]+)/.exec(text)![1];

async function invite(bearer: string, email: string, cedula: string, deliveredTo = email) {
  const before = sent.length;
  const r = await call("/auxiliares/staff", { bearer, body: { title: "Lic.", firstNames: "María", lastNames: "Loba", cedula, email, profession: "Secretaria" } });
  assert.equal(r.status, 202);
  for (let i = 0; i < 100 && sent.length === before; i++) await wait(10);
  return tokenIn(await mailTo(deliveredTo, "invitó"));
}
const ACCEPT = { privacidad: true, terminos: true, confidencialidad: true };
async function activate(token: string, cedula: string, password = PW) {
  return call("/auxiliares/portal/activate/complete", { body: { token, cedula, password, accept: ACCEPT, profileConfirmed: true } });
}
async function login(email: string, password = PW, extra: Record<string, unknown> = {}) {
  return call("/auxiliares/portal/login", { body: { email, password, ...extra } });
}
const events = (action: string) => audits.rows.filter((r) => r.action === action);

before(async () => {
  process.env.AUXILIARES_ENABLED = "1";
  process.env.FIELD_ENCRYPTION_KEY ??= "b".repeat(64);
  process.env.RESEND_API_KEY = "re_test_key";
  process.env.MAIL_FROM = "DoctoresRD <citas@doctoresrd.com>";
  setMailHttpClient({
    fetch: (async (_u: unknown, init?: { body?: unknown }) => {
      sent.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ id: "em_1" }), { status: 200 });
    }) as typeof fetch,
  });
  const app = createApp();
  server = await new Promise((r) => {
    const s = app.listen(0, "127.0.0.1", () => r(s));
  });
  const a = server.address();
  if (!a || typeof a === "string") throw new Error("no address");
  base = `http://127.0.0.1:${a.port}`;
});
after(() => {
  server.close();
  resetMailHttpClient();
  delete process.env.AUXILIARES_ENABLED;
  delete process.env.AUX_LEGAL_VERSION_TERMINOS;
});
beforeEach(() => {
  sent = [];
  audits = setAuditRepositoryForTests() as MemoryAuditRepository;
  setNotificationRepositoryForTests();
  staff = setStaffRepositoryForTests() as MemoryStaffRepository;
  resetAllRateLimitsForTests();
  delete process.env.AUX_LEGAL_VERSION_TERMINOS;
});

describe("B2 primitivas", () => {
  it("contraseña: mínimo 12, lista local de comunes, datos personales", () => {
    assert.ok(passwordProblem("corta"));
    assert.ok(passwordProblem("password1234"));
    assert.ok(passwordProblem("aaaaaaaaaaaaaa"));
    assert.ok(passwordProblem("MariaLoba2026!!", ["María", "Loba"]) !== undefined);
    assert.equal(passwordProblem(PW), null);
  });
  it("TOTP RFC 6238 (vector SHA-1) y anti-replay", () => {
    const secret = Buffer.from("12345678901234567890");
    assert.equal(hotp(secret, 1), "287082");
    const b32 = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
    assert.deepEqual(base32Decode(b32), secret);
    const now = 1_700_000_000_000;
    const step = verifyTotp(b32, totp(b32, now), now);
    assert.ok(step);
    assert.equal(verifyTotp(b32, totp(b32, now), now, step), null);
  });
});

describe("B2 flujo con AUXILIARES_ENABLED=1", () => {
  it("LISTO: invitar → activar → portal con nombre y contexto; cada paso en la bitácora (j)", async () => {
    const t = await invite(doc1, "maria@x.com", C1);
    const chk = await call("/auxiliares/portal/activate/check", { body: { token: t, cedula: C1 } });
    assert.equal(chk.status, 200);
    assert.equal(chk.body.needsPassword, true);
    assert.equal(chk.body.legal.length, 3);
    assert.match(chk.body.legal[0].text, /^# Política de Privacidad para Auxiliares/);
    const act = await activate(t, C1);
    assert.equal(act.status, 200, JSON.stringify(act.body));
    const lg = await login("maria@x.com");
    assert.equal(lg.status, 200);
    assert.equal(lg.body.needsContext, false);
    const me = await call("/auxiliares/portal/me", { cookie: lg.cookie! });
    assert.equal(me.status, 200);
    assert.equal(me.body.display, "Lic. María Loba, Auxiliar de Dr. Manuel Cruz".replace("Dr. Manuel Cruz", me.body.context.ownerName));
    assert.match(me.body.user.cedula, /\*/);
    assert.ok(!JSON.stringify(me.body).includes(C1));
    for (const a of ["staff.invited", "staff.cedula_confirmed", "staff.password_set", "staff.legal_accepted", "staff.profile_confirmed", "staff.activated", "staff.login"]) {
      assert.ok(events(a).length, a);
      assert.ok(events(a).every((e) => e.chainKey === "doctor:doc-1"), a);
    }
    assert.equal(events("staff.legal_accepted").length, 3);
    const ev = events("staff.login")[0];
    assert.equal(ev.actorUserId, staff.users.values().next().value!.id);
    assert.match(ev.actorDisplay, /María Loba/);
    assert.ok(!JSON.stringify(audits.rows).includes(C1), "la cédula nunca va en claro a la bitácora");
    assert.ok((await verifyAudit("doctor:doc-1"))[0].ok);
    // acceptances recorded with version + hash + IP hash + UA
    const acc = [...staff.acceptances.values()];
    assert.equal(acc.length, 3);
    assert.ok(acc.every((x) => x.textHash.length === 64 && x.version && x.ipHash && x.acceptedAt));
    // supervisor sees last access and sessions
    const team = await call("/auxiliares/staff", { bearer: doc1 });
    assert.equal(team.body.items[0].status, "activo");
    assert.ok(team.body.items[0].lastAccessAt);
    const ss = await call(`/auxiliares/staff/${team.body.items[0].membershipId}/sessions`, { bearer: doc1 });
    assert.equal(ss.body.items.length, 1);
  });

  it("(a) token de un solo uso, expira, y el reenvío invalida el anterior", async () => {
    const t1 = await invite(doc1, "a@x.com", C1);
    const mid = [...staff.memberships.values()][0].id;
    assert.equal((await call(`/auxiliares/staff/${mid}/resend`, { bearer: doc1, body: {} })).status, 200);
    const t2 = tokenIn(await mailTo("a@x.com", "invitó").then(() => [...sent].reverse().find((m) => m.to.includes("a@x.com"))!.text));
    assert.notEqual(t1, t2);
    assert.equal((await activate(t1, C1)).status, 400);
    assert.equal((await activate(t2, C1)).status, 200);
    assert.equal((await activate(t2, C1)).status, 400, "un solo uso");
    // expiry
    const t3 = await invite(doc2, "b@x.com", C2);
    for (const tk of staff.tokens.values()) if (tk.purpose === "invite" && !tk.usedAt) tk.expiresAt = new Date(Date.now() - 1000);
    assert.equal((await activate(t3, C2)).status, 400);
    // max 3 resends per hour
    const m2 = [...staff.memberships.values()].find((m) => m.ownerId === "doc-2")!.id;
    const codes = [];
    for (let i = 0; i < 4; i++) codes.push((await call(`/auxiliares/staff/${m2}/resend`, { bearer: doc2, body: {} })).status);
    assert.deepEqual(codes.slice(0, 2), [200, 200]);
    assert.equal(codes[3], 429);
  });

  it("(b) cédula incorrecta bloquea la activación; 5 intentos invalidan el enlace", async () => {
    const t = await invite(doc1, "c@x.com", C1);
    const wrong = await call("/auxiliares/portal/activate/check", { body: { token: t, cedula: C2 } });
    const badTok = await call("/auxiliares/portal/activate/check", { body: { token: "x".repeat(43), cedula: C1 } });
    assert.equal(wrong.status, 400);
    assert.equal(strip(wrong.body), strip(badTok.body), "mismo error para token malo o cédula incorrecta");
    assert.equal((await activate(t, C2)).status, 400);
    for (let i = 0; i < 3; i++) await call("/auxiliares/portal/activate/check", { body: { token: t, cedula: C2 } });
    assert.equal((await activate(t, C1)).status, 400, "invalidado tras 5 intentos");
    assert.ok(events("staff.activation_cedula_mismatch").length >= 5);
  });

  it("(c) sin los tres documentos no hay acceso; nueva versión exige reaceptar", async () => {
    const t = await invite(doc1, "d@x.com", C1);
    const r = await call("/auxiliares/portal/activate/complete", { body: { token: t, cedula: C1, password: PW, accept: { privacidad: true, terminos: true }, profileConfirmed: true } });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, "LEGAL_REQUIRED");
    assert.equal((await login("d@x.com")).status, 401, "no activado");
    assert.equal((await activate(t, C1)).status, 200);
    process.env.AUX_LEGAL_VERSION_TERMINOS = "2026-11";
    const lg = await login("d@x.com");
    const me = await call("/auxiliares/portal/me", { cookie: lg.cookie! });
    assert.deepEqual(me.body.needsLegal.map((d: { document: string }) => d.document), ["terminos"]);
    assert.equal((await call("/auxiliares/portal/sessions", { cookie: lg.cookie! })).body.code, "LEGAL_REQUIRED");
    assert.equal((await call("/auxiliares/portal/legal/accept", { cookie: lg.cookie!, body: { accept: {} } })).status, 400);
    assert.equal((await call("/auxiliares/portal/legal/accept", { cookie: lg.cookie!, body: { accept: { terminos: true } } })).status, 200);
    assert.equal((await call("/auxiliares/portal/sessions", { cookie: lg.cookie! })).status, 200);
  });

  it("(d) un auxiliar no entra al portal de profesionales ni al revés", async () => {
    await activate(await invite(doc1, "e@x.com", C1), C1);
    const lg = await login("e@x.com");
    assert.equal((await call("/auxiliares/audit", { cookie: lg.cookie! })).status, 401);
    assert.equal((await call("/doctors/me", { cookie: lg.cookie! })).status, 401);
    const tokenOnly = lg.cookie!.split("=")[1];
    assert.equal((await call("/auxiliares/audit", { bearer: tokenOnly })).status, 401);
    assert.equal((await call("/auxiliares/portal/me", { bearer: doc1 })).status, 401);
    assert.equal((await call("/auxiliares/portal/me", { cookie: `drd_session=${doc1}` })).status, 401);
    assert.equal((await call("/auxiliares/portal/me", { cookie: `drd_staff=${doc1}` })).status, 401);
    // professionals login does not know staff
    // CSRF: staff cookie + POST without header is rejected
    assert.equal((await call("/auxiliares/portal/logout", { cookie: lg.cookie!, body: {}, csrf: false })).status, 403);
  });

  it("(e) aislamiento total entre propietarios", async () => {
    await invite(doc1, "f@x.com", C1);
    const mid = [...staff.memberships.values()][0].id;
    assert.equal((await call("/auxiliares/staff", { bearer: doc2 })).body.items.length, 0);
    for (const p of ["resend", "revoke"]) assert.equal((await call(`/auxiliares/staff/${mid}/${p}`, { bearer: doc2, body: {} })).status, 404);
    assert.equal((await call(`/auxiliares/staff/${mid}/sessions`, { bearer: doc2 })).status, 404);
    assert.equal(events("staff.invited")[0].chainKey, "doctor:doc-1");
    assert.equal((await call("/auxiliares/audit", { bearer: doc2 })).body.items.length, 0);
  });

  it("(f) dos memberships: elige contexto, rota la sesión y registra en el contexto correcto", async () => {
    await activate(await invite(doc1, "g@x.com", C1), C1);
    const t2 = await invite(pharm, "otro@x.com", C1, "g@x.com"); // misma cédula → se envía al correo ya registrado
    assert.ok(t2);
    assert.equal(staff.users.size, 1);
    assert.equal((await activate(t2, C1)).status, 200);
    const lg = await login("g@x.com");
    assert.equal(lg.body.needsContext, true);
    assert.equal(lg.body.contexts.length, 2);
    assert.equal((await call("/auxiliares/portal/sessions", { cookie: lg.cookie! })).body.code, "CONTEXT_REQUIRED");
    const fm = lg.body.contexts.find((c: { ownerType: string }) => c.ownerType === "pharmacy");
    const sw = await call("/auxiliares/portal/context", { cookie: lg.cookie!, body: { membershipId: fm.membershipId } });
    assert.equal(sw.status, 200);
    assert.notEqual(sw.cookie, lg.cookie);
    assert.equal((await call("/auxiliares/portal/me", { cookie: lg.cookie! })).status, 401, "sesión anterior revocada");
    const me = await call("/auxiliares/portal/me", { cookie: sw.cookie! });
    assert.equal(me.body.context.ownerType, "pharmacy");
    assert.match(me.body.display, /Auxiliar de /);
    const ev = events("staff.login").at(-1)!;
    assert.equal(ev.chainKey, "facility:fac-1");
    assert.equal(ev.membershipId, fm.membershipId);
    // doctor's chain does not see the pharmacy-context login
    const docRows = (await call("/auxiliares/audit", { bearer: doc1 })).body.items;
    assert.ok(docRows.every((r: { membershipId: string | null }) => r.membershipId !== fm.membershipId));
    // revoking one membership closes only that context
    const docM = lg.body.contexts.find((c: { ownerType: string }) => c.ownerType === "doctor").membershipId;
    await call(`/auxiliares/staff/${fm.membershipId}/revoke`, { bearer: pharm, body: { confirm: true }, reauth: issueOwnerReauth({ kind: "facility", id: "fac-1", role: "pharmacy" } as never) });
    assert.equal((await call("/auxiliares/portal/me", { cookie: sw.cookie! })).status, 401, "revocación inmediata");
    const lg2 = await login("g@x.com");
    assert.equal(lg2.body.needsContext, false);
    assert.equal(lg2.body.contexts[0].membershipId, docM);
  });

  it("(g) bloqueo por intentos fallidos (también para correos inexistentes)", async () => {
    await activate(await invite(doc1, "h@x.com", C1), C1);
    const st = [];
    for (let i = 0; i < 6; i++) st.push((await login("h@x.com", "incorrecta-123456")).status);
    assert.deepEqual(st, [401, 401, 401, 401, 401, 429]);
    assert.equal((await login("h@x.com")).status, 429, "bloqueado aunque ahora acierte");
    const st2 = [];
    for (let i = 0; i < 6; i++) st2.push((await login("nadie@x.com", "incorrecta-123456")).status);
    assert.deepEqual(st2, st);
    assert.ok(events("staff.login_failed").length >= 5);
  });

  it("(h) login y recuperación indistinguibles entre cuenta existente y no existente", async () => {
    await activate(await invite(doc1, "i@x.com", C1), C1);
    const t0 = Date.now();
    const a = await login("i@x.com", "incorrecta-123456");
    const ta = Date.now() - t0;
    const t1 = Date.now();
    const b = await login("noexiste@x.com", "incorrecta-123456");
    const tb = Date.now() - t1;
    assert.equal(a.status, b.status);
    assert.equal(strip(a.body), strip(b.body));
    assert.ok(Math.abs(ta - tb) < 250, `tiempos similares ${ta} vs ${tb}`);
    const f1 = await call("/auxiliares/portal/password/forgot", { body: { email: "i@x.com" } });
    const f2 = await call("/auxiliares/portal/password/forgot", { body: { email: "noexiste@x.com" } });
    assert.equal(f1.status, f2.status);
    assert.equal(strip(f1.body), strip(f2.body));
    // invitation response identical for new / existing cédula
    const n1 = await call("/auxiliares/staff", { bearer: doc2, body: { title: "Sr.", firstNames: "Juan", lastNames: "Pérez", cedula: C1, email: "x@x.com" } });
    const n2 = await call("/auxiliares/staff", { bearer: doc2, body: { title: "Sr.", firstNames: "Juan", lastNames: "Pérez", cedula: C2, email: "y@x.com" } });
    assert.deepEqual([n1.status, strip(n1.body)], [n2.status, strip(n2.body)]);
    // reset works once
    const rt = tokenIn(await mailTo("i@x.com", "Restablecer"));
    assert.equal((await call("/auxiliares/portal/password/reset", { body: { token: rt, password: "Otra-Clave-Segura-77" } })).status, 200);
    assert.equal((await call("/auxiliares/portal/password/reset", { body: { token: rt, password: "Otra-Clave-Segura-78" } })).status, 400);
    assert.equal((await login("i@x.com", "Otra-Clave-Segura-77")).status, 200);
  });

  it("(i) cambiar la contraseña cierra las otras sesiones", async () => {
    await activate(await invite(doc1, "j@x.com", C1), C1);
    const s1 = await login("j@x.com");
    const s2 = await login("j@x.com");
    const ch = await call("/auxiliares/portal/password/change", { cookie: s1.cookie!, body: { current: PW, password: "Nueva-Clave-Larga-99" } });
    assert.equal(ch.status, 200);
    assert.equal(ch.body.otherSessionsClosed, 1);
    assert.equal((await call("/auxiliares/portal/me", { cookie: s2.cookie! })).status, 401);
    assert.equal((await call("/auxiliares/portal/me", { cookie: s1.cookie! })).status, 200);
    assert.ok(events("staff.password_changed").length);
  });

  it("TOTP: exigido por el supervisor, códigos de recuperación de un solo uso", async () => {
    await activate(await invite(doc1, "k@x.com", C1), C1);
    assert.equal((await call("/auxiliares/settings", { method: "PUT", bearer: doc1, body: { requireTotp: true } })).status, 200);
    const s = await login("k@x.com");
    assert.equal((await call("/auxiliares/portal/me", { cookie: s.cookie! })).body.needsTotpSetup, true);
    assert.equal((await call("/auxiliares/portal/sessions", { cookie: s.cookie! })).body.code, "TOTP_REQUIRED");
    const setup = await call("/auxiliares/portal/totp/setup", { cookie: s.cookie!, body: { password: PW } });
    assert.equal(setup.status, 200);
    const en = await call("/auxiliares/portal/totp/enable", { cookie: s.cookie!, body: { code: totp(setup.body.secret) } });
    assert.equal(en.status, 200);
    assert.equal(en.body.recoveryCodes.length, 10);
    const u = [...staff.users.values()][0];
    assert.ok(!JSON.stringify(u).includes(setup.body.secret), "secreto TOTP cifrado");
    assert.ok(!u.recoveryCodeHashes.includes(en.body.recoveryCodes[0]));
    assert.equal((await call("/auxiliares/portal/totp/disable", { cookie: s.cookie!, body: { password: PW, code: "000000" } })).status, 403);
    assert.equal((await login("k@x.com")).body.needsTotp, true);
    const rc = en.body.recoveryCodes[0];
    assert.equal((await login("k@x.com", PW, { code: rc })).status, 200);
    assert.equal((await login("k@x.com", PW, { code: rc })).status, 401, "código de recuperación de un solo uso");
  });

  it("cambio de correo: reautenticación, enlace al nuevo, aviso al anterior", async () => {
    await activate(await invite(doc1, "l@x.com", C1), C1);
    const s = await login("l@x.com");
    assert.equal((await call("/auxiliares/portal/email/change", { cookie: s.cookie!, body: { password: "mala-clave-12345", newEmail: "nuevo@x.com" } })).status, 401);
    assert.equal((await call("/auxiliares/portal/email/change", { cookie: s.cookie!, body: { password: PW, newEmail: "nuevo@x.com" } })).status, 200);
    await mailTo("l@x.com", "Solicitud de cambio");
    const t = tokenIn(await mailTo("nuevo@x.com", "Confirma"));
    assert.equal((await call("/auxiliares/portal/email/confirm", { body: { token: t } })).status, 200);
    await mailTo("l@x.com", "Se cambió");
    assert.equal((await login("nuevo@x.com")).status, 200);
  });

  it("foto: tipo/tamaño validados, sin EXIF, URL firmada temporal", async () => {
    const sharp = (await import("sharp")).default;
    const jpg = await sharp({ create: { width: 900, height: 600, channels: 3, background: "#888" } }).withMetadata({ exif: { IFD0: { Copyright: "SECRETO-EXIF" } } }).jpeg().toBuffer();
    const t = await invite(doc1, "m@x.com", C1);
    const bad = await call("/auxiliares/portal/activate/complete", { body: { token: t, cedula: C1, password: PW, accept: ACCEPT, profileConfirmed: true, photo: "data:image/gif;base64,R0lGODlhAQABAAAAACw=" } });
    assert.equal(bad.status, 400);
    const ok = await call("/auxiliares/portal/activate/complete", { body: { token: t, cedula: C1, password: PW, accept: ACCEPT, profileConfirmed: true, photo: `data:image/jpeg;base64,${jpg.toString("base64")}` } });
    assert.equal(ok.status, 200);
    const s = await login("m@x.com");
    const url = (await call("/auxiliares/portal/me", { cookie: s.cookie! })).body.user.photoUrl as string;
    const img = await fetch(`${base}${url}`);
    assert.equal(img.status, 200);
    const buf = Buffer.from(await img.arrayBuffer());
    const meta = await sharp(buf).metadata();
    assert.equal(meta.format, "webp");
    assert.ok(meta.width! <= 512 && !meta.exif);
    assert.ok(!buf.toString("latin1").includes("SECRETO-EXIF"));
    assert.equal((await fetch(`${base}${url.replace(/sig=[^&]+/, "sig=00")}`)).status, 404);
  });
});

describe("(k) propietario no profesional: crea auxiliares pero no firma", () => {
  it("can(): staff.manage sí, document.sign no (farmacia/lab sin firmante verificado; auxiliar nunca)", async () => {
    const fac = { kind: "facility" as const, id: "fac-1", role: "pharmacy" as const };
    const doc = { kind: "doctor" as const, id: "doc-1", role: "doctor" as const };
    assert.equal(await can(fac, "staff.manage", { chainKey: "facility:fac-1" }), true);
    assert.equal(await can(fac, "staff.manage", { chainKey: "facility:fac-2" }), false);
    assert.equal(await can(fac, "document.sign"), false);
    assert.equal(await can(doc, "document.sign"), false); // B4: only with the assigned document
    assert.equal(await can(doc, "document.sign", { chainKey: "doctor:doc-1", signerRef: "doctor:doc-1" }), true);
    assert.equal(await can(doc, "document.sign", { chainKey: "doctor:doc-1", signerRef: "doctor:doc-2" }), false);
    assert.equal(await can({ kind: "staff", id: "stf-1", membershipId: "m" }, "document.sign"), false);
    assert.equal(await can({ kind: "staff", id: "stf-1", membershipId: "m" }, "staff.manage", { chainKey: "doctor:doc-1" }), false);
  });
});

describe("(l) con AUXILIARES_ENABLED apagado nada cambia", () => {
  it("rutas del portal y de equipo no existen (404)", async () => {
    delete process.env.AUXILIARES_ENABLED;
    const app = createApp();
    const s: Server = await new Promise((r) => {
      const x = app.listen(0, "127.0.0.1", () => r(x));
    });
    const a = s.address() as { port: number };
    const b = `http://127.0.0.1:${a.port}`;
    for (const p of ["/auxiliares/portal/login", "/auxiliares/staff"]) {
      const r = await fetch(`${b}${p}`, { method: "POST", headers: { "content-type": "application/json", "x-drd-csrf": "1", authorization: `Bearer ${doc1}` }, body: "{}" });
      assert.equal(r.status, 404, p);
    }
    s.close();
    process.env.AUXILIARES_ENABLED = "1";
    void loginFailures;
  });
});
