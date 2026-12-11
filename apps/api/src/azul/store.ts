/** Persistencia AZUL: Prisma (producción) o memoria (pruebas / modo fake). */
import type { AzulPayment, AzulSubscription, AzulTermsAcceptance, PrismaClient } from "@prisma/client";
import { useFakeData } from "../config/dataMode";
import { tokenDeletionKey } from "./tokenCleanup";
import { legacyPlan, syncLegacyCache } from "./legacy";

/** An AZUL subscription row. */
export type Sub = AzulSubscription;
/** An AZUL payment row. */
export type Pay = AzulPayment;
/** Fields of a subscription that can be updated. */
export type SubPatch = Partial<Omit<Sub, "id" | "createdAt" | "updatedAt">>;
type PayPatch = Partial<Omit<Pay, "id" | "createdAt" | "updatedAt">>;
type NewPay = Omit<Pay, "createdAt" | "updatedAt" | "status" | "attempt" | "isoCode" | "responseMessage" | "authorizationCode" | "rrn" | "azulOrderId" | "reference" | "receiptNumber" | "invoiceKind" | "refundOfId" | "paidAt" | "buyerTaxId" | "itbisRetainedCents" | "currency" | "provider" | "providerRef" | "providerLine"> & Partial<Pay>;

interface AzulStore {
  getSub(ownerType: string, ownerId: string): Promise<Sub | null>;
  getSubById(id: string): Promise<Sub | null>;
  upsertSub(ownerType: string, ownerId: string, create: Omit<Sub, "createdAt" | "updatedAt">, patch: SubPatch): Promise<Sub>;
  updateSub(id: string, patch: SubPatch): Promise<Sub>;
  approveCheckout(id: string, payment: PayPatch, subscription: SubPatch): Promise<{ payment: Pay; subscription: Sub; applied: boolean }>;
  listSubs(filter?: { status?: string[] }): Promise<Sub[]>;
  createPayment(p: NewPay): Promise<Pay | null>; // null = orderNumber ya existe (idempotencia)
  getPaymentByOrder(orderNumber: string): Promise<Pay | null>;
  getPayment(id: string): Promise<Pay | null>;
  updatePayment(id: string, patch: PayPatch): Promise<Pay>;
  listPayments(subscriptionId?: string, limit?: number): Promise<Pay[]>;
  addAcceptance(a: Omit<AzulTermsAcceptance, "acceptedAt">): Promise<void>;
  lastAcceptance(ownerType: string, ownerId: string): Promise<AzulTermsAcceptance | null>;
  countActiveAuxiliares(ownerType: string, ownerId: string): Promise<number>;
  getSetting(key: string): Promise<unknown>;
  listSettings(prefix: string, pendingOnly?: boolean): Promise<Array<{ key: string; value: unknown }>>;
  reconcileRefundedPeriod(id: string, start: Date, end: Date): Promise<void>;
  setSetting(key: string, value: unknown, by: string | null): Promise<void>;
}

const PAY_DEFAULTS = { status: "pending", attempt: 1, isoCode: null, responseMessage: null, authorizationCode: null, rrn: null, azulOrderId: null, reference: null, receiptNumber: null, invoiceKind: null, refundOfId: null, paidAt: null, buyerTaxId: null, itbisRetainedCents: 0, currency: "DOP", provider: "azul", providerRef: null, providerLine: null };

/** Columnas HandyPay de una suscripción nueva (AZUL las deja así). */
export const SUB_PROVIDER_DEFAULTS = { provider: "azul", hpPlanSubId: null, hpSeatsSubId: null, hpPlanStatus: null, hpSeatsStatus: null, hpSeatQty: 0, hpCustomerId: null } as const;

// A late return must never shorten a newer/prepaid period already committed.
const checkoutPeriod = (current: Sub, patch: SubPatch): SubPatch => ({ ...patch,
  ...(current.currentPeriodEnd && patch.currentPeriodEnd && current.currentPeriodEnd > patch.currentPeriodEnd
    ? { currentPeriodStart: current.currentPeriodStart, currentPeriodEnd: current.currentPeriodEnd } : {}) });

/** In-memory AZUL store (tests and demo mode). */
export class MemoryAzulStore implements AzulStore {
  subs = new Map<string, Sub>();
  pays = new Map<string, Pay>();
  acc: AzulTermsAcceptance[] = [];
  aux = new Map<string, number>();
  settings = new Map<string, unknown>();
  private checkoutQueue: Promise<unknown> = Promise.resolve();
  async getSub(t: string, o: string) { return [...this.subs.values()].find((s) => s.ownerType === t && s.ownerId === o) ?? null; }
  async getSubById(id: string) { return this.subs.get(id) ?? null; }
  async upsertSub(t: string, o: string, create: Omit<Sub, "createdAt" | "updatedAt">, patch: SubPatch) {
    const cur = await this.getSub(t, o);
    if (cur) return this.updateSub(cur.id, patch);
    const s = { ...create, createdAt: new Date(), updatedAt: new Date() } as Sub;
    this.subs.set(s.id, s);
    syncLegacyCache(s);
    return { ...s };
  }
  async updateSub(id: string, patch: SubPatch) {
    const s = this.subs.get(id);
    if (!s) throw new Error("sub no existe");
    Object.assign(s, patch, { updatedAt: new Date() });
    syncLegacyCache(s);
    return { ...s };
  }
  approveCheckout(id: string, paymentPatch: PayPatch, subscriptionPatch: SubPatch) {
    const run = this.checkoutQueue.then(async () => {
      const p = (await this.getPayment(id))!, sub = { ...(await this.getSubById(p.subscriptionId))! };
      if (p.status !== "pending") return { payment: p, subscription: sub, applied: false };
      const old = subscriptionPatch.dataVaultToken && sub.dataVaultToken !== subscriptionPatch.dataVaultToken ? sub.dataVaultToken : null;
      const key = old ? tokenDeletionKey(sub.id, old) : null, previousJob = key ? this.settings.get(key) : undefined;
      try {
        if (key) await this.setSetting(key, { subscriptionId: sub.id, token: old, attempts: 0, state: "pending" });
        const payment = await this.updatePayment(p.id, paymentPatch);
        const subscription = await this.updateSub(sub.id, checkoutPeriod(sub, subscriptionPatch));
        return { payment, subscription, applied: true };
      } catch (err) {
        this.pays.set(p.id, p); this.subs.set(sub.id, sub); syncLegacyCache(sub);
        if (key) {
          if (previousJob === undefined) this.settings.delete(key);
          else this.settings.set(key, previousJob);
        }
        throw err;
      }
    });
    this.checkoutQueue = run.catch(() => undefined);
    return run;
  }
  async listSubs(f?: { status?: string[] }) { return [...this.subs.values()].filter((s) => !f?.status || f.status.includes(s.status)).map((s) => ({ ...s })); }
  async createPayment(p: NewPay) {
    if ([...this.pays.values()].some((x) => x.orderNumber === p.orderNumber)) return null;
    const row = { ...PAY_DEFAULTS, ...p, createdAt: new Date(), updatedAt: new Date() } as Pay;
    this.pays.set(row.id, row);
    return { ...row };
  }
  async getPaymentByOrder(n: string) { const p = [...this.pays.values()].find((x) => x.orderNumber === n); return p ? { ...p } : null; }
  async getPayment(id: string) { const p = this.pays.get(id); return p ? { ...p } : null; }
  async updatePayment(id: string, patch: PayPatch) { const p = this.pays.get(id)!; Object.assign(p, patch, { updatedAt: new Date() }); return { ...p }; }
  async listPayments(subId?: string, limit = 200) { return [...this.pays.values()].filter((p) => !subId || p.subscriptionId === subId).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, limit); }
  async addAcceptance(a: Omit<AzulTermsAcceptance, "acceptedAt">) { this.acc.push({ ...a, acceptedAt: new Date() }); }
  async lastAcceptance(t: string, o: string) { return [...this.acc].reverse().find((a) => a.ownerType === t && a.ownerId === o) ?? null; }
  async countActiveAuxiliares(t: string, o: string) { return this.aux.get(`${t}:${o}`) ?? 0; }
  async getSetting(k: string) { return this.settings.get(k); }
  async listSettings(prefix: string, pendingOnly = false) { return [...this.settings].filter(([k, v]) => k.startsWith(prefix) && (!pendingOnly || (v as { state?: string })?.state === "pending")).map(([key, value]) => ({ key, value })); }
  async reconcileRefundedPeriod(id: string, start: Date, end: Date) {
    const s = this.subs.get(id);
    if (!s || +s.currentPeriodStart! !== +start || +s.currentPeriodEnd! !== +end) return;
    // Revert only this paid period, retaining any other unexpired payment (including prepaid time).
    const paid = [...this.pays.values()].filter((p) => p.subscriptionId === id && p.kind !== "refund" && p.status === "approved" && +p.periodEnd > Date.now()).sort((a, b) => +b.periodEnd - +a.periodEnd)[0];
    await this.updateSub(id, paid
      ? { status: "active", currentPeriodStart: paid.periodStart, currentPeriodEnd: paid.periodEnd, pastDueSince: null, nextRetryAt: null }
      : { status: "canceled", currentPeriodEnd: new Date(Math.min(Date.now(), +end)), cancelAtPeriodEnd: false, pastDueSince: null, nextRetryAt: null });
  }
  async setSetting(k: string, v: unknown) { this.settings.set(k, v); }
}

/** Postgres AZUL store. */
export class PrismaAzulStore implements AzulStore {
  constructor(private db: () => PrismaClient) {}
  getSub(ownerType: string, ownerId: string) { return this.db().azulSubscription.findUnique({ where: { ownerType_ownerId: { ownerType, ownerId } } }); }
  getSubById(id: string) { return this.db().azulSubscription.findUnique({ where: { id } }); }
  private async writeSub(write: (tx: Omit<PrismaClient, "$connect" | "$disconnect" | "$on" | "$transaction" | "$use" | "$extends">) => Promise<Sub>): Promise<Sub> {
    const s = await this.db().$transaction(async (tx) => {
      const s = await write(tx);
      if (s.ownerType === "doctor") await tx.doctor.updateMany({ where: { id: s.ownerId }, data: legacyPlan(s) }); // updateMany: un dueño sin fila de médico (p. ej. el de prueba de HandyPay) no debe romper el webhook
      return s;
    });
    syncLegacyCache(s);
    return s;
  }
  upsertSub(ownerType: string, ownerId: string, create: Omit<Sub, "createdAt" | "updatedAt">, patch: SubPatch) {
    return this.writeSub((tx) => tx.azulSubscription.upsert({ where: { ownerType_ownerId: { ownerType, ownerId } }, create, update: patch }));
  }
  updateSub(id: string, patch: SubPatch) {
    return this.writeSub((tx) => tx.azulSubscription.update({ where: { id }, data: patch }));
  }
  async approveCheckout(id: string, paymentPatch: PayPatch, subscriptionPatch: SubPatch) {
    let payment!: Pay, applied = false;
    const subscription = await this.writeSub(async (tx) => {
      // All approvals serialize on the current subscription, not the callback's stale snapshot.
      const initial = await tx.azulPayment.findUniqueOrThrow({ where: { id } });
      await tx.$queryRaw`SELECT id FROM azul_subscriptions WHERE id = ${initial.subscriptionId} FOR UPDATE`;
      payment = await tx.azulPayment.findUniqueOrThrow({ where: { id } });
      const sub = await tx.azulSubscription.findUniqueOrThrow({ where: { id: payment.subscriptionId } });
      if (payment.status !== "pending") return sub;
      const old = subscriptionPatch.dataVaultToken && sub.dataVaultToken !== subscriptionPatch.dataVaultToken ? sub.dataVaultToken : null;
      if (old) {
        const key = tokenDeletionKey(sub.id, old), value = { subscriptionId: sub.id, token: old, attempts: 0, state: "pending" };
        await tx.azulSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
      }
      payment = await tx.azulPayment.update({ where: { id }, data: paymentPatch });
      applied = true;
      return tx.azulSubscription.update({ where: { id: sub.id }, data: checkoutPeriod(sub, subscriptionPatch) });
    });
    return { payment, subscription, applied };
  }
  listSubs(f?: { status?: string[] }) { return this.db().azulSubscription.findMany({ where: f?.status ? { status: { in: f.status } } : {}, orderBy: { createdAt: "desc" }, take: 1000 }); }
  async createPayment(p: NewPay) {
    try {
      return await this.db().azulPayment.create({ data: p });
    } catch (e) {
      if ((e as { code?: string }).code === "P2002") return null;
      throw e;
    }
  }
  getPaymentByOrder(orderNumber: string) { return this.db().azulPayment.findUnique({ where: { orderNumber } }); }
  getPayment(id: string) { return this.db().azulPayment.findUnique({ where: { id } }); }
  updatePayment(id: string, patch: PayPatch) { return this.db().azulPayment.update({ where: { id }, data: patch }); }
  listPayments(subscriptionId?: string, limit = 200) { return this.db().azulPayment.findMany({ where: subscriptionId ? { subscriptionId } : {}, orderBy: { createdAt: "desc" }, take: limit }); }
  async addAcceptance(a: Omit<AzulTermsAcceptance, "acceptedAt">) { await this.db().azulTermsAcceptance.create({ data: a }); }
  lastAcceptance(ownerType: string, ownerId: string) { return this.db().azulTermsAcceptance.findFirst({ where: { ownerType, ownerId }, orderBy: { acceptedAt: "desc" } }); }
  countActiveAuxiliares(ownerType: string, ownerId: string) { return this.db().staffMembership.count({ where: { ownerType, ownerId, kind: "auxiliar", status: "activo" } }); }
  async listSettings(prefix: string, pendingOnly = false) { return this.db().azulSetting.findMany({ where: { key: { startsWith: prefix }, ...(pendingOnly ? { value: { path: ["state"], equals: "pending" } } : {}) }, select: { key: true, value: true }, take: 1000 }); }
  async reconcileRefundedPeriod(id: string, start: Date, end: Date) {
    await this.writeSub(async (tx) => {
      await tx.$queryRaw`SELECT id FROM azul_subscriptions WHERE id = ${id} FOR UPDATE`;
      const s = await tx.azulSubscription.findUniqueOrThrow({ where: { id } });
      if (+s.currentPeriodStart! !== +start || +s.currentPeriodEnd! !== +end) return s;
      const paid = await tx.azulPayment.findFirst({ where: { subscriptionId: id, kind: { not: "refund" }, status: "approved", periodEnd: { gt: new Date() } }, orderBy: { periodEnd: "desc" } });
      return tx.azulSubscription.update({ where: { id }, data: paid
        ? { status: "active", currentPeriodStart: paid.periodStart, currentPeriodEnd: paid.periodEnd, pastDueSince: null, nextRetryAt: null }
        : { status: "canceled", currentPeriodEnd: new Date(Math.min(Date.now(), +end)), cancelAtPeriodEnd: false, pastDueSince: null, nextRetryAt: null } });
    });
  }
  async getSetting(key: string) { return (await this.db().azulSetting.findUnique({ where: { key } }))?.value; }
  async setSetting(key: string, value: unknown, by: string | null) {
    await this.db().azulSetting.upsert({ where: { key }, create: { key, value: value as object, updatedBy: by }, update: { value: value as object, updatedBy: by } });
  }
}

let store: AzulStore | null = null;
/** Current AZUL store. */
export function azulStore(): AzulStore {
  if (!store) {
    store = useFakeData
      ? new MemoryAzulStore()
      : new PrismaAzulStore(() => (require("../db/prisma") as typeof import("../db/prisma")).prisma);  
  }
  return store;
}
/** Test hook: replaces the AZUL store. */
export function setAzulStoreForTests(s: AzulStore | null): void {
  store = s;
}
