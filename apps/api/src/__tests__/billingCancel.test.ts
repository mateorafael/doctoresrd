import assert from "node:assert/strict";
import { describe, it, before, after, beforeEach } from "node:test";
import type { Server } from "node:http";
import express from "express";
import { getDoctor, isPubliclyListed } from "../data/fake";
import {
  getSubscriptionRecord,
  paymentEvents,
  resetBillingStoreForTests,
  setSubscriptionRecord,
} from "../data/billingStore";
import { signToken } from "../middleware/auth";
import { billingRouter, billingWebhookHandler } from "../routes/billing";
import { doctorsRouter } from "../routes/doctors";
import { getDoctorBillingStatus } from "../services/billing";
import {
  cancelSubscriptionConflict,
  reactivateSubscriptionConflict,
} from "../services/billingGuards";
import {
  lapseEndedSubscriptions,
  mapStripeSubscriptionStatus,
  subscriptionLapseMiddleware,
} from "../services/subscriptionLifecycle";

const DAY = 24 * 60 * 60 * 1000;

function tokenFor(doctorId: string, role: "doctor" | "admin" = "doctor"): string {
  return signToken({ sub: doctorId, role, email: `${doctorId}@example.com` });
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
  app.use(subscriptionLapseMiddleware);
  app.post("/billing/webhook", express.raw({ type: "application/json" }), (req, res) => {
    void billingWebhookHandler(req, res);
  });
  app.use(express.json());
  app.use("/billing", billingRouter);
  app.use("/doctors", doctorsRouter);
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

const ORIGINAL_STATUS: Record<string, string> = {};
for (const id of ["doc-1", "doc-2", "doc-3", "doc-4", "doc-5", "doc-6"]) {
  ORIGINAL_STATUS[id] = getDoctor(id)!.subscriptionStatus;
}

beforeEach(() => {
  process.env.BILLING_MODE = "fake";
  delete process.env.STRIPE_SECRET_KEY;
  resetBillingStoreForTests();
  for (const [id, status] of Object.entries(ORIGINAL_STATUS)) {
    getDoctor(id)!.subscriptionStatus = status as never;
  }
});

async function call(
  method: "GET" | "POST",
  path: string,
  token: string | null,
  body?: Record<string, unknown>
): Promise<{ status: number; json: any }> {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
  });
  return { status: res.status, json: await res.json() };
}

const cancel = (doctorId: string, body?: Record<string, unknown>) =>
  call("POST", "/billing/subscription/cancel", tokenFor(doctorId), body);
const reactivate = (doctorId: string, body?: Record<string, unknown>) =>
  call("POST", "/billing/subscription/reactivate", tokenFor(doctorId), body);
const status = (doctorId: string) => call("GET", "/billing/status", tokenFor(doctorId));

async function webhook(event: unknown): Promise<{ status: number; json: any }> {
  const res = await fetch(`${base}/billing/webhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(event),
  });
  return { status: res.status, json: await res.json() };
}

async function isPublic(doctorId: string): Promise<boolean> {
  const profile = await call("GET", `/doctors/${doctorId}`, null);
  const search = await call("GET", "/doctors", null);
  const inSearch = (search.json as Array<{ id: string }>).some((d) => d.id === doctorId);
  assert.equal(profile.status === 200, inSearch, "profile and search agree");
  return inSearch;
}

describe("cancel at period end (fake mode)", () => {
  it("keeps the subscription active and public until the paid period ends", async () => {
    getDoctor("doc-2")!.verificationStatus = "verified";
    const renewsAt = new Date(Date.now() + 10 * DAY).toISOString();
    setSubscriptionRecord("doc-2", { renewsAt });

    const before = await status("doc-2");
    assert.equal(before.json.subscriptionRenewsAt, renewsAt);
    assert.equal(before.json.subscriptionCancelAtPeriodEnd, false);
    assert.equal(before.json.subscriptionEndsAt, null);

    const res = await cancel("doc-2");
    assert.equal(res.status, 200);
    assert.equal(res.json.mode, "fake");
    assert.equal(res.json.status.subscriptionStatus, "active");
    assert.equal(res.json.status.subscriptionCancelAtPeriodEnd, true);
    assert.equal(res.json.status.subscriptionEndsAt, renewsAt, "ends when the paid period ends");
    assert.equal(res.json.status.subscriptionRenewsAt, null, "no longer renews");
    assert.ok(paymentEvents.some((e) => e.type === "fake.subscription.cancel" && e.doctorId === "doc-2"));

    assert.equal(await isPublic("doc-2"), true, "still public while the paid period runs");

    // Still active: subscribing again is refused (subscribe button stays hidden).
    const sub = await call("POST", "/billing/subscribe", tokenFor("doc-2"));
    assert.equal(sub.status, 409);
    assert.equal(sub.json.code, "SUBSCRIPTION_ALREADY_ACTIVE");
  });

  it("without a known renewal date, the fake period ends same day next month", async () => {
    const res = await cancel("doc-3");
    assert.equal(res.status, 200);
    const endsAt = new Date(res.json.status.subscriptionEndsAt).getTime();
    assert.ok(endsAt > Date.now() + 27 * DAY && endsAt < Date.now() + 32 * DAY);
  });

  it("fake subscribe → cancel keeps the subscribe date's renewal as the end", async () => {
    const d = getDoctor("doc-4")!;
    d.subscriptionStatus = "past_due";
    const sub = await call("POST", "/billing/subscribe", tokenFor("doc-4"), {
      plan: "monthly",
      exequaturNumber: "4444",
    });
    assert.equal(sub.status, 200);
    const renewsAt = sub.json.status.subscriptionRenewsAt;
    const res = await cancel("doc-4");
    assert.equal(res.json.status.subscriptionEndsAt, renewsAt);
  });
});

describe("reactivate before the date", () => {
  it("undoes the cancel and renews normally again", async () => {
    const renewsAt = new Date(Date.now() + 5 * DAY).toISOString();
    setSubscriptionRecord("doc-1", { renewsAt });
    assert.equal((await cancel("doc-1")).status, 200);

    const res = await reactivate("doc-1");
    assert.equal(res.status, 200);
    assert.equal(res.json.status.subscriptionStatus, "active");
    assert.equal(res.json.status.subscriptionCancelAtPeriodEnd, false);
    assert.equal(res.json.status.subscriptionEndsAt, null);
    assert.equal(res.json.status.subscriptionRenewsAt, renewsAt);
    assert.equal(getSubscriptionRecord("doc-1").cancelAtPeriodEnd, false);

    // The date passing no longer lapses it.
    setSubscriptionRecord("doc-1", { renewsAt: new Date(Date.now() - 1000).toISOString() });
    assert.deepEqual(lapseEndedSubscriptions(), []);
    assert.equal(getDoctor("doc-1")!.subscriptionStatus, "active");
  });

  it("can cancel again after reactivating", async () => {
    setSubscriptionRecord("doc-6", { renewsAt: new Date(Date.now() + 3 * DAY).toISOString() });
    assert.equal((await cancel("doc-6")).status, 200);
    assert.equal((await reactivate("doc-6")).status, 200);
    assert.equal((await cancel("doc-6")).status, 200);
  });
});

describe("lapse after the period ends", () => {
  it("status becomes canceled and the profile disappears from search and profile", async () => {
    getDoctor("doc-2")!.verificationStatus = "verified";
    setSubscriptionRecord("doc-2", { renewsAt: new Date(Date.now() + 2 * DAY).toISOString() });
    assert.equal((await cancel("doc-2")).status, 200);
    assert.equal(await isPublic("doc-2"), true);

    // The paid period ends.
    setSubscriptionRecord("doc-2", { renewsAt: new Date(Date.now() - 1000).toISOString() });

    assert.equal(await isPublic("doc-2"), false, "hidden after the date (lazy lapse on request)");
    const d = getDoctor("doc-2")!;
    assert.equal(d.subscriptionStatus, "canceled");
    assert.equal(isPubliclyListed(d), false);
    assert.ok(paymentEvents.some((e) => e.type === "subscription.lapsed" && e.doctorId === "doc-2"));

    const st = await status("doc-2");
    assert.equal(st.json.subscriptionStatus, "canceled");
    assert.equal(st.json.subscriptionCancelAtPeriodEnd, false);
    assert.equal(st.json.subscriptionEndsAt, null);

    // Too late to reactivate: subscribe again instead (the subscribe button returns).
    const re = await reactivate("doc-2");
    assert.equal(re.status, 409);
    assert.equal(re.json.code, "SUBSCRIPTION_NOT_ACTIVE");
    const sub = await call("POST", "/billing/subscribe", tokenFor("doc-2"));
    assert.equal(sub.status, 200);
    assert.equal(sub.json.status.subscriptionStatus, "active");
    assert.equal(sub.json.status.subscriptionCancelAtPeriodEnd, false);
    assert.equal(await isPublic("doc-2"), true);
  });

  it("lapseEndedSubscriptions uses the given clock and only touches cancel-pending ones", () => {
    const end = new Date("2026-10-25T16:00:00.000Z");
    setSubscriptionRecord("doc-3", { renewsAt: end.toISOString(), cancelAtPeriodEnd: true });
    setSubscriptionRecord("doc-6", { renewsAt: end.toISOString() }); // renews, not canceled
    assert.deepEqual(lapseEndedSubscriptions(new Date(end.getTime() - 1)), []);
    assert.equal(getDoctor("doc-3")!.subscriptionStatus, "active");
    assert.deepEqual(lapseEndedSubscriptions(end), ["doc-3"]);
    assert.equal(getDoctor("doc-3")!.subscriptionStatus, "canceled");
    assert.equal(getDoctor("doc-6")!.subscriptionStatus, "active");
    assert.deepEqual(lapseEndedSubscriptions(new Date(end.getTime() + DAY)), [], "only once");
  });

  it("billing status reports cancel-pending with an injected clock", () => {
    const end = "2026-10-25T16:00:00.000Z";
    setSubscriptionRecord("doc-1", { renewsAt: end, cancelAtPeriodEnd: true });
    const pending = getDoctorBillingStatus("doc-1", new Date("2026-10-01T00:00:00.000Z"))!;
    assert.equal(pending.subscriptionCancelAtPeriodEnd, true);
    assert.equal(pending.subscriptionEndsAt, end);
    const after = getDoctorBillingStatus("doc-1", new Date("2026-10-26T00:00:00.000Z"))!;
    assert.equal(after.subscriptionStatus, "canceled");
    assert.equal(after.subscriptionEndsAt, null);
  });
});

describe("403 / 409 edge cases", () => {
  it("401 without a token, 403 for an admin token", async () => {
    const none = await call("POST", "/billing/subscription/cancel", null);
    assert.equal(none.status, 401);
    const admin = await call("POST", "/billing/subscription/cancel", tokenFor("admin-1", "admin"));
    assert.equal(admin.status, 403);
  });

  it("403 when a doctor tries to cancel or reactivate another doctor's subscription", async () => {
    const res = await cancel("doc-2", { doctorId: "doc-1" });
    assert.equal(res.status, 403);
    assert.equal(res.json.code, "FORBIDDEN");
    assert.equal(getSubscriptionRecord("doc-1").cancelAtPeriodEnd, undefined, "doc-1 untouched");
    assert.equal(getSubscriptionRecord("doc-2").cancelAtPeriodEnd, undefined, "doc-2 untouched");

    const q = await call("POST", "/billing/subscription/cancel?doctorId=doc-1", tokenFor("doc-2"));
    assert.equal(q.status, 403);

    assert.equal((await cancel("doc-1")).status, 200);
    const re = await reactivate("doc-2", { doctorId: "doc-1" });
    assert.equal(re.status, 403);
    assert.equal(getSubscriptionRecord("doc-1").cancelAtPeriodEnd, true, "still canceled");

    // Naming yourself is fine.
    assert.equal((await reactivate("doc-1", { doctorId: "doc-1" })).status, 200);
  });

  it("409 cancelling without an active subscription", async () => {
    for (const id of ["doc-4", "doc-5"]) {
      const res = await cancel(id);
      assert.equal(res.status, 409);
      assert.equal(res.json.code, "SUBSCRIPTION_NOT_ACTIVE");
    }
  });

  it("409 cancelling twice, with the end date", async () => {
    const renewsAt = new Date(Date.now() + 4 * DAY).toISOString();
    setSubscriptionRecord("doc-1", { renewsAt });
    await cancel("doc-1");
    const again = await cancel("doc-1");
    assert.equal(again.status, 409);
    assert.equal(again.json.code, "SUBSCRIPTION_ALREADY_CANCELED");
    assert.equal(again.json.subscriptionEndsAt, renewsAt);
  });

  it("409 reactivating when not canceled", async () => {
    const res = await reactivate("doc-1");
    assert.equal(res.status, 409);
    assert.equal(res.json.code, "SUBSCRIPTION_NOT_CANCELED");
  });

  it("stripe mode: 503 without keys, 409 when no Stripe subscription is on file", async () => {
    process.env.BILLING_MODE = "stripe";
    const noKey = await cancel("doc-1");
    assert.equal(noKey.status, 503);
    assert.equal(noKey.json.code, "STRIPE_NOT_CONFIGURED");

    process.env.STRIPE_SECRET_KEY = "sk_test_dummy_not_called";
    const noSub = await cancel("doc-1");
    assert.equal(noSub.status, 409);
    assert.equal(noSub.json.code, "NO_STRIPE_SUBSCRIPTION");
    // Guards run before Stripe too.
    const inactive = await cancel("doc-5");
    assert.equal(inactive.status, 409);
    assert.equal(inactive.json.code, "SUBSCRIPTION_NOT_ACTIVE");
  });

  it("guard helpers", () => {
    assert.equal(cancelSubscriptionConflict({ subscriptionStatus: "active" }, {}), null);
    assert.equal(
      cancelSubscriptionConflict({ subscriptionStatus: "active" }, { cancelAtPeriodEnd: true })?.code,
      "SUBSCRIPTION_ALREADY_CANCELED"
    );
    assert.equal(
      cancelSubscriptionConflict({ subscriptionStatus: "canceled" }, {})?.code,
      "SUBSCRIPTION_NOT_ACTIVE"
    );
    assert.equal(
      reactivateSubscriptionConflict({ subscriptionStatus: "active" }, { cancelAtPeriodEnd: true }),
      null
    );
    assert.equal(
      reactivateSubscriptionConflict({ subscriptionStatus: "active" }, {})?.code,
      "SUBSCRIPTION_NOT_CANCELED"
    );
    assert.equal(
      reactivateSubscriptionConflict({ subscriptionStatus: "past_due" }, { cancelAtPeriodEnd: true })?.code,
      "SUBSCRIPTION_NOT_ACTIVE"
    );
  });
});

describe("Stripe webhooks: customer.subscription.updated / deleted", () => {
  // Always in the future (a fixed date turned these tests into a time bomb once it passed).
  const periodEnd = Math.floor(Date.now() / 1000) + 30 * 86400;
  const periodEndIso = new Date(periodEnd * 1000).toISOString();

  function subEvent(
    id: string,
    type: "customer.subscription.updated" | "customer.subscription.deleted",
    sub: Record<string, unknown>,
    created = Math.floor(Date.now() / 1000)
  ) {
    return {
      id,
      type,
      created,
      data: {
        object: {
          id: "sub_doc1",
          status: "active",
          cancel_at_period_end: false,
          cancel_at: null,
          items: { data: [{ current_period_end: periodEnd }] },
          metadata: { doctorId: "doc-1" },
          ...sub,
        },
      },
    };
  }

  beforeEach(() => {
    setSubscriptionRecord("doc-1", {
      stripeSubscriptionId: "sub_doc1",
      renewsAt: new Date((periodEnd - 30 * 86400) * 1000).toISOString(),
    });
  });

  it("cancel_at_period_end=true → cancel-pending until the period end; false → renews", async () => {
    const res = await webhook(subEvent("evt_u1", "customer.subscription.updated", { cancel_at_period_end: true }));
    assert.equal(res.status, 200);
    let st = getDoctorBillingStatus("doc-1", new Date(Date.UTC(2026, 10, 1)))!;
    assert.equal(st.subscriptionStatus, "active");
    assert.equal(st.subscriptionCancelAtPeriodEnd, true);
    assert.equal(st.subscriptionEndsAt, periodEndIso);

    await webhook(subEvent("evt_u2", "customer.subscription.updated", { cancel_at_period_end: false }));
    st = getDoctorBillingStatus("doc-1", new Date(Date.UTC(2026, 10, 1)))!;
    assert.equal(st.subscriptionCancelAtPeriodEnd, false);
    assert.equal(st.subscriptionRenewsAt, periodEndIso);
  });

  it("Dashboard cancel_at date counts as cancel-pending ending on that date", async () => {
    const cancelAt = periodEnd - 5 * 86400;
    await webhook(subEvent("evt_u3", "customer.subscription.updated", { cancel_at: cancelAt }));
    const st = getDoctorBillingStatus("doc-1", new Date(Date.UTC(2026, 10, 1)))!;
    assert.equal(st.subscriptionCancelAtPeriodEnd, true);
    assert.equal(st.subscriptionEndsAt, new Date(cancelAt * 1000).toISOString());
  });

  it("maps past_due and canceled statuses", async () => {
    await webhook(subEvent("evt_u4", "customer.subscription.updated", { status: "past_due" }));
    assert.equal(getDoctor("doc-1")!.subscriptionStatus, "past_due");
    await webhook(subEvent("evt_u5", "customer.subscription.updated", { status: "active" }));
    assert.equal(getDoctor("doc-1")!.subscriptionStatus, "active");
    await webhook(subEvent("evt_u6", "customer.subscription.updated", { status: "canceled" }));
    assert.equal(getDoctor("doc-1")!.subscriptionStatus, "canceled");

    assert.equal(mapStripeSubscriptionStatus("trialing"), "active");
    assert.equal(mapStripeSubscriptionStatus("unpaid"), "past_due");
    assert.equal(mapStripeSubscriptionStatus("incomplete_expired"), "canceled");
    assert.equal(mapStripeSubscriptionStatus("incomplete"), null);
  });

  it("deleted → canceled and hidden; late events for that subscription are ignored", async () => {
    await webhook(subEvent("evt_u7", "customer.subscription.updated", { cancel_at_period_end: true }));
    assert.equal(await isPublic("doc-1"), true);

    const del = await webhook(subEvent("evt_d1", "customer.subscription.deleted", { status: "canceled" }));
    assert.equal(del.status, 200);
    assert.equal(getDoctor("doc-1")!.subscriptionStatus, "canceled");
    assert.equal(await isPublic("doc-1"), false);
    assert.equal(getSubscriptionRecord("doc-1").stripeSubscriptionId, null);

    // Redelivery is a duplicate.
    const again = await webhook(subEvent("evt_d1", "customer.subscription.deleted", { status: "canceled" }));
    assert.equal(again.json.duplicate, true);

    // A late "updated" (active) or invoice for the ended subscription doesn't revive it.
    await webhook(subEvent("evt_u8_late", "customer.subscription.updated", { status: "active" }));
    await webhook({
      id: "evt_inv_late",
      type: "invoice.paid",
      data: {
        object: {
          id: "in_late",
          parent: { subscription_details: { subscription: "sub_doc1", metadata: { doctorId: "doc-1" } } },
          lines: { data: [{ period: { end: periodEnd } }] },
        },
      },
    });
    assert.equal(getDoctor("doc-1")!.subscriptionStatus, "canceled");
    assert.ok(paymentEvents.some((e) => e.type === "customer.subscription.updated.subscription_already_ended"));
    assert.ok(paymentEvents.some((e) => e.type === "invoice.paid.subscription_ended"));
  });

  it("deleted after the lazy lapse already ran is a no-op", async () => {
    setSubscriptionRecord("doc-1", {
      cancelAtPeriodEnd: true,
      renewsAt: new Date(Date.now() - 1000).toISOString(),
    });
    assert.deepEqual(lapseEndedSubscriptions(), ["doc-1"]);
    const res = await webhook(subEvent("evt_d2", "customer.subscription.deleted", { status: "canceled" }));
    assert.equal(res.status, 200);
    assert.equal(getDoctor("doc-1")!.subscriptionStatus, "canceled");
  });

  it("events for another (duplicate) subscription don't touch the kept one", async () => {
    await webhook(
      subEvent("evt_other_del", "customer.subscription.deleted", { id: "sub_extra", status: "canceled" })
    );
    assert.equal(getDoctor("doc-1")!.subscriptionStatus, "active");
    assert.equal(getSubscriptionRecord("doc-1").stripeSubscriptionId, "sub_doc1");
    await webhook(
      subEvent("evt_other_upd", "customer.subscription.updated", { id: "sub_extra", cancel_at_period_end: true })
    );
    assert.notEqual(getSubscriptionRecord("doc-1").cancelAtPeriodEnd, true);
    assert.ok(paymentEvents.some((e) => e.type === "customer.subscription.deleted.other_subscription"));
  });

  it("out-of-order: an older updated event doesn't undo a newer one", async () => {
    const t = Math.floor(Date.now() / 1000);
    await webhook(subEvent("evt_new", "customer.subscription.updated", { cancel_at_period_end: true }, t));
    await webhook(subEvent("evt_old", "customer.subscription.updated", { cancel_at_period_end: false }, t - 60));
    assert.equal(getSubscriptionRecord("doc-1").cancelAtPeriodEnd, true);
    assert.ok(paymentEvents.some((e) => e.type === "customer.subscription.updated.stale_ignored"));
  });

  it("unknown subscription / doctor is logged and ignored", async () => {
    const res = await webhook(
      subEvent("evt_unknown", "customer.subscription.deleted", { id: "sub_nobody", metadata: {} })
    );
    assert.equal(res.status, 200);
    assert.ok(paymentEvents.some((e) => e.type === "customer.subscription.deleted.doctor_not_found"));
  });
});
