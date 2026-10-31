/** Instituciones F4 contra Postgres real: administradores, auxiliares, confidencialidad y aislamiento. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";
import { PrismaClient } from "@prisma/client";

const DB_URL = process.env.TEST_DATABASE_URL;
const rnd = (n: number) => Array.from(randomBytes(n), (b) => String(b % 10)).join("");

describe("Instituciones F4 (Postgres)", { skip: !DB_URL && "TEST_DATABASE_URL not set" }, () => {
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
    process.env.INST_REGISTER_PER_HOUR = "1000";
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
    delete process.env.INSTITUCIONES_ENABLED; delete process.env.RESEND_API_KEY; delete process.env.MAIL_FROM;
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

  it("dueño invita administrador (re-auth), activación con token de un solo uso; admin gestiona auxiliares sin escalar", async () => {
    const h = await make("clinica");
    const noReauth = await invite(h.cookie, { role: "admin", permissions: ["inst.profile.edit"] });
    assert.equal(noReauth.r.status, 403);
    assert.equal(noReauth.r.body.code, "REAUTH_REQUIRED");
    assert.equal((await reauthOwner(h.cookie)).status, 200);
    const a = await invite(h.cookie, { role: "admin", permissions: ["inst.profile.edit", "inst.agenda.view"] });
    assert.equal(a.r.status, 201, JSON.stringify(a.r.body));
    assert.ok(a.token.length > 20);
    assert.equal((await call("/instituciones/activar", { method: "POST", body: { token: a.token, password: "corta" } })).status, 400);
    const ac = await activate(a.token, a.email);
    assert.equal((await call("/instituciones/activar", { method: "POST", body: { token: a.token, password: PW } })).status, 400, "token de un solo uso");
    // documentos pendientes bloquean todo permiso
    const blocked = await call("/instituciones/usuarios", { cookie: ac });
    assert.equal(blocked.status, 403); assert.equal(blocked.body.code, "LEGAL_PENDING");
    const docs = await acceptAll(ac);
    assert.ok(docs.some((d) => d.document === "confidencialidad" && /Acuerdo de Confidencialidad/.test(d.text) && d.version === "1.0"));
    const stale = await call("/instituciones/legal/aceptar", { method: "POST", cookie: ac, body: { document: "confidencialidad", version: "1.0", textHash: "x" } });
    assert.equal(stale.status, 400);
    // admin no puede crear administradores ni otorgar permisos que no tiene
    assert.equal((await invite(ac, { role: "admin", permissions: [] })).r.status, 403);
    assert.equal((await invite(ac, { role: "staff", permissions: ["inst.billing.view"] })).r.status, 403);
    assert.equal((await invite(ac, { role: "staff", permissions: ["inst.agenda.manage"] })).r.status, 403);
    assert.equal((await invite(ac, { role: "staff", permissions: ["inst.users.manage"] })).r.status, 400);
    const s = await invite(ac, { role: "staff", permissions: ["inst.agenda.view"] });
    assert.equal(s.r.status, 201);
    const sc = await activate(s.token, s.email);
    // auxiliar sin aceptar: bloqueado; tras aceptar, solo su permiso
    assert.equal((await call("/instituciones/perfil-publico", { method: "PATCH", cookie: sc, body: { description: "x" } })).body.code, "LEGAL_PENDING");
    await acceptAll(sc);
    assert.equal((await call("/instituciones/perfil-publico", { method: "PATCH", cookie: sc, body: { description: "x" } })).status, 403);
    assert.equal((await call("/instituciones/usuarios", { cookie: sc })).status, 403);
    assert.equal((await call("/instituciones/perfil-publico", { method: "PATCH", cookie: ac, body: { description: "Hola" } })).status, 200);
    // lista con estado de confidencialidad
    const list = await call("/instituciones/usuarios", { cookie: ac });
    const row = list.body.users.find((u: any) => u.email === s.email);
    assert.equal(row.confidentialityAccepted, true);
    assert.ok(!("passwordHash" in row) && !("inviteTokenHash" in row));
    // admin no puede editar a otro admin ni a sí mismo; dueño sí
    const me = list.body.users.find((u: any) => u.email === a.email);
    assert.equal((await call(`/instituciones/usuarios/${me.id}`, { method: "PATCH", cookie: ac, body: { permissions: [] } })).status, 403);
    assert.equal((await call(`/instituciones/usuarios/${me.id}`, { method: "PATCH", cookie: h.cookie, body: { permissions: ["inst.agenda.view"] } })).status, 200);
    // el cambio de permisos invalida la sesión del admin
    assert.equal((await call("/instituciones/usuarios", { cookie: ac })).status, 401);
    // bitácora solo con IDs y permisos, sin correos ni nombres
    const ev = audits.rows.filter((x) => String(x.action).startsWith("inst.user."));
    assert.ok(ev.some((x) => x.action === "inst.user.invited") && ev.some((x) => x.action === "inst.user.legal_accepted") && ev.some((x) => x.action === "inst.user.permissions_changed"));
    assert.doesNotMatch(JSON.stringify(ev.map((x) => [x.after, x.before])), /@|Luis|Gómez/);
  });

  it("revocar corta el acceso en la siguiente solicitud; aislamiento entre instituciones", async () => {
    const h = await make("clinica");
    const o = await make("hospital");
    const s = await invite(h.cookie, { role: "staff", template: "recepcion" });
    assert.equal(s.r.status, 201);
    assert.deepEqual(s.r.body.user.permissions, ["inst.agenda.manage", "inst.agenda.view"]);
    const sc = await activate(s.token, s.email);
    await acceptAll(sc);
    assert.equal((await call("/instituciones/legal", { cookie: sc })).body.pending.length, 0);
    const id = s.r.body.user.id;
    // otra institución no ve ni toca al usuario
    assert.equal((await call(`/instituciones/usuarios/${id}/revocar`, { method: "POST", cookie: o.cookie })).status, 404);
    assert.equal((await call(`/instituciones/usuarios/${id}`, { method: "PATCH", cookie: o.cookie, body: { permissions: [] } })).status, 404);
    assert.ok(!(await call("/instituciones/usuarios", { cookie: o.cookie })).body.users.some((u: any) => u.id === id));
    // sin CSRF
    assert.equal((await call(`/instituciones/usuarios/${id}/revocar`, { method: "POST", cookie: h.cookie, csrf: false })).status, 403);
    assert.equal((await call(`/instituciones/usuarios/${id}/revocar`, { method: "POST", cookie: h.cookie })).status, 200);
    assert.equal((await call("/instituciones/legal", { cookie: sc })).status, 401);
    const re = await call("/instituciones/auth/login", { method: "POST", body: { email: s.email, password: PW } });
    assert.notEqual(re.status, 200);
    // el dueño no se puede revocar
    const owner = (await call("/instituciones/usuarios", { cookie: h.cookie })).body.users.find((u: any) => u.role === "owner");
    assert.equal((await call(`/instituciones/usuarios/${owner.id}/revocar`, { method: "POST", cookie: h.cookie })).status, 404);
    // invitación vencida
    const v = await invite(h.cookie, { role: "staff", template: "cobros" });
    await db.instUser.update({ where: { id: v.r.body.user.id }, data: { inviteExpiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await call("/instituciones/activar", { method: "POST", body: { token: v.token, password: PW } })).status, 400);
  });
});
