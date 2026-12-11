/**
 * Routes for DoctoresRD's own e-CFs:
 *  - /doctors/me/ecf            doctor: list, PDF, XML, buyer RNC/cédula for future receipts.
 *  - /ecf-export/v1             Financial Expert (read-only): list with date filters + XML/PDF download.
 *                               Bearer ECF_EXPORT_TOKEN (Worker secret). Wrong/missing token → 404.
 *  - /admin/platform-ecf        admin: status + simulated HandyPay confirmation (test environments only).
 * No e-CF reception or commercial-approval endpoints exist here (issuing only).
 */
import { randomUUID, timingSafeEqual } from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import { requireDoctorAuth } from "../middleware/auth";
import { doctors, getDoctor } from "../data/fake";
import { findDoctorCredByEmail } from "../data/authStore";
import { azulStore, SUB_PROVIDER_DEFAULTS } from "../azul/store";
import { hpUnitCents } from "@doctoresrd/shared";
import { processEvent } from "../handypay/service";
import { ecfBindings } from "./bindings";
import { byId, listByOwner, listRange, type EcfRow } from "./store";
import { buyerTaxIdFor, getPdf, platformEnvironment, processOne, publicEcf, setBuyerTaxId } from "./service";

type H = (req: Request, res: Response) => Promise<unknown>;
/** Wraps an async handler so errors reach Express. */
const wrap = (h: H) => (req: Request, res: Response, next: NextFunction) => {
  h(req, res).catch((e) => {
    const s = (e as { status?: number }).status;
    if (s && s < 500) return void res.status(s).json({ error: (e as Error).message, code: (e as { code?: string }).code });
    next(e);
  });
};
/** Sends 503 when the D1/KV bindings are missing; returns the bindings otherwise. */
function need(res: Response) {
  const b = ecfBindings();
  if (!b) res.status(503).json({ error: "Comprobantes fiscales no disponibles en este servidor.", code: "ECF_STORAGE_UNAVAILABLE" });
  return b;
}
/** Download name: RNC + e-NCF, marked -PRUEBA outside production. */
const fileBase = (r: EcfRow) => `${r.emisor_rnc}${r.encf}${r.environment === "ecf" ? "" : "-PRUEBA"}`;
/** Sends the receipt PDF. */
async function sendPdf(res: Response, r: EcfRow) {
  const b = ecfBindings()!;
  const pdf = await getPdf(b, r);
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${fileBase(r)}.pdf"`);
  res.setHeader("Cache-Control", "private, no-store");
  res.end(Buffer.from(pdf));
}
/** Sends the signed e-CF or RFCE XML. */
function sendXml(res: Response, r: EcfRow, which: "ecf" | "rfce" = "ecf") {
  const xml = which === "rfce" ? r.signed_rfce_xml : r.signed_xml;
  if (!xml) return void res.status(404).json({ error: "El XML aún no está disponible.", code: "XML_NOT_READY" });
  res.setHeader("Content-Type", "application/xml; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${fileBase(r)}${which === "rfce" ? "-RFCE" : ""}.xml"`);
  res.setHeader("Cache-Control", "private, no-store");
  res.end(xml);
}

/** Routes for the receipts DoctoresRD issues to its own subscribers. */
export function doctorEcfRouter(): Router {
  const r = Router();
  r.use(requireDoctorAuth);
  /** The subscriber's receipts. */
  r.get("/", wrap(async (req, res) => {
    const b = need(res); if (!b) return;
    const id = req.auth!.sub;
    const rows = await listByOwner(b.db, "doctor", id);
    const taxId = await buyerTaxIdFor({ ownerType: "doctor", ownerId: id, buyerTaxId: (await azulStore().getSub("doctor", id))?.buyerTaxId ?? null });
    res.json({ receipts: rows.map(publicEcf), buyerTaxId: taxId });
  }));
  /** Sets the RNC/cédula printed on future receipts. */
  r.put("/tax-id", wrap(async (req, res) => {
    const v = typeof req.body?.taxId === "string" ? req.body.taxId.trim() : "";
    res.json({ buyerTaxId: await setBuyerTaxId("doctor", req.auth!.sub, v || null, req.auth!.sub) });
  }));
  const own = async (req: Request, res: Response) => {
    const b = need(res); if (!b) return null;
    const row = await byId(b.db, String(req.params.id));
    if (!row || row.owner_type !== "doctor" || row.owner_id !== req.auth!.sub) { res.status(404).json({ error: "No encontrado.", code: "NOT_FOUND" }); return null; }
    return row;
  };
  /** Receipt PDF. */
  r.get("/:id/pdf", wrap(async (req, res) => { const row = await own(req, res); if (row) await sendPdf(res, row); }));
  /** Receipt XML. */
  r.get("/:id/xml", wrap(async (req, res) => { const row = await own(req, res); if (row) sendXml(res, row); }));
  return r;
}

/** Checks the export bearer token with a timing-safe compare. */
function tokenOk(req: Request): boolean {
  const want = process.env.ECF_EXPORT_TOKEN ?? "";
  const got = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
  const a = Buffer.from(got), b = Buffer.from(want);
  return want.length >= 32 && a.length === b.length && timingSafeEqual(a, b);
}
/** YYYY-MM-DD or null. */
const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
/** Date filters are DR calendar days (UTC-4): from=2026-11-01&to=2026-11-30 (inclusive). */
const drStart = (d: string) => new Date(`${d}T04:00:00.000Z`).toISOString();
/** Start of the next Dominican day (UTC-4) as ISO, for exclusive ranges. */
const drEndExclusive = (d: string) => new Date(new Date(`${d}T04:00:00.000Z`).getTime() + 86_400_000).toISOString();

/** Token-protected export (accounting) and admin retry routes. */
export function exportEcfRouter(): Router {
  const r = Router();
  r.use((req, res, next) => (tokenOk(req) ? next() : void res.status(404).json({ error: "No encontrado." })));
  r.use((_req, res, next) => { res.setHeader("Cache-Control", "no-store"); res.setHeader("X-Robots-Tag", "noindex"); next(); });
  /** Receipts in a date range. */
  r.get("/docs", wrap(async (req, res) => {
    const b = need(res); if (!b) return;
    const from = day(req.query.from), to = day(req.query.to);
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 200)), offset = Math.max(0, Number(req.query.offset) || 0);
    const env = typeof req.query.environment === "string" ? req.query.environment : null;
    const rows = await listRange(b.db, { from: from ? drStart(from) : null, to: to ? drEndExclusive(to) : null, environment: env, limit, offset });
    const base = `${(process.env.PUBLIC_API_URL || `${req.protocol}://${req.get("host")}`).replace(/\/$/, "")}${req.baseUrl}`;
    res.json({
      count: rows.length, limit, offset, nextOffset: rows.length === limit ? offset + limit : null,
      docs: rows.map((x) => ({
        id: x.id, encf: x.encf, ecfType: x.ecf_type, environment: x.environment, testCopy: x.environment !== "ecf", simulated: !!x.simulated,
        issuedAt: x.issued_at, emisorRnc: x.emisor_rnc, emisorName: x.emisor_name, buyerTaxId: x.buyer_tax_id, buyerName: x.buyer_name,
        description: x.description, quantity: x.quantity,
        dop: { net: x.net_cents / 100, itbis: x.itbis_cents / 100, total: x.total_cents / 100 },
        charged: { currency: x.currency, net: x.orig_net_cents / 100, itbis: x.orig_itbis_cents / 100, total: x.orig_total_cents / 100, rate: x.rate },
        status: x.status, trackId: x.track_id, dgiiMessage: x.dgii_message, lastError: x.last_error, securityCode: x.security_code, signedAt: x.signed_at,
        paymentId: x.payment_id, ownerType: x.owner_type, ownerId: x.owner_id,
        xmlUrl: x.signed_xml ? `${base}/docs/${x.id}/xml` : null, rfceXmlUrl: x.signed_rfce_xml ? `${base}/docs/${x.id}/rfce.xml` : null, pdfUrl: x.signed_xml ? `${base}/docs/${x.id}/pdf` : null,
      })),
    });
  }));
  const one = async (req: Request, res: Response) => {
    const b = need(res); if (!b) return null;
    const row = await byId(b.db, String(req.params.id));
    if (!row) res.status(404).json({ error: "No encontrado." });
    return row;
  };
  /** Signed XML. */
  r.get("/docs/:id/xml", wrap(async (req, res) => { const row = await one(req, res); if (row) sendXml(res, row); }));
  /** RFCE summary XML. */
  r.get("/docs/:id/rfce.xml", wrap(async (req, res) => { const row = await one(req, res); if (row) sendXml(res, row, "rfce"); }));
  /** PDF. */
  r.get("/docs/:id/pdf", wrap(async (req, res) => { const row = await one(req, res); if (row) await sendPdf(res, row); }));
  return r;
}

/** Admin (behind requireAdminAuth). */
export function adminPlatformEcfRouter(): Router {
  const r = Router();
  /** Admin: recent receipts. */
  r.get("/", wrap(async (_req, res) => {
    const b = need(res); if (!b) return;
    const rows = await listRange(b.db, { limit: 100, offset: 0 });
    res.json({ environment: platformEnvironment(), docs: rows.map((x) => ({ ...publicEcf(x), trackId: x.track_id, dgiiMessage: x.dgii_message, lastError: x.last_error, attempts: x.attempts, ownerId: x.owner_id, simulated: !!x.simulated })) });
  }));
  /** Admin: retries a failed receipt. */
  r.post("/:id/retry", wrap(async (req, res) => {
    const b = need(res); if (!b) return;
    const row = await processOne(String(req.params.id), b);
    if (!row) return void res.status(404).json({ error: "No encontrado." });
    res.json({ ...publicEcf(row), trackId: row.track_id, dgiiMessage: row.dgii_message, lastError: row.last_error, attempts: row.attempts });
  }));
  /**
   * Simulated HandyPay confirmation through the REAL webhook pipeline (processEvent → settlePaid → e-CF).
   * Test environments only: refused when this API would issue to production DGII.
   * Body: { doctorEmail | doctorId, buyerTaxId?: string|null, eventId?: string, sessionId?: string }.
   */
  r.post("/simulate-handypay", wrap(async (req, res) => {
    if (platformEnvironment() === "ecf") return void res.status(409).json({ error: "Simulación no permitida con la DGII de producción.", code: "PROD" });
    const body = req.body ?? {};
    const email = typeof body.doctorEmail === "string" ? body.doctorEmail.trim().toLowerCase() : "";
    const doctorId = body.doctorId ? String(body.doctorId) : findDoctorCredByEmail(email)?.doctorId ?? doctors.find((d) => (d.email ?? "").toLowerCase() === email)?.id;
    const doctor = doctorId ? getDoctor(doctorId) : undefined;
    if (!doctor) return void res.status(404).json({ error: "Doctor no encontrado.", code: "NOT_FOUND" });
    const st = azulStore();
    if ("buyerTaxId" in body) await setBuyerTaxId("doctor", doctor.id, body.buyerTaxId ? String(body.buyerTaxId) : null, "admin-simulation");
    let sub = await st.getSub("doctor", doctor.id);
    if (!sub) {
      sub = await st.upsertSub("doctor", doctor.id, {
        id: randomUUID(), ownerType: "doctor", ownerId: doctor.id, interval: "monthly", status: "pending", cancelAtPeriodEnd: false, currentPeriodStart: null, currentPeriodEnd: null,
        dataVaultToken: null, cardLast4: null, cardBrand: null, tokenExpiry: null, failedAttempts: 0, pastDueSince: null, nextRetryAt: null, billingEmail: doctor.email ?? null, buyerTaxId: null,
        ...SUB_PROVIDER_DEFAULTS, provider: "handypay",
      }, { provider: "handypay" });
    } else if (sub.provider !== "handypay") {
      sub = await st.updateSub(sub.id, { provider: "handypay" });
    }
    const rand = () => randomUUID().replace(/-/g, "").slice(0, 20);
    const evtId = typeof body.eventId === "string" && body.eventId.startsWith("evt_sim_") ? body.eventId : `evt_sim_${rand()}`;
    const meta = { drdSubscriptionId: sub.id, ownerType: "doctor", ownerId: doctor.id, line: "plan", plan: "doctor", interval: "monthly", quantity: "1", simulated: "1" };
    const amount = hpUnitCents("plan", "monthly") ?? 6000;
    const now = Math.floor(Date.now() / 1000);
    const live = sub.hpPlanSubId && ["active", "past_due"].includes(sub.hpPlanStatus ?? "");
    // First simulated payment = checkout; later ones = renewal invoice of the same plan line (as HandyPay would send).
    const docId = typeof body.sessionId === "string" && /^(cs|in)_sim_/.test(body.sessionId) ? body.sessionId : live ? `in_sim_${rand()}` : `cs_sim_${rand()}`;
    const hpSubId = live ? sub.hpPlanSubId! : `sub_sim_${sub.id.replace(/-/g, "").slice(0, 16)}`;
    const sid = docId;
    // A renewal pays the NEXT period (otherwise it is the checkout's own first invoice and is adopted, not a new payment).
    const renewFrom = Math.max(now, Math.floor((sub.currentPeriodEnd?.getTime() ?? Date.now()) / 1000));
    const event = docId.startsWith("in_")
      ? { id: evtId, type: "invoice.paid", created: now, livemode: false, data: { object: {
          id: docId, object: "invoice", amount_paid: amount, currency: "usd", subscription: hpSubId, payment_intent: `pi_sim_${rand()}`,
          lines: { data: [{ quantity: 1, period: { start: renewFrom, end: renewFrom + 30 * 86_400 }, metadata: meta }] }, metadata: meta,
        } } }
      : { id: evtId, type: "checkout.session.completed", created: now, livemode: false, data: { object: {
          id: docId, object: "checkout.session", payment_status: "paid", amount_total: amount, currency: "usd", customer: `cus_sim_${doctor.id.slice(0, 8)}`,
          subscription: hpSubId, metadata: meta,
        } } };
    const out = await processEvent(event);
    const pay = await st.getPaymentByOrder(`HP-${sid}`);
    const b = ecfBindings();
    let row = pay && b ? await (await import("./store")).byPayment(b.db, pay.id) : null;
    if (row && b && !["aceptado", "aceptado_condicional", "rechazado"].includes(row.status)) row = (await processOne(row.id, b)) ?? row;
    res.json({ webhook: out, eventId: evtId, sessionId: sid, paymentId: pay?.id ?? null, ecf: row ? { ...publicEcf(row), trackId: row.track_id, dgiiMessage: row.dgii_message, lastError: row.last_error, attempts: row.attempts, simulated: !!row.simulated } : null });
  }));
  return r;
}
