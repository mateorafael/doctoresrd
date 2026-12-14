/** Instituciones F1 contra Postgres real: registro, verificación, sesión, sedes/departamentos y aislamiento entre instituciones. */
import { LEGAL_VERSION } from "@doctoresrd/shared";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";
import { PrismaClient } from "@prisma/client";

const DB_URL = process.env.TEST_DATABASE_URL;
const rnd = (n: number) => Array.from(randomBytes(n), (b) => String(b % 10)).join("");

describe("Instituciones F1 (Postgres)", { skip: !DB_URL && "TEST_DATABASE_URL not set" }, () => {
  const db = new PrismaClient({ datasources: { db: { url: DB_URL } } });
  let server: Server, base = "", admin = "";
  let audits: { rows: { action: string; after?: unknown; before?: unknown; chainKey?: string }[] };
  const PW = "Clave-Segura-2026!x";
  const call = async (path: string, o: { method?: string; body?: unknown; cookie?: string; bearer?: string; csrf?: boolean } = {}) => {
    const h: Record<string, string> = { "content-type": "application/json" };
    if (o.csrf !== false) h["x-drd-csrf"] = "1";
    if (o.cookie) h.cookie = o.cookie;
    if (o.bearer) h.authorization = `Bearer ${o.bearer}`;
    const r = await fetch(base + path, { method: o.method ?? "GET", headers: h, ...(o.body ? { body: JSON.stringify(o.body) } : {}) });
    return { status: r.status, body: (await r.json().catch(() => null)) as any, setCookie: r.headers.get("set-cookie") ?? "" };
  };
  const reg = (kind: string, over: Record<string, unknown> = {}) => ({ kind, name: `Centro ${rnd(4)}`, rnc: rnd(9), healthPermit: `SP-${rnd(5)}`, address: "Av. 27 de Febrero 100", city: "Santiago", phone: "809-555-0101", email: `inst-${rnd(8)}@ejemplo.do`, responsibleName: "Ana Pérez", password: PW, acceptTerms: true, termsVersion: "1.0", acceptPrivacy: true, privacyVersion: LEGAL_VERSION, ...over });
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
    const { createApp } = await import("../app");
    server = await new Promise((r) => { const s = createApp().listen(0, "127.0.0.1", () => r(s)); });
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  after(async () => {
    server?.close();
    delete process.env.INSTITUCIONES_ENABLED;
    const { setInstDbForTests } = await import("../instituciones/db");
    setInstDbForTests(null);
    await db.$disconnect();
  });

  it("registro: valida RNC 9/11, términos v1.0 + privacidad obligatorios, guarda versión y hash, sin contraseña en claro", async () => {
    assert.equal((await call("/instituciones/registro", { method: "POST", body: reg("clinica", { rnc: "1234" }) })).status, 400);
    const noTerms = await call("/instituciones/registro", { method: "POST", body: reg("clinica", { acceptTerms: false }) });
    assert.equal(noTerms.body.code, "TERMS_REQUIRED");
    assert.equal((await call("/instituciones/registro", { method: "POST", body: reg("clinica", { termsVersion: "0.9" }) })).body.code, "TERMS_REQUIRED");
    assert.equal((await call("/instituciones/registro", { method: "POST", body: reg("clinica", { acceptPrivacy: false }) })).body.code, "TERMS_REQUIRED");
    const b = reg("clinica", { rnc: rnd(11) });
    const r = await call("/instituciones/registro", { method: "POST", body: b });
    assert.equal(r.status, 201);
    const i = await db.instInstitution.findUnique({ where: { id: r.body.institution.id }, include: { users: true, sites: true } });
    assert.equal(i!.status, "pendiente");
    assert.equal(i!.termsVersion, "1.0");
    const { INST_TERMS_HASH } = await import("../instituciones/legal");
    assert.equal(i!.termsHash, INST_TERMS_HASH);
    assert.equal(i!.users[0].role, "owner");
    assert.notEqual(i!.users[0].passwordHash, PW);
    assert.equal(i!.sites.length, 1);
    assert.equal((await call("/instituciones/registro", { method: "POST", body: { ...reg("clinica"), rnc: b.rnc } })).body.code, "DUPLICATE");
    const ev = audits.rows.find((e) => e.action === "inst.registered");
    assert.ok(ev && !JSON.stringify(ev).includes(String(b.name)) && !JSON.stringify(ev).includes(String(b.email)), "auditoría solo con IDs");
  });

  it("pendiente: puede entrar pero no editar; rechazo revoca sesión y bloquea login", async () => {
    const p = await make("clinica", false);
    assert.equal((await call("/instituciones/auth/me", { cookie: p.cookie })).body.institution.status, "pendiente");
    assert.equal((await call("/instituciones/perfil", { method: "PATCH", cookie: p.cookie, body: { city: "La Vega" } })).body.code, "NOT_VERIFIED");
    const q = await call("/admin/instituciones", { bearer: admin });
    assert.ok(q.body.institutions.some((x: any) => x.id === p.id));
    assert.ok(q.body.institutions.every((x: any) => !("termsHash" in x) && !("ipHash" in x)));
    assert.equal((await call(`/admin/instituciones/${p.id}/rechazar`, { method: "POST", bearer: admin, body: { reason: "Permiso sanitario vencido" } })).status, 200);
    assert.equal((await call("/instituciones/auth/me", { cookie: p.cookie })).status, 401);
    assert.equal((await call("/instituciones/auth/login", { method: "POST", body: { email: p.email, password: PW } })).status, 401);
    const ev = audits.rows.filter((e) => e.action === "inst.rejected");
    assert.ok(!JSON.stringify(ev).includes("vencido"), "el motivo no va a la bitácora");
    const doc = (await import("../middleware/auth")).signToken({ sub: "d1", role: "doctor", email: "d@x.com" });
    assert.equal((await call("/admin/instituciones", { bearer: doc })).status, 403);
  });

  it("aprobada: sedes múltiples; departamentos solo en hospitales; CSRF; login inválido genérico", async () => {
    const c = await make("clinica"), h = await make("hospital");
    assert.equal((await call("/instituciones/sedes", { method: "POST", cookie: c.cookie, body: { name: "Sede Norte", address: "Calle 1", city: "Santiago" } })).status, 201);
    assert.equal((await call("/instituciones/sedes", { method: "POST", cookie: c.cookie, csrf: false, body: { name: "X", address: "Y", city: "Z" } })).status, 403);
    assert.equal((await call("/instituciones/departamentos", { method: "POST", cookie: c.cookie, body: { name: "Cirugía" } })).body.code, "NOT_HOSPITAL");
    const { SPECIALTY_CATALOG } = await import("@doctoresrd/shared");
    const d = await call("/instituciones/departamentos", { method: "POST", cookie: h.cookie, body: { name: "Medicina Interna", specialtyIds: [SPECIALTY_CATALOG[0].id] } });
    assert.equal(d.status, 201);
    assert.equal((await call("/instituciones/departamentos", { method: "POST", cookie: h.cookie, body: { name: "X", specialtyIds: ["no-existe"] } })).status, 400);
    const perfil = await call("/instituciones/perfil", { cookie: c.cookie });
    assert.equal(perfil.body.institution.sites.length, 2);
    assert.ok(!("termsHash" in perfil.body.institution));
    const bad = await call("/instituciones/auth/login", { method: "POST", body: { email: c.email, password: "mala" } });
    const none = await call("/instituciones/auth/login", { method: "POST", body: { email: "nadie@x.do", password: "mala" } });
    assert.deepEqual([bad.status, bad.body.code, bad.body.error?.message], [none.status, none.body.code, none.body.error?.message]);
  });

  it("aislamiento: una institución no puede tocar sedes/departamentos de otra; cookies de doctor no sirven", async () => {
    const a = await make("hospital"), b = await make("hospital");
    const site = await db.instSite.findFirst({ where: { institutionId: b.id } });
    assert.equal((await call(`/instituciones/sedes/${site!.id}`, { method: "DELETE", cookie: a.cookie })).status, 404);
    assert.equal((await db.instSite.findUnique({ where: { id: site!.id } }))!.active, true);
    const dep = await call("/instituciones/departamentos", { method: "POST", cookie: b.cookie, body: { name: "Pediatría" } });
    assert.equal((await call(`/instituciones/departamentos/${dep.body.department.id}`, { method: "DELETE", cookie: a.cookie })).status, 404);
    assert.equal((await call("/instituciones/perfil", { cookie: a.cookie })).body.institution.id, a.id);
    const doc = (await import("../middleware/auth")).signToken({ sub: "d1", role: "doctor", email: "d@x.com" });
    assert.equal((await call("/instituciones/perfil", { bearer: doc })).status, 401);
    assert.equal((await call("/instituciones/perfil", { cookie: "drd_inst=forjado.x.y" })).status, 401);
    // logout revoca
    assert.equal((await call("/instituciones/auth/logout", { method: "POST", cookie: a.cookie })).status, 200);
    assert.equal((await call("/instituciones/perfil", { cookie: a.cookie })).status, 401);
  });
});
