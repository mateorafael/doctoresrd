/**
 * Free plan (services/freeMode.ts): "Gratis para Doctores, Laboratorios y Farmacias
 * hasta previo aviso". Everyone counts as having an active plan; access only needs
 * the admin's verification. No checkouts while free. Billing stays behind the flag.
 */
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import { registerDoctorUser } from "../data/authStore";
import { getDoctor, isPubliclyListed } from "../data/fake";
import { registerFacility, resetAccountsForTests } from "../data/accountStore";
import { adminResolveVerification } from "../services/billing";
import { facilityHasActivePlan, fakeFacilitySubscribe } from "../services/facilityBilling";
import { isFreeMode } from "../services/freeMode";
import { lookupGate } from "../routes/patientLookup";
import { resetAllRateLimitsForTests } from "../services/rateLimit";

const prevFree = process.env.FREE_MODE;
let server: Server;
let base = "";
let n = 0;

async function call(path: string, init: { method?: string; token?: string; json?: unknown } = {}) {
  const res = await fetch(`${base}${path}`, {
    method: init.method ?? (init.json !== undefined ? "POST" : "GET"),
    headers: {
      ...(init.json !== undefined ? { "content-type": "application/json" } : {}),
      ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
    },
    body: init.json !== undefined ? JSON.stringify(init.json) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function newDoctor() {
  n += 1;
  const d = await registerDoctorUser({ email: `free-${Date.now()}-${n}@example.com`, password: "Clave-segura-2026", name: `Dra. Gratis ${n}` });
  return { doc: d, token: signToken({ sub: d.id, role: "doctor", email: d.email ?? "" }) };
}

async function newFacility(kind: "pharmacy" | "laboratory") {
  n += 1;
  return registerFacility({
    kind,
    email: `fac-${Date.now()}-${n}@example.com`,
    password: "Clave-segura-2026",
    name: `Sucursal ${n}`,
    address: "Calle 1",
    city: null,
    phone: "809-555-0100",
    rnc: "101000001",
    registroMercantil: null,
    licenseNumber: "LIC-1",
  });
}

before(async () => {
  process.env.FREE_MODE = "1";
  const app = createApp();
  server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no address");
  base = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  if (prevFree === undefined) delete process.env.FREE_MODE;
  else process.env.FREE_MODE = prevFree;
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  process.env.FREE_MODE = "1";
  resetAllRateLimitsForTests();
  resetAccountsForTests();
});
afterEach(() => {
  process.env.FREE_MODE = "1";
});

describe("isFreeMode()", () => {
  it("defaults ON; FREE_MODE=0/false/off/no turns it off", () => {
    assert.equal(isFreeMode({}), true);
    assert.equal(isFreeMode({ BILLING_MODE: "fake" }), true);
    for (const v of ["0", "false", "OFF", "no"]) assert.equal(isFreeMode({ FREE_MODE: v }), false, v);
    for (const v of ["1", "true", "on", "yes"]) assert.equal(isFreeMode({ FREE_MODE: v }), true, v);
  });
});

describe("doctors (free)", () => {
  it("register free; not public until the admin approves the exequátur; then public with no plan", async () => {
    const { doc, token } = await newDoctor();
    assert.equal(doc.subscriptionStatus, "none");

    const st = await call("/billing/status", { token });
    assert.equal(st.status, 200);
    assert.equal(st.body.freeMode, true);
    assert.equal(st.body.publiclyVisible, false, "not public before approval");
    assert.equal((await call(`/doctors/${doc.id}`)).status, 404);
    assert.ok(!(await call("/doctors")).body.some?.((d: { id: string }) => d.id === doc.id));

    // Send the exequátur for review without paying → admin pending list.
    const sent = await call("/billing/verification", { token, json: { exequaturNumber: "12345", specialtyId: "spec-general" } });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    assert.equal(getDoctor(doc.id)!.verificationStatus, "pending");
    const pending = await call("/admin/verifications", { token: signToken({ sub: "admin", role: "admin", email: "admin" }) });
    assert.equal(pending.status, 200, JSON.stringify(pending.body));
    assert.ok(pending.body.some((d: { id: string }) => d.id === doc.id), "listed for admin review");
    assert.equal(isPubliclyListed(getDoctor(doc.id)!), false, "pending ≠ public");

    adminResolveVerification(doc.id, "approve");
    assert.equal(getDoctor(doc.id)!.subscriptionStatus, "none", "still no paid plan");
    assert.equal(isPubliclyListed(getDoctor(doc.id)!), true);
    assert.equal((await call(`/doctors/${doc.id}`)).status, 200);
    assert.equal((await call("/billing/status", { token })).body.publiclyVisible, true);
    assert.deepEqual(lookupGate("doctor", doc.id), { ok: true }, "Buscar Paciente only needs the verification");
  });

  it("doctors with no exequátur are in the admin queue (missingExequatur) and can be approved → public", async () => {
    const { doc } = await newDoctor();
    const admin = signToken({ sub: "admin", role: "admin", email: "admin" });
    assert.equal(getDoctor(doc.id)!.verificationStatus, "none");

    const queue = await call("/admin/verifications", { token: admin });
    assert.equal(queue.status, 200, JSON.stringify(queue.body));
    const row = queue.body.find((d: { id: string }) => d.id === doc.id);
    assert.ok(row, "listed in the default admin queue");
    assert.equal(row.missingExequatur, true);
    const strict = await call("/admin/verifications?status=pending", { token: admin });
    assert.ok(!strict.body.some((d: { id: string }) => d.id === doc.id), "not in the strict pending list");

    const r = await call(`/admin/verifications/${doc.id}`, { method: "PATCH", token: admin, json: { action: "approve" } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.verificationStatus, "verified");
    assert.equal(r.body.publiclyVisible, true);
    assert.equal((await call(`/doctors/${doc.id}`)).status, 200);
    const after = await call("/admin/verifications", { token: admin });
    assert.ok(!after.body.some((d: { id: string }) => d.id === doc.id), "leaves the queue once approved");
  });

  it("rejected doctor resubmits the exequátur → pending again → back in the admin queue", async () => {
    const { doc, token } = await newDoctor();
    const admin = signToken({ sub: "admin", role: "admin", email: "admin" });
    let r = await call(`/admin/verifications/${doc.id}`, { method: "PATCH", token: admin, json: { action: "reject", note: "Ilegible" } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(getDoctor(doc.id)!.verificationStatus, "rejected");
    r = await call("/billing/verification", { token, json: { exequaturNumber: "EXQ-777", specialtyId: "spec-general" } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.verificationStatus, "pending");
    const q = await call("/admin/verifications?status=pending", { token: admin });
    const row = q.body.find((d: { id: string }) => d.id === doc.id);
    assert.ok(row, "back in the pending list");
    assert.equal(row.missingExequatur, false);
  });

  it("unverified doctors get VERIFICATION_REQUIRED (never PLAN_REQUIRED) in Buscar Paciente", async () => {
    const { doc } = await newDoctor();
    const g = lookupGate("doctor", doc.id);
    assert.equal(g.ok, false);
    assert.equal((g as { code: string }).code, "VERIFICATION_REQUIRED");
  });

  it("no checkouts while free: plan and boost → 409 FREE_MODE", async () => {
    const { doc, token } = await newDoctor();
    adminResolveVerification(doc.id, "approve");
    for (const path of ["/billing/subscribe", "/billing/boost"]) {
      const r = await call(path, { token, json: { plan: "monthly" } });
      assert.equal(r.status, 409, path);
      assert.equal(r.body.code, "FREE_MODE");
    }
    assert.equal(getDoctor(doc.id)!.subscriptionStatus, "none");
    const plans = await call("/billing/plans");
    assert.equal(plans.body.freeMode, true);
    assert.equal((await call("/health")).body.freeMode, true);
  });

  it("FREE_MODE=0 restores the paid gate (verified without a plan → not public)", async () => {
    const { doc } = await newDoctor();
    adminResolveVerification(doc.id, "approve");
    process.env.FREE_MODE = "0";
    assert.equal(isPubliclyListed(getDoctor(doc.id)!), false);
    assert.equal((lookupGate("doctor", doc.id) as { code?: string }).code, "PLAN_REQUIRED");
  });
});

describe("pharmacies / laboratories (free)", () => {
  for (const kind of ["pharmacy", "laboratory"] as const) {
    it(`${kind}: counts as having a plan; still needs the admin's approval; no checkout`, async () => {
      const f = await newFacility(kind);
      assert.equal(facilityHasActivePlan(f), true);
      assert.equal((lookupGate(kind, f.id) as { code?: string }).code, "VERIFICATION_REQUIRED");
      f.verificationStatus = "verified";
      assert.deepEqual(lookupGate(kind, f.id), { ok: true });
      assert.throws(() => fakeFacilitySubscribe(f.id), (e: { code?: string }) => e.code === "FREE_MODE");
      const token = signToken({ sub: f.id, role: kind, email: f.email });
      const st = await call("/facilities/me/billing", { token });
      assert.equal(st.status, 200, JSON.stringify(st.body));
      {
        assert.equal(st.body.freeMode, true);
        assert.equal(st.body.hasActivePlan, true);
        assert.equal(st.body.canLookupPatients, true);
      }
      process.env.FREE_MODE = "0";
      assert.equal(facilityHasActivePlan(f), false, "paid gate back when the flag is off");
    });
  }
});

describe('admin "oculto" flag', () => {
  it("hides a verified doctor from search / profile / booking; admin can show them again", async () => {
    const admin = signToken({ sub: "admin", role: "admin", email: "admin" });
    const { doc, token } = await newDoctor();
    adminResolveVerification(doc.id, "approve");
    assert.equal((await call(`/doctors/${doc.id}`)).status, 200);

    const hide = await call(`/admin/doctors/${doc.id}`, { method: "PATCH", token: admin, json: { hidden: true } });
    assert.equal(hide.status, 200, JSON.stringify(hide.body));
    assert.equal(hide.body.hidden, true);
    assert.equal(hide.body.publiclyVisible, false);
    assert.equal((await call(`/doctors/${doc.id}`)).status, 404);
    assert.ok(!(await call("/doctors")).body.some((d: { id: string }) => d.id === doc.id));
    assert.equal((await call("/billing/status", { token })).body.publiclyVisible, false);
    // Paid mode too: an active plan doesn't override the flag.
    process.env.FREE_MODE = "0";
    getDoctor(doc.id)!.subscriptionStatus = "active";
    assert.equal(isPubliclyListed(getDoctor(doc.id)!), false);
    process.env.FREE_MODE = "1";

    const forbidden = await call(`/admin/doctors/${doc.id}`, { method: "PATCH", token, json: { hidden: false } });
    assert.ok([401, 403].includes(forbidden.status), "only admins");
    const show = await call(`/admin/doctors/${doc.id}`, { method: "PATCH", token: admin, json: { hidden: false } });
    assert.equal(show.body.hidden, false);
    assert.equal((await call(`/doctors/${doc.id}`)).status, 200);
  });
});
