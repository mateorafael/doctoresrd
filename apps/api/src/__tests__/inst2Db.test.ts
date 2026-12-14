/** Instituciones F2 contra Postgres real: afiliaciones bidireccionales, transiciones, aislamiento y "Atiende en:". */
import { LEGAL_VERSION } from "@doctoresrd/shared";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";
import { PrismaClient } from "@prisma/client";

const DB_URL = process.env.TEST_DATABASE_URL;
const rnd = (n: number) => Array.from(randomBytes(n), (b) => String(b % 10)).join("");

describe("Instituciones F2 (Postgres)", { skip: !DB_URL && "TEST_DATABASE_URL not set" }, () => {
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


  it("institución invita → médico acepta; detalles validados contra sus propias sedes; aparece en 'Atiende en:'", async () => {
    const h = await make("hospital");
    const site = await call("/instituciones/sedes", { method: "POST", cookie: h.cookie, body: { name: "Sede Norte", address: "Calle 1", city: "Santiago" } });
    assert.equal(site.status, 201, JSON.stringify(site.body));
    const siteId = site.body.site?.id ?? site.body.id;
    const s = await call(`/instituciones/medicos/buscar?nombre=${encodeURIComponent(docA.name.slice(0, 6))}`, { cookie: h.cookie });
    assert.equal(s.status, 200);
    assert.ok(s.body.doctors.some((d: any) => d.id === docA.id));
    assert.ok(!JSON.stringify(s.body).includes("email"));
    const bad = await call("/instituciones/afiliaciones", { method: "POST", cookie: h.cookie, body: { doctorId: docA.id, days: [9] } });
    assert.equal(bad.status, 400);
    const inv = await call("/instituciones/afiliaciones", { method: "POST", cookie: h.cookie, body: { doctorId: docA.id, siteId, days: [1, 3], startTime: "08:00", endTime: "12:00", office: "204" } });
    assert.equal(inv.status, 201, JSON.stringify(inv.body));
    const id = inv.body.affiliation.id;
    assert.equal(inv.body.affiliation.status, "pendiente_medico");
    assert.equal((await call("/instituciones/afiliaciones", { method: "POST", cookie: h.cookie, body: { doctorId: docA.id } })).status, 409);
    // la institución no puede aceptar su propia invitación
    assert.equal((await call(`/instituciones/afiliaciones/${id}/aceptar`, { method: "POST", cookie: h.cookie })).status, 409);
    // otro médico no la ve ni la acepta
    assert.equal((await call(`/medico/instituciones/afiliaciones/${id}/aceptar`, { method: "POST", bearer: tokB })).status, 404);
    const pub0 = await call(`/instituciones/publico/medico/${docA.id}`);
    assert.ok(!pub0.body.atiendeEn.some((x: any) => x.institutionId === h.id));
    const acc = await call(`/medico/instituciones/afiliaciones/${id}/aceptar`, { method: "POST", bearer: tokA });
    assert.equal(acc.status, 200);
    assert.equal(acc.body.affiliation.status, "activa");
    const pub = await call(`/instituciones/publico/medico/${docA.id}`);
    const e = pub.body.atiendeEn.find((x: any) => x.institutionId === h.id);
    assert.equal(e.site.name, "Sede Norte");
    assert.deepEqual(e.days, [1, 3]);
    const pi = await call(`/instituciones/publico/institucion/${h.id}`);
    assert.equal(pi.status, 200);
    assert.ok(pi.body.institution.doctors.some((d: any) => d.id === docA.id));
    assert.ok(!/"rnc"|"email"|healthPermit|responsibleName|termsHash/i.test(JSON.stringify(pi.body)), "perfil público sin datos de cuenta");
    const hist = await call(`/instituciones/afiliaciones/${id}/historial`, { cookie: h.cookie });
    assert.deepEqual(hist.body.events.map((x: any) => x.action), ["invited", "accepted"]);
    const ev = audits.rows.filter((r) => r.chainKey === `institution:${h.id}` && /affiliation/.test(r.action));
    assert.ok(ev.length >= 2);
    for (const r of ev) assert.ok(!/@|Santiago|Sede Norte/.test(JSON.stringify(r.after ?? {})), "auditoría solo con IDs");
    // terminar por el médico → desaparece del perfil; se puede volver a invitar
    assert.equal((await call(`/medico/instituciones/afiliaciones/${id}/terminar`, { method: "POST", bearer: tokA })).body.affiliation.status, "terminada");
    assert.ok(!(await call(`/instituciones/publico/medico/${docA.id}`)).body.atiendeEn.some((x: any) => x.institutionId === h.id));
    assert.equal((await call(`/instituciones/afiliaciones/${id}/terminar`, { method: "POST", cookie: h.cookie })).status, 409);
    assert.equal((await call("/instituciones/afiliaciones", { method: "POST", cookie: h.cookie, body: { doctorId: docA.id } })).status, 201);
  });

  it("médico solicita → institución rechaza o acepta; aislamiento entre instituciones", async () => {
    const h1 = await make("clinica");
    const h2 = await make("clinica");
    const pending = await make("clinica", false);
    const b = await call(`/medico/instituciones/buscar?q=${encodeURIComponent(pending.email ? "Centro" : "")}`, { bearer: tokB });
    assert.ok(!b.body.institutions.some((i: any) => i.id === pending.id), "no aprobadas no aparecen");
    assert.equal((await call("/medico/instituciones/afiliaciones", { method: "POST", bearer: tokB, body: { institutionId: pending.id } })).status, 404);
    const rq = await call("/medico/instituciones/afiliaciones", { method: "POST", bearer: tokB, body: { institutionId: h1.id } });
    assert.equal(rq.status, 201);
    const id = rq.body.affiliation.id;
    assert.equal((await call(`/medico/instituciones/afiliaciones/${id}/aceptar`, { method: "POST", bearer: tokB })).status, 409, "el médico no acepta su propia solicitud");
    // otra institución: ni ve, ni acepta, ni edita, ni lee historial
    assert.ok(!(await call("/instituciones/afiliaciones", { cookie: h2.cookie })).body.affiliations.some((a: any) => a.id === id));
    assert.equal((await call(`/instituciones/afiliaciones/${id}/aceptar`, { method: "POST", cookie: h2.cookie })).status, 404);
    assert.equal((await call(`/instituciones/afiliaciones/${id}`, { method: "PATCH", cookie: h2.cookie, body: { office: "1" } })).status, 404);
    assert.equal((await call(`/instituciones/afiliaciones/${id}/historial`, { cookie: h2.cookie })).status, 404);
    // sede de otra institución no se acepta
    const s2 = await call("/instituciones/sedes", { method: "POST", cookie: h2.cookie, body: { name: "Sede X", address: "C", city: "Moca" } });
    assert.equal((await call(`/instituciones/afiliaciones/${id}`, { method: "PATCH", cookie: h1.cookie, body: { siteId: s2.body.site?.id ?? s2.body.id } })).status, 400);
    assert.equal((await call(`/instituciones/afiliaciones/${id}`, { method: "PATCH", cookie: h1.cookie, body: { departmentId: "x" } })).status, 400, "clínica sin departamentos");
    assert.equal((await call(`/instituciones/afiliaciones/${id}`, { method: "PATCH", cookie: h1.cookie, body: { startTime: "14:00", endTime: "09:00" } })).status, 400);
    assert.equal((await call(`/instituciones/afiliaciones/${id}/rechazar`, { method: "POST", cookie: h1.cookie })).body.affiliation.status, "rechazada");
    assert.equal((await call(`/instituciones/afiliaciones/${id}/aceptar`, { method: "POST", cookie: h1.cookie })).status, 409);
    const rq2 = await call("/medico/instituciones/afiliaciones", { method: "POST", bearer: tokB, body: { institutionId: h1.id } });
    assert.equal((await call(`/instituciones/afiliaciones/${rq2.body.affiliation.id}/aceptar`, { method: "POST", cookie: h1.cookie })).body.affiliation.status, "activa");
    const mine = await call("/medico/instituciones/afiliaciones", { bearer: tokB });
    assert.ok(mine.body.affiliations.every((a: any) => a.doctorId === docB.id));
    assert.ok(!(await call("/medico/instituciones/afiliaciones", { bearer: tokA })).body.affiliations.some((a: any) => a.institutionId === h1.id && a.doctorId === docB.id));
  });

  it("requiere sesión, CSRF, verificación y permiso; médico no listado no se invita", async () => {
    const h = await make("clinica");
    assert.equal((await call("/instituciones/afiliaciones")).status, 401);
    assert.equal((await call("/medico/instituciones/afiliaciones")).status, 401);
    assert.equal((await call("/medico/instituciones/afiliaciones", { method: "POST", bearer: tokA, csrf: false, body: { institutionId: h.id } })).status, 403);
    assert.equal((await call("/instituciones/afiliaciones", { method: "POST", cookie: h.cookie, csrf: false, body: { doctorId: docA.id } })).status, 403);
    assert.equal((await call("/medico/instituciones/afiliaciones", { cookie: h.cookie })).status, 401, "cookie de institución no sirve como médico");
    if (hiddenDoc) assert.equal((await call("/instituciones/afiliaciones", { method: "POST", cookie: h.cookie, body: { doctorId: hiddenDoc.id } })).status, 400);
    const p = await make("clinica", false);
    assert.equal((await call("/instituciones/afiliaciones", { cookie: p.cookie })).status, 403, "institución no verificada");
    assert.equal((await call(`/instituciones/publico/institucion/${p.id}`)).status, 404, "no aprobada no es pública");
  });
});
