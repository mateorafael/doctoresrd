/** Instituciones F3 contra Postgres real: perfil público, búsqueda y aislamiento. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";
import { PrismaClient } from "@prisma/client";

const DB_URL = process.env.TEST_DATABASE_URL;
const rnd = (n: number) => Array.from(randomBytes(n), (b) => String(b % 10)).join("");

describe("Instituciones F3 (Postgres)", { skip: !DB_URL && "TEST_DATABASE_URL not set" }, () => {
  const db = new PrismaClient({ datasources: { db: { url: DB_URL } } });
  let docA: any, docB: any, hiddenDoc: any, tokA = "", tokB = "";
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



  it("perfil público: valida y guarda horario, fotos https, servicios y ARS; sedes con mapa; médicos con departamento", async () => {
    const h = await make("hospital");
    const P = (b: unknown, cookie = h.cookie) => call("/instituciones/perfil-publico", { method: "PATCH", cookie, body: b });
    assert.equal((await P({ photos: ["http://x.com/a.jpg"] })).status, 400);
    assert.equal((await P({ photos: ["javascript:alert(1)"] })).status, 400);
    assert.equal((await P({ services: ["spa"] })).status, 400);
    assert.equal((await P({ hours: { "1": { open: "18:00", close: "08:00" } } })).status, 400);
    assert.equal((await P({ hours: { "9": { open: "08:00", close: "10:00" } } })).status, 400);
    const ok = await P({ description: "Atención <b>integral</b>", hours: { "1": { open: "08:00", close: "17:00" } }, photos: ["https://cdn.ejemplo.do/f.jpg"], services: ["emergencia", "laboratorio"], insurers: ["ARS Uno", "ARS Uno", "Otra ARS"] });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const site = await call("/instituciones/sedes", { method: "POST", cookie: h.cookie, body: { name: "Principal", address: "Calle 2", city: "La Vega" } });
    const siteId = site.body.site?.id ?? site.body.id;
    assert.equal((await call(`/instituciones/sedes/${siteId}/ubicacion`, { method: "PATCH", cookie: h.cookie, body: { lat: 40, lng: -3 } })).status, 400);
    assert.equal((await call(`/instituciones/sedes/${siteId}/ubicacion`, { method: "PATCH", cookie: h.cookie, body: { lat: 19.22, lng: -70.53 } })).status, 200);
    const dep = await call("/instituciones/departamentos", { method: "POST", cookie: h.cookie, body: { name: "Cardiología" } });
    const depId = dep.body.department?.id ?? dep.body.id;
    const inv = await call("/instituciones/afiliaciones", { method: "POST", cookie: h.cookie, body: { doctorId: docA.id, departmentId: depId } });
    assert.equal(inv.status, 201, JSON.stringify(inv.body));
    await call(`/medico/instituciones/afiliaciones/${inv.body.affiliation.id}/aceptar`, { method: "POST", bearer: tokA });
    const pub = (await call(`/instituciones/publico/institucion/${h.id}`)).body.institution;
    assert.ok(!pub.description.includes("<b>"), "texto saneado");
    assert.deepEqual(pub.insurers, ["ARS Uno", "Otra ARS"]);
    assert.deepEqual(pub.services, ["emergencia", "laboratorio"]);
    assert.equal(pub.sites.find((s: any) => s.id === siteId).lat, 19.22);
    assert.equal(pub.doctors[0].departmentName, "Cardiología");
    assert.ok(!/"rnc"|"email"|healthPermit|responsibleName|termsHash/.test(JSON.stringify(pub)));
    // búsqueda: nombre, ciudad (de la institución o de sus sedes), ARS, servicio, tipo
    const S = async (qs: string) => (await call(`/instituciones/publico/buscar?${qs}`)).body.institutions.map((x: any) => x.id) as string[];
    assert.ok((await S("ciudad=la%20vega")).includes(h.id));
    assert.ok((await S("ars=otra")).includes(h.id));
    assert.ok((await S("servicio=emergencia&tipo=hospital")).includes(h.id));
    assert.ok(!(await S("servicio=farmacia")).includes(h.id));
    assert.ok(!(await S("tipo=clinica")).includes(h.id));
    assert.equal((await call("/instituciones/publico/buscar?servicio=spa")).status, 400);
  });

  it("aislamiento y permisos: otra institución no cambia ubicación ajena; no aprobadas no salen en búsqueda", async () => {
    const a = await make("clinica"), b = await make("clinica"), p = await make("clinica", false);
    const site = await call("/instituciones/sedes", { method: "POST", cookie: a.cookie, body: { name: "S", address: "C", city: "Moca" } });
    const siteId = site.body.site?.id ?? site.body.id;
    assert.equal((await call(`/instituciones/sedes/${siteId}/ubicacion`, { method: "PATCH", cookie: b.cookie, body: { lat: 19.4, lng: -70.5 } })).status, 404);
    assert.equal((await call("/instituciones/perfil-publico", { method: "PATCH", body: { services: [] } })).status, 401);
    assert.equal((await call("/instituciones/perfil-publico", { method: "PATCH", cookie: a.cookie, csrf: false, body: { services: [] } })).status, 403);
    assert.equal((await call("/instituciones/perfil-publico", { method: "PATCH", cookie: p.cookie, body: { services: [] } })).status, 403);
    const all = (await call("/instituciones/publico/buscar")).body.institutions.map((x: any) => x.id);
    assert.ok(!all.includes(p.id));
  });
});
