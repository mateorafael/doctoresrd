/**
 * Item 20: ONE DoctoresRD plan (RD$500/month or RD$5,400/year) that includes the
 * exequátur verification; inactive profiles without a plan; boost RD$500 for 3 days.
 */
import assert from "node:assert/strict";
import { describe, it, before, after, beforeEach } from "node:test";
import type { Server } from "node:http";
import express from "express";
import {
  BOOST_AMOUNT_DOP,
  BOOST_DURATION_MS,
  PLAN_AMOUNT_DOP,
  PLAN_MONTHLY_AMOUNT_DOP,
  PLAN_PAYMENT_GRACE_DAYS,
  PLAN_STRIPE_LOOKUP_KEYS,
  PLAN_YEARLY_AMOUNT_DOP,
  PLAN_YEARLY_DISCOUNT_PERCENT,
  BOOST_STRIPE_LOOKUP_KEY,
} from "@doctoresrd/shared";
import { doctors, getDoctor } from "../data/fake";
import {
  getSubscriptionRecord,
  paymentEvents,
  resetBillingStoreForTests,
  setSubscriptionRecord,
} from "../data/billingStore";
import { setPaymentGraceUntil } from "../data/planGrace";
import { registerDoctorUser } from "../data/authStore";
import { signToken } from "../middleware/auth";
import { billingRouter, billingWebhookHandler } from "../routes/billing";
import { doctorsRouter } from "../routes/doctors";
import { bookingsRouter } from "../routes/bookings";
import { adminRouter } from "../routes/admin";
import {
  resetPriceCacheForTests,
  resolveStripePriceId,
  STRIPE_PRICE_SPECS,
} from "../services/billing";
import { subscriptionLapseMiddleware } from "../services/subscriptionLifecycle";

const DAY = 24 * 60 * 60 * 1000;

function doctorToken(doctorId: string): string {
  return signToken({ sub: doctorId, role: "doctor", email: `${doctorId}@example.com` });
}
const adminToken = signToken({ sub: "admin-1", role: "admin", email: "admin" });

let server: Server;
let base = "";
const savedEnv = {
  BILLING_MODE: process.env.BILLING_MODE,
  STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
  STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET,
};

before(async () => {
  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_WEBHOOK_SECRET;
  process.env.BILLING_MODE = "fake";
  const app = express();
  app.use(subscriptionLapseMiddleware);
  app.post("/billing/webhook", express.raw({ type: "application/json" }), (req, res) => {
    void billingWebhookHandler(req, res);
  });
  app.use(express.json());
  app.use("/billing", billingRouter);
  app.use("/doctors", doctorsRouter);
  app.use("/bookings", bookingsRouter);
  app.use("/admin", adminRouter);
  server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no address");
  base = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

beforeEach(() => {
  process.env.BILLING_MODE = "fake";
  delete process.env.STRIPE_WEBHOOK_SECRET;
});

async function call(
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  token: string | null = null,
  body?: unknown
): Promise<{ status: number; json: any }> {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

async function inSearch(doctorId: string): Promise<boolean> {
  const res = await call("GET", "/doctors");
  assert.equal(res.status, 200);
  return (res.json as Array<{ id: string }>).some((d) => d.id === doctorId);
}

async function webhook(event: unknown) {
  return call("POST", "/billing/webhook", null, event);
}

let counter = 0;
async function newDoctor() {
  counter += 1;
  return registerDoctorUser({
    email: `plan-test-${counter}-${Date.now()}@example.com`,
    password: "password123",
    name: `Dra. Prueba ${counter}`,
  });
}

describe("plan prices", () => {
  it("monthly RD$500, yearly RD$5,400 (10% off RD$6,000), boost RD$500 for 72h", () => {
    assert.equal(PLAN_MONTHLY_AMOUNT_DOP, 500);
    assert.equal(PLAN_YEARLY_DISCOUNT_PERCENT, 10);
    assert.equal(PLAN_YEARLY_AMOUNT_DOP, 5400);
    assert.equal(PLAN_MONTHLY_AMOUNT_DOP * 12, 6000);
    assert.deepEqual(PLAN_AMOUNT_DOP, { monthly: 500, yearly: 5400 });
    assert.equal(BOOST_AMOUNT_DOP, 500);
    assert.equal(BOOST_DURATION_MS, 72 * 60 * 60 * 1000);
    assert.equal(PLAN_STRIPE_LOOKUP_KEYS.monthly, "plan_monthly_dop_500");
    assert.equal(PLAN_STRIPE_LOOKUP_KEYS.yearly, "plan_yearly_dop_5400");
    assert.equal(BOOST_STRIPE_LOOKUP_KEY, "boost_3d_dop_500");
    assert.equal(STRIPE_PRICE_SPECS.yearly.unitAmountCentavos, 540000);
    assert.equal(STRIPE_PRICE_SPECS.monthly.unitAmountCentavos, 50000);
    assert.equal(STRIPE_PRICE_SPECS.boost.unitAmountCentavos, 50000);
  });

  it("GET /billing/plans exposes the same prices", async () => {
    const res = await call("GET", "/billing/plans");
    assert.equal(res.status, 200);
    assert.equal(res.json.plans.monthly.amount, 500);
    assert.equal(res.json.plans.yearly.amount, 5400);
    assert.equal(res.json.plans.yearly.fullPrice, 6000);
    assert.equal(res.json.includesVerification, true);
    assert.deepEqual(res.json.boost, { amount: 500, durationHours: 72, oneTime: true });
  });
});

describe("inactive doctors (no plan) are hidden", () => {
  it("a new sign-up is inactive: not in search, profile 404 PROFILE_INACTIVE, not bookable", async () => {
    const doc = await newDoctor();
    assert.equal(doc.subscriptionStatus, "none");
    assert.equal(await inSearch(doc.id), false);

    const pub = await call("GET", `/doctors/${doc.id}`);
    assert.equal(pub.status, 404);
    assert.equal(pub.json.code, "PROFILE_INACTIVE");
    assert.equal((await call("GET", `/doctors/${doc.id}/slots`)).status, 404);
    assert.equal((await call("GET", `/doctors/${doc.id}/reviews`)).status, 404);

    const booking = await call("POST", "/bookings", null, {
      doctorId: doc.id,
      slotId: "slot-x",
      patientName: "Paciente", cedula: "00112345678",
      phone: "8095550000",
      email: "p@example.com",
    });
    assert.equal(booking.status, 404);
    assert.equal(booking.json.code, "PROFILE_INACTIVE");

    const status = await call("GET", "/billing/status", doctorToken(doc.id));
    assert.equal(status.json.publiclyVisible, false);
    assert.equal(status.json.plan, null);
  });

  it("the doctor themselves (and admin) can still see the inactive profile", async () => {
    const doc = await newDoctor();
    const own = await call("GET", `/doctors/${doc.id}`, doctorToken(doc.id));
    assert.equal(own.status, 200);
    assert.equal(own.json.inactive, true);
    const admin = await call("GET", `/doctors/${doc.id}`, adminToken);
    assert.equal(admin.status, 200);
    assert.equal(admin.json.inactive, true);
    const other = await call("GET", `/doctors/${doc.id}`, doctorToken("doc-1"));
    assert.equal(other.status, 404);
    // Still not bookable for the owner either.
    assert.equal((await call("GET", `/doctors/${doc.id}/slots`, doctorToken(doc.id))).status, 404);
  });

  it("seed: demo doctors are active (María on the yearly plan) and doc-7 is an inactive demo", async () => {
    assert.equal(await inSearch("doc-1"), true);
    assert.equal(getSubscriptionRecord("doc-1").plan, "yearly");
    assert.equal(getSubscriptionRecord("doc-2").plan, "monthly");
    const d7 = getDoctor("doc-7")!;
    assert.equal(d7.subscriptionStatus, "none");
    assert.equal(await inSearch("doc-7"), false);
    const pub = await call("GET", "/doctors/doc-7");
    assert.equal(pub.json.code, "PROFILE_INACTIVE");
    const publicCount = doctors.filter((d) => d.subscriptionStatus === "active").length;
    assert.ok(publicCount >= 4);
  });
});

describe("paying the plan activates the profile and submits the verification", () => {
  it("monthly: RD$500, renews in ~1 month, hidden until verification", async () => {
    const doc = await newDoctor();
    const missing = await call("POST", "/billing/subscribe", doctorToken(doc.id), { plan: "monthly" });
    assert.equal(missing.status, 400, "exequátur number is required: the plan includes it");
    assert.equal(missing.json.code, "MISSING_FIELDS");
    assert.equal(doc.subscriptionStatus, "none", "nothing charged");

    const res = await call("POST", "/billing/subscribe", doctorToken(doc.id), {
      plan: "monthly",
      exequaturNumber: "EX-1001",
      specialtyId: "spec-general",
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.mode, "fake");
    const st = res.json.status;
    assert.equal(st.subscriptionStatus, "active");
    assert.equal(st.plan, "monthly");
    assert.equal(st.planAmountDop, 500);
    assert.equal(st.publiclyVisible, false);
    assert.equal(st.verificationStatus, "pending");
    const renews = new Date(st.subscriptionRenewsAt).getTime();
    assert.ok(renews > Date.now() + 27 * DAY && renews < Date.now() + 32 * DAY);

    const ev = [...paymentEvents].reverse().find((e) => e.type === "fake.subscribe" && e.doctorId === doc.id);
    assert.equal((ev!.payload as { amount: number }).amount, 500);
    assert.equal(await inSearch(doc.id), false);
    assert.equal((await call("GET", `/doctors/${doc.id}`)).status, 404);
    assert.equal(doc.exequaturNumber, "EX-1001");
    assert.notEqual(doc.verificationStatus, "verified", "seal only after admin approval");
  });

  it("yearly: RD$5,400, renews in ~1 year; admin sees plan + pending, approval verifies", async () => {
    const doc = await newDoctor();
    const res = await call("POST", "/billing/subscribe", doctorToken(doc.id), {
      plan: "yearly",
      exequaturNumber: "EX-2002",
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.status.plan, "yearly");
    assert.equal(res.json.status.planAmountDop, 5400);
    const renews = new Date(res.json.status.subscriptionRenewsAt).getTime();
    assert.ok(renews > Date.now() + 364 * DAY && renews < Date.now() + 367 * DAY);
    const ev = [...paymentEvents].reverse().find((e) => e.type === "fake.subscribe" && e.doctorId === doc.id);
    assert.equal((ev!.payload as { amount: number }).amount, 5400);

    const admin = await call("GET", "/admin/doctors", adminToken);
    const row = (admin.json as Array<Record<string, unknown>>).find((d) => d.id === doc.id)!;
    assert.equal(row.plan, "yearly");
    assert.equal(row.subscriptionStatus, "active");
    assert.equal(row.subscriptionRenewsAt, res.json.status.subscriptionRenewsAt);
    assert.equal(row.verificationStatus, "pending");
    assert.equal(row.publiclyVisible, false);

    const approve = await call("PATCH", `/admin/verifications/${doc.id}`, adminToken, { action: "approve" });
    assert.equal(approve.status, 200);
    assert.equal(approve.json.verificationStatus, "verified");
    assert.equal(await inSearch(doc.id), true);
  });

  it("an invalid plan is a 400", async () => {
    const doc = await newDoctor();
    const res = await call("POST", "/billing/subscribe", doctorToken(doc.id), {
      plan: "weekly",
      exequaturNumber: "1",
    });
    assert.equal(res.status, 400);
    assert.equal(res.json.code, "INVALID_PLAN");
  });

  it("no repeat purchase while active (either interval)", async () => {
    const doc = await newDoctor();
    const body = { plan: "monthly", exequaturNumber: "EX-3" };
    assert.equal((await call("POST", "/billing/subscribe", doctorToken(doc.id), body)).status, 200);
    const again = await call("POST", "/billing/subscribe", doctorToken(doc.id), { ...body, plan: "yearly" });
    assert.equal(again.status, 409);
    assert.equal(again.json.code, "SUBSCRIPTION_ALREADY_ACTIVE");
    assert.equal(getSubscriptionRecord(doc.id).plan, "monthly");
  });

  it("an already verified doctor doesn't need to resend the exequátur", async () => {
    const doc = await newDoctor();
    doc.verificationStatus = "verified";
    doc.licenseVerifiedUntil = new Date(Date.now() + 100 * DAY).toISOString();
    const res = await call("POST", "/billing/subscribe", doctorToken(doc.id), { plan: "monthly" });
    assert.equal(res.status, 200);
    assert.equal(res.json.status.verificationStatus, "verified");
  });
});

describe("lapse / failed payment deactivates", () => {
  it("cancel at period end → still public until the end, then inactive", async () => {
    const doc = await newDoctor();
    await call("POST", "/billing/subscribe", doctorToken(doc.id), { plan: "yearly", exequaturNumber: "EX-4" });
    assert.equal((await call("PATCH", `/admin/verifications/${doc.id}`, adminToken, { action: "approve" })).status, 200);
    const cancel = await call("POST", "/billing/subscription/cancel", doctorToken(doc.id));
    assert.equal(cancel.status, 200);
    assert.equal(cancel.json.status.subscriptionCancelAtPeriodEnd, true);
    assert.equal(await inSearch(doc.id), true);
    setSubscriptionRecord(doc.id, { renewsAt: new Date(Date.now() - 1000).toISOString() });
    assert.equal(await inSearch(doc.id), false);
    assert.equal(doc.subscriptionStatus, "canceled");
    assert.equal((await call("GET", `/doctors/${doc.id}`)).json.code, "PROFILE_INACTIVE");
    // Can buy the plan again after it lapsed.
    const again = await call("POST", "/billing/subscribe", doctorToken(doc.id), { plan: "monthly" });
    assert.equal(again.status, 200);
  });

  it("invoice.payment_failed: public during the grace period, inactive after, invoice.paid restores", async () => {
    const doc = await newDoctor();
    await call("POST", "/billing/subscribe", doctorToken(doc.id), { plan: "monthly", exequaturNumber: "EX-5" });
    assert.equal((await call("PATCH", `/admin/verifications/${doc.id}`, adminToken, { action: "approve" })).status, 200);
    setSubscriptionRecord(doc.id, { stripeSubscriptionId: `sub_fail_${doc.id}` });

    const failed = await webhook({
      id: `evt_fail_${doc.id}`,
      type: "invoice.payment_failed",
      data: { object: { id: "in_1", subscription: `sub_fail_${doc.id}` } },
    });
    assert.equal(failed.status, 200);
    assert.equal(doc.subscriptionStatus, "past_due");
    const st = await call("GET", "/billing/status", doctorToken(doc.id));
    const grace = new Date(st.json.paymentGraceUntil).getTime();
    assert.ok(Math.abs(grace - (Date.now() + PLAN_PAYMENT_GRACE_DAYS * DAY)) < 60_000);
    assert.equal(st.json.publiclyVisible, true);
    assert.equal(await inSearch(doc.id), true, "still public during grace");

    setPaymentGraceUntil(doc.id, new Date(Date.now() - 1000).toISOString());
    assert.equal(await inSearch(doc.id), false, "inactive once the grace period is over");
    const booking = await call("POST", "/bookings", null, {
      doctorId: doc.id,
      slotId: "x",
      patientName: "P", cedula: "00112345678",
      phone: "1",
      email: "p@example.com",
    });
    assert.equal(booking.json.code, "PROFILE_INACTIVE");
    assert.equal(
      (await call("POST", "/billing/boost", doctorToken(doc.id))).json.code,
      "PLAN_REQUIRED"
    );

    const paid = await webhook({
      id: `evt_paid_${doc.id}`,
      type: "invoice.paid",
      data: {
        object: {
          id: "in_2",
          subscription: `sub_fail_${doc.id}`,
          lines: { data: [{ period: { end: Math.floor((Date.now() + 30 * DAY) / 1000) } }] },
        },
      },
    });
    assert.equal(paid.status, 200);
    assert.equal(doc.subscriptionStatus, "active");
    assert.equal(await inSearch(doc.id), true);
    assert.equal((await call("GET", "/billing/status", doctorToken(doc.id))).json.paymentGraceUntil, null);
  });

  it("customer.subscription.deleted makes the profile inactive", async () => {
    const doc = await newDoctor();
    await call("POST", "/billing/subscribe", doctorToken(doc.id), { plan: "monthly", exequaturNumber: "EX-6" });
    setSubscriptionRecord(doc.id, { stripeSubscriptionId: `sub_del_${doc.id}` });
    const res = await webhook({
      id: `evt_del_${doc.id}`,
      type: "customer.subscription.deleted",
      data: { object: { id: `sub_del_${doc.id}`, status: "canceled" } },
    });
    assert.equal(res.status, 200);
    assert.equal(await inSearch(doc.id), false);
  });
});

describe("Stripe checkout.session.completed for the plan", () => {
  it("activates the yearly plan and puts the exequátur in review", async () => {
    const doc = await newDoctor();
    const res = await webhook({
      id: `evt_cs_${doc.id}`,
      type: "checkout.session.completed",
      data: {
        object: {
          id: `cs_${doc.id}`,
          payment_status: "paid",
          client_reference_id: doc.id,
          metadata: {
            doctorId: doc.id,
            kind: "subscribe",
            plan: "yearly",
            exequaturNumber: "EX-7",
            exequaturSpecialtyId: "spec-general",
          },
        },
      },
    });
    assert.equal(res.status, 200);
    assert.equal(doc.subscriptionStatus, "active");
    assert.equal(getSubscriptionRecord(doc.id).plan, "yearly");
    assert.equal(doc.verificationStatus, "pending");
    assert.equal(doc.exequaturNumber, "EX-7");
    assert.equal(await inSearch(doc.id), false);
  });

  it("with STRIPE_WEBHOOK_SECRET set, an unsigned event is refused", async () => {
    process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_dummy";
    const doc = await newDoctor();
    const res = await webhook({
      id: `evt_unsigned_${doc.id}`,
      type: "checkout.session.completed",
      data: { object: { id: `cs_u_${doc.id}`, metadata: { doctorId: doc.id, kind: "subscribe" } } },
    });
    assert.equal(res.status, 400);
    assert.equal(doc.subscriptionStatus, "none");
    delete process.env.STRIPE_WEBHOOK_SECRET;
  });
});

describe("boost: RD$500, 3 days, one at a time, plan required", () => {
  it("72h expiry, no second boost while active, refused without a plan", async () => {
    const doc = await newDoctor();
    const noPlan = await call("POST", "/billing/boost", doctorToken(doc.id));
    assert.equal(noPlan.status, 409);
    assert.equal(noPlan.json.code, "PLAN_REQUIRED");

    await call("POST", "/billing/subscribe", doctorToken(doc.id), { plan: "monthly", exequaturNumber: "EX-8" });
    const before = Date.now();
    const boost = await call("POST", "/billing/boost", doctorToken(doc.id));
    assert.equal(boost.status, 200);
    const exp = new Date(boost.json.status.boostExpiresAt).getTime();
    assert.ok(exp >= before + 72 * 60 * 60 * 1000 - 1000 && exp <= Date.now() + 72 * 60 * 60 * 1000);
    const ev = [...paymentEvents].reverse().find((e) => e.type === "fake.boost" && e.doctorId === doc.id);
    assert.equal((ev!.payload as { amount: number }).amount, 500);

    const again = await call("POST", "/billing/boost", doctorToken(doc.id));
    assert.equal(again.status, 409);
    assert.equal(again.json.code, "BOOST_ALREADY_ACTIVE");

    doc.boostExpiresAt = new Date(Date.now() - 1000).toISOString();
    assert.equal((await call("POST", "/billing/boost", doctorToken(doc.id))).status, 200, "after expiry");
  });
});

describe("Stripe prices by env or lookup_key", () => {
  function fakePrices(existing: Record<string, string> = {}) {
    const created: Array<Record<string, unknown>> = [];
    return {
      created,
      api: {
        list: async (params: { lookup_keys?: string[] }) => {
          const key = params.lookup_keys?.[0] ?? "";
          return { data: existing[key] ? [{ id: existing[key] }] : [] };
        },
        create: async (params: Record<string, unknown>) => {
          created.push(params);
          return { id: `price_created_${created.length}` };
        },
      } as never,
    };
  }

  it("env price id wins", async () => {
    resetPriceCacheForTests();
    process.env.STRIPE_PRICE_PLAN_YEARLY = "price_env_yearly";
    const p = fakePrices();
    assert.equal(await resolveStripePriceId(p.api, "yearly"), "price_env_yearly");
    delete process.env.STRIPE_PRICE_PLAN_YEARLY;
  });

  it("finds an existing price by lookup_key", async () => {
    resetPriceCacheForTests();
    const p = fakePrices({ boost_3d_dop_500: "price_boost_existing" });
    assert.equal(await resolveStripePriceId(p.api, "boost"), "price_boost_existing");
    assert.equal(p.created.length, 0);
  });

  it("creates a missing price in DOP with the lookup_key (recurring yearly)", async () => {
    resetPriceCacheForTests();
    const p = fakePrices();
    const id = await resolveStripePriceId(p.api, "yearly");
    assert.equal(id, "price_created_1");
    assert.equal(p.created[0].currency, "dop");
    assert.equal(p.created[0].unit_amount, 540000);
    assert.equal(p.created[0].lookup_key, "plan_yearly_dop_5400");
    assert.deepEqual(p.created[0].recurring, { interval: "year" });
    const boost = await resolveStripePriceId(p.api, "boost");
    assert.equal(p.created[1].unit_amount, 50000);
    assert.equal(p.created[1].recurring, undefined, "boost is one-time");
    assert.equal(boost, "price_created_2");
  });

  it("STRIPE_AUTO_CREATE_PRICES=false → not configured", async () => {
    resetPriceCacheForTests();
    process.env.STRIPE_AUTO_CREATE_PRICES = "false";
    const p = fakePrices();
    await assert.rejects(
      () => resolveStripePriceId(p.api, "monthly"),
      (err: { code?: string }) => err.code === "STRIPE_NOT_CONFIGURED"
    );
    delete process.env.STRIPE_AUTO_CREATE_PRICES;
  });
});

describe("admin can delete a test doctor", () => {
  it("deletes a sign-up, refuses seeded demo doctors", async () => {
    const doc = await newDoctor();
    const del = await call("DELETE", `/admin/doctors/${doc.id}`, adminToken);
    assert.equal(del.status, 200);
    assert.equal(getDoctor(doc.id), undefined);
    const seed = await call("DELETE", "/admin/doctors/doc-7", adminToken);
    assert.equal(seed.status, 409);
    assert.equal(seed.json.code, "SEED_DOCTOR");
    assert.equal((await call("DELETE", "/admin/doctors/doc-7", doctorToken("doc-7"))).status, 403);
  });
});

// Keep the shared store clean for any later file-level hooks.
after(() => resetBillingStoreForTests());
