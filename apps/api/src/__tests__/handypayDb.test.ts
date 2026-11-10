/** HandyPay contra Postgres real: migración, idempotencia de eventos (PK), columnas nuevas y flujo pago → fallo → pago. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { PrismaClient } from "@prisma/client";
import { PrismaAzulStore, setAzulStoreForTests } from "../azul/store";
import { PrismaHpEventStore, setHpEventStoreForTests } from "../handypay/events";
import { processEvent, startCheckout } from "../handypay/service";
import { setHandypayTransportForTests } from "../handypay/client";
import * as F from "./fixtures/handypay/events";

const DB_URL = process.env.TEST_DATABASE_URL;

describe("HandyPay (Postgres)", { skip: !DB_URL && "TEST_DATABASE_URL not set" }, () => {
  const db = new PrismaClient({ datasources: { db: { url: DB_URL } } });
  const saved: Record<string, string | undefined> = {};
  const ENV: Record<string, string> = { BILLING_MODE: "handypay", FREE_MODE: "0", HANDYPAY_MODE: "test", HANDYPAY_API_KEY: "hp_test_db", HANDYPAY_WEBHOOK_SECRET: "s", FRONTEND_URL: "https://web.test" };
  const instId = `inst-hp-${randomBytes(4).toString("hex")}`;
  before(() => {
    for (const [k, v] of Object.entries(ENV)) { saved[k] = process.env[k]; process.env[k] = v; }
    const store = new PrismaAzulStore(() => db);
    (store as unknown as { countActiveAuxiliares: () => Promise<number> }).countActiveAuxiliares = async () => 3;
    setAzulStoreForTests(store);
    setHpEventStoreForTests(new PrismaHpEventStore(() => db));
    setHandypayTransportForTests(async (_u, init) => ({ status: 200, json: { success: true, data: { id: `cs_db_${randomBytes(3).toString("hex")}`, url: "https://checkout.handypay.test/x", echo: init.body ? 1 : 0 } } }));
  });
  after(async () => {
    for (const k of Object.keys(ENV)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
    setAzulStoreForTests(null); setHpEventStoreForTests(null); setHandypayTransportForTests(null);
    await db.$disconnect();
  });

  it("evento: PK impide doble proceso; fallido se reintenta", async () => {
    const ev = new PrismaHpEventStore(() => db);
    const id = `evt_db_${randomBytes(4).toString("hex")}`;
    assert.equal(await ev.claim(id, "invoice.paid", new Date()), "new");
    assert.equal(await ev.claim(id, "invoice.paid", new Date()), "retry");
    await ev.finish(id, "failed", "x");
    assert.equal(await ev.claim(id, "invoice.paid", new Date()), "retry");
    await ev.finish(id, "processed");
    assert.equal(await ev.claim(id, "invoice.paid", new Date()), "duplicate");
  });

  it("institución: checkout → enlazado → pagado (USD) → fallido → pagado; duplicado sin efectos", async () => {
    const o = { ownerType: "institution" as const, ownerId: instId };
    const c = await startCheckout({ ...o, actorId: "u", interval: "monthly", acceptTerms: true, email: "i@example.com" });
    const sub = (await db.azulSubscription.findUnique({ where: { ownerType_ownerId: o } }))!;
    assert.equal(sub.provider, "handypay");
    const meta: F.Meta = { drdSubscriptionId: sub.id, ownerType: "institution", ownerId: instId, line: "seats" };
    const hpSub = `sub_db_${randomBytes(3).toString("hex")}`;
    await processEvent(F.checkoutCompleted({ sessionId: c.sessionId!, subId: hpSub, meta }));
    const inv = `in_db_${randomBytes(3).toString("hex")}`;
    const paid = F.invoicePaid({ invoiceId: inv, subId: hpSub, amount: 3540, quantity: 3, meta, pi: `pi_${inv}` });
    assert.equal((await processEvent(paid)).body.result, "paid");
    assert.equal((await processEvent(paid)).body.duplicate, true);
    let s = (await db.azulSubscription.findUnique({ where: { id: sub.id } }))!;
    assert.equal(s.status, "active");
    assert.equal(s.hpSeatsSubId, hpSub);
    assert.equal(s.hpSeatQty, 3);
    const pays = await db.azulPayment.findMany({ where: { subscriptionId: sub.id } });
    assert.equal(pays.length, 1);
    assert.equal(pays[0].currency, "USD");
    assert.equal(pays[0].totalCents, 3540);
    assert.equal(pays[0].itbisCents, 540);
    assert.match(pays[0].receiptNumber!, /^DRD-R-/);
    await processEvent(F.invoiceFailed({ invoiceId: `${inv}_2`, subId: hpSub, amount: 3540, meta }));
    s = (await db.azulSubscription.findUnique({ where: { id: sub.id } }))!;
    assert.equal(s.status, "past_due");
    await processEvent(F.invoicePaid({ invoiceId: `${inv}_2`, subId: hpSub, amount: 3540, quantity: 3, meta, pi: `pi_${inv}_2` }));
    s = (await db.azulSubscription.findUnique({ where: { id: sub.id } }))!;
    assert.equal(s.status, "active");
    assert.equal(s.pastDueSince, null);
    await db.azulPayment.deleteMany({ where: { subscriptionId: sub.id } });
    await db.azulSubscription.delete({ where: { id: sub.id } });
  });
});
