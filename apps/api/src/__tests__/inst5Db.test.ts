/** Instituciones F5 contra Postgres real: agenda, panel, facturación sin datos clínicos y autorización ARS nominada. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";
import { PrismaClient } from "@prisma/client";

const DB_URL = process.env.TEST_DATABASE_URL;
const rnd = (n: number) => Array.from(randomBytes(n), (b) => String(b % 10)).join("");

describe("Instituciones F5 (Postgres)", { skip: !DB_URL && "TEST_DATABASE_URL not set" }, () => {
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
  const reg = (kind: string, over: Record<string, unknown> = {}) => ({ kind, name: `Centro ${rnd(4)}`, rnc: rnd(9), healthPermit: `SP-${rnd(5)}`, address: "Av. 27 de Febrero 100", city: "Santiago", phone: "809-555-0101", email: `inst-${rnd(8)}@ejemplo.do`, responsibleName: "Ana Pérez", password: PW, acceptTerms: true, termsVersion: "1.0", acceptPrivacy: true, privacyVersion: "1.2", ...over });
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

  const affiliate = (institutionId: string, doctorId: string, agendaAccess = "none") =>
    db.instAffiliation.create({ data: { id: `iaf_${rnd(12)}`, institutionId, doctorId, status: "activa", initiatedBy: "institution", days: [1], agendaAccess } });
  const staff = async (cookie: string, template: string, accept = true) => {
    const s = await invite(cookie, { role: "staff", template });
    assert.equal(s.r.status, 201, JSON.stringify(s.r.body));
    const c = await activate(s.token, s.email);
    if (accept) await acceptAll(c);
    return { id: s.r.body.user.id as string, cookie: c };
  };
  let n = 900000 + Number(rnd(4));
  const encounter = async (doctorId: string) => {
    const ent = await db.factBillingEntity.upsert({ where: { chainKey: `doctor:${doctorId}` }, create: { type: "doctor", ownerType: "doctor", ownerId: doctorId, chainKey: `doctor:${doctorId}`, name: "Dr. Prueba" }, update: {} });
    const e = await db.factEncounter.create({ data: { entityId: ent.id, number: n++, patientId: `pat_${rnd(8)}`, professionalId: doctorId, serviceDate: new Date(), type: "consulta", sourceKind: "test", sourceEntryId: `e_${rnd(10)}`, dxPrimary: "J06.9", arsId: "humano", status: "confirmado", lines: { create: [{ position: 0, kind: "consulta", description: "Consulta", quantity: 1 }] } }, include: { lines: true } });
    await db.factCharge.create({ data: { entityId: ent.id, encounterId: e.id, lineId: e.lines[0].id, position: 0, description: "Consulta", quantity: 1, mode: "ars", source: "test", arsId: "humano", unitCents: 200000, tarifaCents: 200000, coverageBp: 8000, copayCents: 40000, cubreArsCents: 160000, pacientePagaCents: 40000, requiresAuth: false, confirmedBy: doctorId } });
    return e.id;
  };

  it("agenda: solo médicos que la comparten; gestionar exige permiso del médico; panel con conteos; aislamiento", async () => {
    const h = await make("clinica"); const o = await make("hospital");
    const aff = await affiliate(h.id, docA.id);
    await affiliate(h.id, docB.id, "view");
    const { bookings } = await import("../data/fake");
    const start = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const bA = { id: `bk_${rnd(10)}`, doctorId: docA.id, locationId: "l", slotId: "s", patientName: "Paciente Uno", phone: "8095550000", email: "p@x.com", status: "confirmed", start, end: start, createdAt: start } as any;
    const bB = { ...bA, id: `bk_${rnd(10)}`, doctorId: docB.id };
    bookings.push(bA, bB);
    const rec = await staff(h.cookie, "recepcion");
    let ag = await call("/instituciones/agenda", { cookie: rec.cookie });
    assert.equal(ag.status, 200);
    assert.ok(!ag.body.bookings.some((b: any) => b.id === bA.id), "sin permiso del médico no se ve");
    assert.equal(ag.body.bookings.find((b: any) => b.id === bB.id).canManage, false);
    assert.equal((await call(`/instituciones/agenda/${bB.id}/cancelar`, { method: "POST", cookie: rec.cookie })).status, 404);
    // el médico abre su agenda; otra institución / otro médico no puede
    assert.equal((await call(`/medico/instituciones/afiliaciones/${aff.id}/agenda`, { method: "PATCH", bearer: tokB, body: { access: "manage" } })).status, 404);
    assert.equal((await call(`/medico/instituciones/afiliaciones/${aff.id}/agenda`, { method: "PATCH", bearer: tokA, body: { access: "manage" } })).status, 200);
    ag = await call("/instituciones/agenda", { cookie: rec.cookie });
    assert.equal(ag.body.bookings.find((b: any) => b.id === bA.id).canManage, true);
    assert.equal((await call("/instituciones/agenda", { cookie: o.cookie })).body.bookings.length, 0);
    assert.equal((await call(`/instituciones/agenda/${bA.id}/cancelar`, { method: "POST", cookie: o.cookie })).status, 404);
    const view = await staff(h.cookie, "cobros");
    assert.equal((await call("/instituciones/agenda", { cookie: view.cookie })).status, 403);
    assert.equal((await call(`/instituciones/agenda/${bA.id}/cancelar`, { method: "POST", cookie: rec.cookie })).status, 200);
    assert.equal(bookings.find((b: any) => b.id === bA.id)!.status, "cancelled");
    const p = await call("/instituciones/panel", { cookie: h.cookie });
    assert.equal(p.status, 200); assert.equal(p.body.medicosActivos, 2);
    assert.doesNotMatch(JSON.stringify(p.body), /Paciente/);
    assert.equal((await call("/instituciones/panel", { cookie: rec.cookie })).status, 403);
  });

  it("facturación: la institución ve montos/estados/glosas, nunca CIE-10; autorización nominada, alcance y revocación inmediata", async () => {
    const h = await make("clinica"); const o = await make("hospital");
    await affiliate(h.id, docA.id); await affiliate(o.id, docA.id);
    assert.equal((await call("/instituciones/facturacion/activar", { method: "POST", cookie: h.cookie })).status, 201);
    const e1 = await encounter(docA.id); const eOther = await encounter(docA.id);
    assert.equal((await call(`/medico/instituciones/encuentros/${e1}/institucion`, { method: "PUT", bearer: tokB, body: { institutionId: h.id } })).status, 404, "encuentro ajeno");
    assert.equal((await call(`/medico/instituciones/encuentros/${e1}/institucion`, { method: "PUT", bearer: tokA, body: { institutionId: h.id } })).status, 200);
    assert.equal((await call(`/medico/instituciones/encuentros/${eOther}/institucion`, { method: "PUT", bearer: tokA, body: { institutionId: o.id } })).status, 200);
    const fac = await staff(h.cookie, "cobros");
    const noConf = await staff(h.cookie, "cobros", false);
    const other = await staff(h.cookie, "cobros");
    const oFac = await staff(o.cookie, "cobros");
    const list = await call("/instituciones/facturacion/encuentros", { cookie: fac.cookie });
    assert.equal(list.status, 200);
    assert.deepEqual(list.body.encounters.map((x: any) => x.id), [e1]);
    assert.doesNotMatch(JSON.stringify(list.body), /J06|dx|patient/i);
    assert.equal(list.body.encounters[0].canClaim, false);
    // sin autorización: denegado
    const rc = `/instituciones/facturacion/encuentros/${e1}/reclamacion`;
    assert.equal((await call(rc, { cookie: fac.cookie })).body.code, "CLAIM_NOT_AUTHORIZED");
    // el médico ve el texto vigente; no puede seleccionar a quien no aceptó confidencialidad
    const g = await call(`/medico/instituciones/${h.id}/reclamaciones`, { bearer: tokA });
    assert.equal(g.status, 200);
    assert.match(g.body.authorization.text, /reclamaciones/i);
    assert.equal(g.body.staff.find((s: any) => s.id === noConf.id).selectable, false);
    const grant = (id: string, inst = h.id, over: Record<string, unknown> = {}) => call(`/medico/instituciones/${inst}/reclamaciones/autorizaciones`, { method: "POST", bearer: tokA, body: { instUserId: id, accept: true, version: g.body.authorization.version, textHash: g.body.authorization.textHash, ...over } });
    assert.equal((await grant(noConf.id)).body.code, "STAFF_NOT_ELIGIBLE");
    assert.equal((await grant(fac.id, h.id, { textHash: "x" })).status, 400);
    assert.equal((await grant(oFac.id)).status, 404, "personal de otra institución");
    assert.equal((await call(`/medico/instituciones/${h.id}/reclamaciones`, { bearer: tokB })).status, 404, "médico no afiliado");
    const gr = await grant(fac.id); assert.equal(gr.status, 201);
    const row = await db.instClaimGrant.findUnique({ where: { id: gr.body.grant.id } });
    assert.ok(row!.ipHash && row!.termsHash === g.body.authorization.textHash && row!.termsVersion === "1.0");
    // autorizado: solo ese médico y esa institución
    const ok = await call(rc, { cookie: fac.cookie });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.match(JSON.stringify(ok.body), /J06\.9/);
    const gen = await call(rc, { method: "POST", cookie: fac.cookie });
    // pasa el control de acceso y llega al motor de reclamaciones existente (sin e-CF aceptado → 409 del motor)
    assert.equal(gen.status, 409); assert.equal(gen.body.code, "BAD_REQUEST");
    assert.equal((await call(rc, { method: "POST", cookie: other.cookie })).status, 403);
    assert.ok(list.body.encounters[0].totals.cubreArsCents === 160000);
    assert.equal((await call(rc, { cookie: other.cookie })).status, 403);
    assert.equal((await call(`/instituciones/facturacion/encuentros/${eOther}/reclamacion`, { cookie: fac.cookie })).status, 404);
    assert.equal((await call(`/instituciones/facturacion/encuentros/${e1}/reclamacion`, { cookie: oFac.cookie })).status, 404);
    // revocar corta en la siguiente solicitud
    assert.equal((await call(`/medico/instituciones/${h.id}/reclamaciones/autorizaciones/${gr.body.grant.id}/revocar`, { method: "POST", bearer: tokA })).status, 200);
    assert.equal((await call(rc, { cookie: fac.cookie })).status, 403);
    await grant(fac.id); await grant(other.id);
    assert.equal((await call(rc, { cookie: other.cookie })).status, 200);
    const all = await call(`/medico/instituciones/${h.id}/reclamaciones/autorizaciones/todas/revocar`, { method: "POST", bearer: tokA });
    assert.equal(all.body.revoked, 2);
    assert.equal((await call(rc, { cookie: fac.cookie })).status, 403);
    assert.equal((await call(rc, { cookie: other.cookie })).status, 403);
    // bitácora: solo IDs
    const ev = audits.rows.filter((x) => /^inst\.claim/.test(String(x.action)));
    for (const a of ["inst.claim_grant.granted", "inst.claim_grant.revoked", "inst.claim.viewed"]) assert.ok(ev.some((x) => x.action === a), a);
    assert.doesNotMatch(JSON.stringify(ev.map((x) => [x.after, x.before])), /J06|@|Luis/);
  });
});
