import assert from "node:assert/strict";
import { describe, it, before, after, beforeEach } from "node:test";
import type { Server } from "node:http";
import express from "express";
import { BOOST_DURATION_MS } from "@doctoresrd/shared";
import { getDoctor } from "../data/fake";
import {
  getSubscriptionRecord,
  paymentEvents,
  resetBillingStoreForTests,
  setSubscriptionRecord,
} from "../data/billingStore";
import { signToken } from "../middleware/auth";
import { billingRouter, billingWebhookHandler } from "../routes/billing";
import { addOneMonth, getDoctorBillingStatus } from "../services/billing";
import {
  boostConflict,
  isVerificationCurrent,
  subscriptionConflict,
  verificationConflict,
} from "../services/billingGuards";

const HOUR = 60 * 60 * 1000;

function tokenFor(doctorId: string): string {
  return signToken({ sub: doctorId, role: "doctor", email: `${doctorId}@example.com` });
}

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
  app.post("/billing/webhook", express.raw({ type: "application/json" }), (req, res) => {
    void billingWebhookHandler(req, res);
  });
  app.use(express.json());
  app.use("/billing", billingRouter);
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
  resetBillingStoreForTests();
});

async function post(
  path: string,
  doctorId: string,
  body: Record<string, unknown> = {}
): Promise<{ status: number; json: any }> {
  const res = await fetch(`${base}/billing${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${tokenFor(doctorId)}`,
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

async function webhook(event: unknown): Promise<{ status: number; json: any }> {
  const res = await fetch(`${base}/billing/webhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(event),
  });
  return { status: res.status, json: await res.json() };
}

function doc(id: string) {
  const d = getDoctor(id);
  assert.ok(d, `missing ${id}`);
  return d!;
}

describe("POST /billing/subscribe refuses while active", () => {
  it("first subscribe works, second is 409 with renewal date", async () => {
    const d = doc("doc-4");
    d.subscriptionStatus = "past_due";

    const ex = { plan: "monthly", exequaturNumber: "4444", specialtyId: "spec-general" };
    const first = await post("/subscribe", "doc-4", ex);
    assert.equal(first.status, 200);
    assert.equal(first.json.status.subscriptionStatus, "active");
    assert.ok(first.json.status.subscriptionRenewsAt, "fake subscribe sets a renewal date");

    const before = paymentEvents.filter((e) => e.type === "fake.subscribe").length;
    const second = await post("/subscribe", "doc-4", { ...ex, plan: "yearly" });
    assert.equal(second.status, 409);
    assert.equal(second.json.code, "SUBSCRIPTION_ALREADY_ACTIVE");
    assert.equal(second.json.subscriptionRenewsAt, first.json.status.subscriptionRenewsAt);
    assert.equal(
      paymentEvents.filter((e) => e.type === "fake.subscribe").length,
      before,
      "no second charge logged"
    );
    d.subscriptionStatus = "past_due";
    d.verificationStatus = "none";
  });

  it("is 409 before Stripe is even contacted (stripe mode)", async () => {
    process.env.BILLING_MODE = "stripe"; // no STRIPE_SECRET_KEY: creating a session would 503
    const active = await post("/subscribe", "doc-1");
    assert.equal(active.status, 409);
    assert.equal(active.json.code, "SUBSCRIPTION_ALREADY_ACTIVE");

    const inactive = await post("/subscribe", "doc-5", {
      plan: "yearly",
      exequaturNumber: "5555",
      specialtyId: "spec-obgyn",
    });
    assert.equal(inactive.status, 503, "inactive doctor gets through to Stripe config");
  });
});

describe("POST /billing/boost refuses while active", () => {
  it("409 while active, allowed again after expiry", async () => {
    const d = doc("doc-3");
    d.isBoosted = false;
    d.boostExpiresAt = null;

    const first = await post("/boost", "doc-3");
    assert.equal(first.status, 200);
    assert.equal(first.json.status.isBoosted, true);
    const expiresAt = first.json.status.boostExpiresAt as string;

    const second = await post("/boost", "doc-3");
    assert.equal(second.status, 409);
    assert.equal(second.json.code, "BOOST_ALREADY_ACTIVE");
    assert.equal(second.json.boostExpiresAt, expiresAt);
    assert.equal(d.boostExpiresAt, expiresAt, "expiry not pushed by the refused request");

    d.boostExpiresAt = new Date(Date.now() - 1000).toISOString();
    const third = await post("/boost", "doc-3");
    assert.equal(third.status, 200, "button comes back after expiry");

    d.isBoosted = false;
    d.boostExpiresAt = null;
  });

  it("is 409 in stripe mode too", async () => {
    process.env.BILLING_MODE = "stripe";
    const d = doc("doc-3");
    d.isBoosted = true;
    d.boostExpiresAt = new Date(Date.now() + 2 * HOUR).toISOString();
    const res = await post("/boost", "doc-3");
    assert.equal(res.status, 409);
    assert.equal(res.json.code, "BOOST_ALREADY_ACTIVE");
    d.isBoosted = false;
    d.boostExpiresAt = null;
  });
});

describe("exequátur verification is included in the plan (item 20)", () => {
  const body = { exequaturNumber: "55555", specialtyId: "spec-pediatrics" };

  it("the old paid endpoint is gone (410), nothing is charged", async () => {
    const before = paymentEvents.length;
    const res = await post("/verify-exequatur", "doc-3", body);
    assert.equal(res.status, 410);
    assert.equal(res.json.code, "VERIFICATION_INCLUDED_IN_PLAN");
    assert.equal(paymentEvents.length, before);
  });

  it("409 when pending (in review)", async () => {
    const d = doc("doc-2");
    d.verificationStatus = "pending";
    const res = await post("/verification", "doc-2", {
      exequaturNumber: "1",
      specialtyId: "spec-dermatology",
    });
    assert.equal(res.status, 409);
    assert.equal(res.json.code, "VERIFICATION_ALREADY_PENDING");
  });

  it("409 when verified, even with an empty body", async () => {
    const d = doc("doc-1");
    d.verificationStatus = "verified";
    d.licenseVerifiedUntil = new Date(Date.now() + 100 * 24 * HOUR).toISOString();
    const res = await post("/verification", "doc-1", {});
    assert.equal(res.status, 409);
    assert.equal(res.json.code, "ALREADY_VERIFIED");
    assert.equal(res.json.licenseVerifiedUntil, d.licenseVerifiedUntil);
  });

  it("active plan + none: free submission once, then 409", async () => {
    const d = doc("doc-3");
    d.verificationStatus = "none";
    const before = paymentEvents.filter((e) => /subscribe|boost|verify_exequatur/.test(e.type)).length;
    const first = await post("/verification", "doc-3", body);
    assert.equal(first.status, 200);
    assert.equal(first.json.verificationStatus, "pending");
    assert.equal(
      paymentEvents.filter((e) => /subscribe|boost|verify_exequatur/.test(e.type)).length,
      before,
      "no payment for the verification"
    );
    const second = await post("/verification", "doc-3", body);
    assert.equal(second.status, 409);
    assert.equal(second.json.code, "VERIFICATION_ALREADY_PENDING");
    d.verificationStatus = "none";
  });

  it("rejected can resubmit (free) while the plan is active", async () => {
    const d = doc("doc-6");
    d.verificationStatus = "rejected";
    const res = await post("/verification", "doc-6", {
      exequaturNumber: "777",
      specialtyId: d.specialtyId,
    });
    assert.equal(res.status, 200);
    assert.equal(d.verificationStatus, "pending");
    d.verificationStatus = "none";
  });

  it("without an active plan: 409 PLAN_REQUIRED", async () => {
    const d = doc("doc-5");
    d.verificationStatus = "none";
    const res = await post("/verification", "doc-5", body);
    assert.equal(res.status, 409);
    assert.equal(res.json.code, "PLAN_REQUIRED");
    assert.equal(d.verificationStatus, "none");
  });

  it("missing fields is a 400", async () => {
    const d = doc("doc-3");
    d.verificationStatus = "none";
    const saved = d.exequaturNumber;
    d.exequaturNumber = undefined;
    const res = await post("/verification", "doc-3", {});
    assert.equal(res.status, 400);
    assert.equal(res.json.code, "MISSING_FIELDS");
    d.exequaturNumber = saved;
  });
});

describe("Stripe webhook is idempotent", () => {
  function boostSession(id: string, doctorId: string) {
    return {
      id: `evt_${id}`,
      type: "checkout.session.completed",
      data: {
        object: {
          id: `cs_${id}`,
          client_reference_id: doctorId,
          payment_status: "paid",
          metadata: { doctorId, kind: "boost" },
        },
      },
    };
  }

  it("a redelivered event does not re-apply the boost", async () => {
    const d = doc("doc-4");
    d.isBoosted = false;
    d.boostExpiresAt = null;

    const event = boostSession("boost1", "doc-4");
    const first = await webhook(event);
    assert.equal(first.status, 200);
    assert.equal(first.json.duplicate, undefined);
    const expiresAt = d.boostExpiresAt;
    assert.ok(expiresAt);

    await new Promise((r) => setTimeout(r, 5));
    const again = await webhook(event);
    assert.equal(again.status, 200);
    assert.equal(again.json.duplicate, true);
    assert.equal(d.boostExpiresAt, expiresAt);

    // Same checkout session under a new event id is also ignored.
    const sameSession = { ...event, id: "evt_boost1_retry" };
    await webhook(sameSession);
    assert.equal(d.boostExpiresAt, expiresAt);
    assert.ok(paymentEvents.some((e) => e.type === "checkout.session.completed.duplicate_ignored"));

    d.isBoosted = false;
    d.boostExpiresAt = null;
  });

  it("a second, separately paid boost session extends from the current expiry", async () => {
    const d = doc("doc-4");
    const current = new Date(Date.now() + 3 * HOUR);
    d.isBoosted = true;
    d.boostExpiresAt = current.toISOString();
    await webhook(boostSession("boost2", "doc-4"));
    assert.equal(
      new Date(d.boostExpiresAt!).getTime(),
      current.getTime() + BOOST_DURATION_MS
    );
    d.isBoosted = false;
    d.boostExpiresAt = null;
  });

  it("subscription: applies once, keeps the original subscription, invoice.paid sets renewal", async () => {
    const d = doc("doc-5");
    d.subscriptionStatus = "canceled";
    const event = {
      id: "evt_sub1",
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_sub1",
          client_reference_id: "doc-5",
          payment_status: "paid",
          subscription: "sub_1",
          metadata: { doctorId: "doc-5", kind: "subscribe" },
        },
      },
    };
    await webhook(event);
    assert.equal(d.subscriptionStatus, "active");
    assert.equal(getSubscriptionRecord("doc-5").stripeSubscriptionId, "sub_1");

    const again = await webhook(event);
    assert.equal(again.json.duplicate, true);

    // A different subscription paid while active is flagged, not swapped in.
    await webhook({
      id: "evt_sub2",
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_sub2",
          client_reference_id: "doc-5",
          subscription: "sub_2",
          metadata: { doctorId: "doc-5", kind: "subscribe" },
        },
      },
    });
    assert.equal(getSubscriptionRecord("doc-5").stripeSubscriptionId, "sub_1");
    assert.ok(
      paymentEvents.some((e) => e.type === "checkout.session.completed.duplicate_subscription")
    );

    const periodEnd = Math.floor(Date.UTC(2026, 10, 25, 16, 0, 0) / 1000);
    await webhook({
      id: "evt_inv1",
      type: "invoice.paid",
      data: {
        object: {
          id: "in_1",
          parent: { subscription_details: { subscription: "sub_1" } },
          lines: { data: [{ period: { end: periodEnd } }] },
        },
      },
    });
    const status = getDoctorBillingStatus("doc-5");
    assert.equal(status?.subscriptionRenewsAt, new Date(periodEnd * 1000).toISOString());

    d.subscriptionStatus = "canceled";
  });

  it("ignores unpaid checkout sessions", async () => {
    const d = doc("doc-4");
    d.subscriptionStatus = "past_due";
    await webhook({
      id: "evt_unpaid",
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_unpaid",
          payment_status: "unpaid",
          metadata: { doctorId: "doc-4", kind: "subscribe" },
        },
      },
    });
    assert.equal(d.subscriptionStatus, "past_due");
  });
});

describe("billing guard helpers", () => {
  const now = new Date("2026-09-25T12:00:00.000Z");

  it("subscription", () => {
    assert.equal(subscriptionConflict({ subscriptionStatus: "active" })?.code, "SUBSCRIPTION_ALREADY_ACTIVE");
    for (const s of ["none", "past_due", "canceled"]) {
      assert.equal(subscriptionConflict({ subscriptionStatus: s }), null);
    }
  });

  it("boost", () => {
    assert.equal(
      boostConflict({ isBoosted: true, boostExpiresAt: "2026-09-25T13:00:00.000Z" }, now)?.code,
      "BOOST_ALREADY_ACTIVE"
    );
    assert.equal(boostConflict({ isBoosted: true, boostExpiresAt: "2026-09-25T11:59:59.000Z" }, now), null);
    assert.equal(boostConflict({ isBoosted: false, boostExpiresAt: null }, now), null);
  });

  it("verification", () => {
    assert.equal(verificationConflict({ verificationStatus: "pending" }, now)?.code, "VERIFICATION_ALREADY_PENDING");
    assert.equal(
      verificationConflict({ verificationStatus: "verified", licenseVerifiedUntil: "2027-01-01T00:00:00.000Z" }, now)?.code,
      "ALREADY_VERIFIED"
    );
    assert.equal(verificationConflict({ verificationStatus: "verified" }, now)?.code, "ALREADY_VERIFIED");
    assert.equal(verificationConflict({ verificationStatus: "none" }, now), null);
    assert.equal(verificationConflict({ verificationStatus: "rejected" }, now), null);
    // Lapsed verification may be renewed.
    assert.equal(
      isVerificationCurrent({ verificationStatus: "verified", licenseVerifiedUntil: "2026-01-01T00:00:00.000Z" }, now),
      false
    );
  });

  it("addOneMonth clamps to the end of the month", () => {
    assert.equal(addOneMonth(new Date("2026-01-31T10:00:00.000Z")).toISOString(), "2026-02-28T10:00:00.000Z");
    assert.equal(addOneMonth(new Date("2026-09-25T10:00:00.000Z")).toISOString(), "2026-10-25T10:00:00.000Z");
  });

  it("billing status only reports a renewal date while active", () => {
    const d = doc("doc-4");
    d.subscriptionStatus = "past_due";
    setSubscriptionRecord("doc-4", { renewsAt: "2026-10-25T10:00:00.000Z" });
    assert.equal(getDoctorBillingStatus("doc-4")?.subscriptionRenewsAt, null);
    d.subscriptionStatus = "active";
    assert.equal(getDoctorBillingStatus("doc-4")?.subscriptionRenewsAt, "2026-10-25T10:00:00.000Z");
    d.subscriptionStatus = "past_due";
  });
});
