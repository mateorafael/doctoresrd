/** Instituciones F6 contra Postgres real: anuncios, reseñas separadas y recorrido E2E por rol. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";
import { PrismaClient } from "@prisma/client";

const DB_URL = process.env.TEST_DATABASE_URL;
const rnd = (n: number) => Array.from(randomBytes(n), (b) => String(b % 10)).join("");

describe("Instituciones F6 (Postgres)", { skip: !DB_URL && "TEST_DATABASE_URL not set" }, () => {
  const db = new PrismaClient({ datasources: { db: { url: DB_URL } } });
  let docA: any, docB: any, hiddenDoc: any, tokA = "", tokB = "";
  let server: Server, base = "", admin = "";
  let audits: { rows: { action: string; after?: unknown; before?: unknown; chainKey?: string }[] };
  const PW = "Clave-Segura-2026!x";
  const mails: any[] = [];
  const call = async (path: string, o: { method?: string; body?: unknown; cookie?: string; bearer?: string; csrf?: boolean } = {}) => {
    const h: Record<string, string> = { "content-type": "application/json" };
    if (o.csrf !== false) h["x-drd-csrf"] = "1";
    if (o.cookie) h.cookie = o.cookie;
    if (o.bearer) h.authorization = `Bearer ${o.bearer}`;
    const r = await fetch(base + path, { method: o.method ?? "GET", headers: h, ...(o.body ? { body: JSON.stringify(o.body) } : {}) });
    return { status: r.status, body: (await r.json().catch(() => null)) as any, setCookie: r.headers.get("set-cookie") ?? "" };
  };
  const reg = (kind: string, over: Record<string, unknown> = {}) => ({ kind, name: `Centro ${rnd(4)}`, rnc: rnd(9), healthPermit: `SP-${rnd(5)}`, address: "Av. 27 de Febrero 100", city: "Santiago", phone: "809-555-0101", email: `inst-${rnd(8)}@ejemplo.do`, responsibleName: "Ana Pérez", password: PW, acceptTerms: true, termsVersion: "1.0", acceptPrivacy: true, privacyVersion: "1.1", ...over });
  const login = async (email: string) => {
    const r = await call("/instituciones/auth/login", { method: "POST", body: { email, password: PW } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.match(r.setCookie, /drd_inst=.*HttpOnly/i);
    return r.setCookie.split(";")[0];
  };
  const make = async (kind: string, approve = true) => {
    const b = reg(kind);
    const r = await call("/instituciones/registro", { method: "POST", body: b });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    if (approve) assert.equal((await call(`/admin/instituciones/${r.body.institution.id}/aprobar`, { method: "POST", bearer: admin })).status, 200);
    return { id: r.body.institution.id as string, email: b.email as string, cookie: await login(b.email as string) };
  };

  before(async () => {
    process.env.INSTITUCIONES_ENABLED = "1";
    process.env.INST_REGISTER_PER_HOUR = "1000"; process.env.BILLING_ENABLED = "1";
    (await import("../facturacion/db")).setFactDbForTests(db);
    const { setInstDbForTests } = await import("../instituciones/db");
    setInstDbForTests(db);
    const { setAuditRepositoryForTests } = await import("../auxiliares/audit");
    audits = setAuditRepositoryForTests() as never;
    const { signToken } = await import("../middleware/auth");
    admin = signToken({ sub: "admin-1", role: "admin" as never, email: "a@x.com" });
    const { doctors } = await import("../data/fake");
    const ok = (doctors as any[]).filter((d) => d.active !== false && !d.hidden);
    docA = ok[0]; docB = ok[1]; hiddenDoc = (doctors as any[]).find((d) => d.hidden || d.active === false);
    tokA = signToken({ sub: docA.id, role: "doctor" as never, email: "da@x.com" });
    tokB = signToken({ sub: docB.id, role: "doctor" as never, email: "db@x.com" });
    process.env.RESEND_API_KEY = "test-key"; process.env.MAIL_FROM = "DoctoresRD <no-reply@doctoresrd.com>";
    const { setMailHttpClient } = await import("../services/mail");
    setMailHttpClient({ fetch: (async (_u: string, init: RequestInit) => { mails.push(JSON.parse(String(init.body))); return new Response(JSON.stringify({ id: "m" }), { status: 200 }); }) as never });
    const { createApp } = await import("../app");
    server = await new Promise((r) => { const s = createApp().listen(0, "127.0.0.1", () => r(s)); });
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  after(async () => {
    server?.close();
    delete process.env.INSTITUCIONES_ENABLED; delete process.env.BILLING_ENABLED; (await import("../facturacion/db")).setFactDbForTests(null); delete process.env.RESEND_API_KEY; delete process.env.MAIL_FROM;
    (await import("../services/mail")).resetMailHttpClient();
    const { setInstDbForTests } = await import("../instituciones/db");
    setInstDbForTests(null);
    await db.$disconnect();
  });



  const invite = async (cookie: string, body: Record<string, unknown>) => {
    const email = `u-${rnd(8)}@ejemplo.do`;
    const r = await call("/instituciones/usuarios", { method: "POST", cookie, body: { name: "Luis Gómez", email, ...body } });
    if (r.status !== 201) return { r, email, token: "" };
    const m = mails.reverse().find((x) => (Array.isArray(x.to) ? x.to : [x.to]).includes(email)); mails.reverse();
    const token = /activar#([A-Za-z0-9_-]+)/.exec(m?.text ?? "")?.[1] ?? "";
    return { r, email, token };
  };
  const activate = async (token: string, email: string) => {
    assert.equal((await call("/instituciones/activar", { method: "POST", body: { token, password: PW } })).status, 200);
    return login(email);
  };
  const acceptAll = async (cookie: string) => {
    const l = await call("/instituciones/legal", { cookie });
    assert.equal(l.status, 200);
    for (const d of l.body.pending) assert.equal((await call("/instituciones/legal/aceptar", { method: "POST", cookie, body: { document: d.document, version: d.version, textHash: d.textHash } })).status, 200);
    return l.body.pending as any[];
  };
  const reauthOwner = (cookie: string) => call("/instituciones/auth/reauth", { method: "POST", cookie, body: { password: PW } });

  const staff = async (cookie: string, template: string) => {
    const s = await invite(cookie, { role: "staff", template });
    assert.equal(s.r.status, 201, JSON.stringify(s.r.body));
    const c = await activate(s.token, s.email);
    await acceptAll(c);
    return { id: s.r.body.user.id as string, cookie: c };
  };

  it("anuncios: alta/baja con permiso, públicos solo vigentes, aislamiento", async () => {
    const h = await make("clinica"); const o = await make("hospital"); const pend = await make("clinica", false);
    const rec = await staff(h.cookie, "recepcion");
    assert.equal((await call("/instituciones/anuncios", { method: "POST", cookie: rec.cookie, body: { title: "x", body: "y" } })).status, 403);
    assert.equal((await call("/instituciones/anuncios", { method: "POST", cookie: h.cookie, body: { title: "", body: "y" } })).status, 400);
    const a = await call("/instituciones/anuncios", { method: "POST", cookie: h.cookie, body: { title: "Jornada de vacunación", body: "Sábado 8am." } });
    assert.equal(a.status, 201);
    const exp = await call("/instituciones/anuncios", { method: "POST", cookie: h.cookie, body: { title: "Viejo", body: "z" } });
    await db.instAnnouncement.update({ where: { id: exp.body.announcement.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const pub = await call(`/instituciones/publico/institucion/${h.id}/anuncios`);
    assert.deepEqual(pub.body.announcements.map((x: any) => x.title), ["Jornada de vacunación"]);
    assert.ok(!("createdBy" in pub.body.announcements[0]));
    assert.equal((await call(`/instituciones/publico/institucion/${pend.id}/anuncios`)).status, 404);
    assert.equal((await call(`/instituciones/anuncios/${a.body.announcement.id}`, { method: "DELETE", cookie: o.cookie })).status, 404);
    assert.equal((await call(`/instituciones/anuncios/${a.body.announcement.id}`, { method: "DELETE", cookie: h.cookie, csrf: false })).status, 403);
    assert.equal((await call(`/instituciones/anuncios/${a.body.announcement.id}`, { method: "DELETE", cookie: h.cookie })).status, 200);
    assert.equal((await call(`/instituciones/publico/institucion/${h.id}/anuncios`)).body.announcements.length, 0);
  });

  it("E2E por rol: admin aprueba → dueño invita médico → médico acepta y comparte agenda → recepción ve cita → paciente reseña → admin modera", async () => {
    const { signToken } = await import("../middleware/auth");
    const { bookings } = await import("../data/fake");
    const h = await make("clinica");
    const inv = await call("/instituciones/afiliaciones", { method: "POST", cookie: h.cookie, body: { doctorId: docA.id, days: [1, 3] } });
    assert.equal(inv.status, 201, JSON.stringify(inv.body));
    const affId = inv.body.affiliation.id;
    assert.equal((await call(`/medico/instituciones/afiliaciones/${affId}/aceptar`, { method: "POST", bearer: tokA })).status, 200);
    assert.equal((await call(`/medico/instituciones/afiliaciones/${affId}/agenda`, { method: "PATCH", bearer: tokA, body: { access: "view" } })).status, 200);
    const patientId = `pat_${rnd(8)}`;
    const pt = signToken({ sub: patientId, role: "patient" as never, email: "p@x.com" });
    const other = signToken({ sub: `pat_${rnd(8)}`, role: "patient" as never, email: "q@x.com" });
    const past = new Date(Date.now() - 3 * 86_400_000).toISOString();
    bookings.push({ id: `bk_${rnd(10)}`, doctorId: docA.id, locationId: "l", slotId: "s", patientName: "Rosa", phone: "809", email: "p@x.com", status: "completed", start: past, end: past, createdAt: past, patientId } as any);
    const rec = await staff(h.cookie, "recepcion");
    const ag = await call(`/instituciones/agenda?desde=${encodeURIComponent(new Date(Date.now() - 5 * 86_400_000).toISOString())}`, { cookie: rec.cookie });
    assert.ok(ag.body.bookings.some((b: any) => b.patientName === "Rosa"));
    // reseñas separadas: solo pacientes elegibles
    const R = `/instituciones/publico/institucion/${h.id}/resenas`;
    assert.equal((await call(R, { method: "PUT", body: { rating: 5 } })).status, 401);
    assert.equal((await call(R, { method: "PUT", bearer: other, body: { rating: 5 } })).body.code, "NOT_ELIGIBLE");
    assert.equal((await call(R, { method: "PUT", bearer: pt, body: { rating: 9 } })).status, 400);
    assert.equal((await call(`${R}/puedo`, { bearer: pt })).body.eligible, true);
    assert.equal((await call(R, { method: "PUT", bearer: pt, body: { rating: 4, comment: "Buena atención" } })).status, 200);
    assert.equal((await call(R, { method: "PUT", bearer: pt, body: { rating: 5, comment: "Muy buena clínica ZQX" } })).status, 200, "edita la suya");
    let pub = await call(R);
    assert.equal(pub.body.count, 1); assert.equal(pub.body.average, 5);
    assert.ok(!JSON.stringify(pub.body).includes(patientId), "sin identificar al paciente");
    // las reseñas de la institución no se mezclan con las del médico
    const docRev = await call(`/doctors/${docA.id}/reviews`);
    assert.ok(!JSON.stringify(docRev.body ?? {}).includes("ZQX"));
    // la institución no modera; el admin sí
    const id = pub.body.reviews[0].id;
    assert.equal((await call(`/admin/instituciones/resenas/${id}/ocultar`, { method: "POST", cookie: h.cookie })).status, 401);
    assert.equal((await call(`/admin/instituciones/resenas/${id}/ocultar`, { method: "POST", bearer: admin })).status, 200);
    pub = await call(R);
    assert.equal(pub.body.count, 0);
    const ev = audits.rows.filter((x) => /^inst\.(review|announcement|agenda)/.test(String(x.action)));
    assert.ok(ev.some((x) => x.action === "inst.review.moderated"));
    assert.doesNotMatch(JSON.stringify(ev.map((x) => [x.after, x.before])), /ZQX|Rosa|@/);
  });
});
