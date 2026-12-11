/** Fase 4 — pagos, envío a ARS (manual asistido), glosas, CxC y recordatorios. */
import type { Request, Router } from "express";
import { ctx, entityOf, factAudit, FactError, invalid, notFound, requireOwner, requirePerm, wrap } from "./context";
import { factDb } from "./db";
import { FACT_PERMS } from "./permissions";
import { ledgerFor, receivables, registerPayment, reminders, resolveGlosa } from "./payments";
import { parseMoneyCents } from "./text";

const P = FACT_PERMS;
/** Trimmed text up to max chars, or null. */
const str = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
/** Parses a YYYY-MM-DD date. */
const day = (v: unknown, label: string) => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw invalid(`${label}: fecha inválida (AAAA-MM-DD).`);
  const d = new Date(`${v}T12:00:00-04:00`);
  if (d.getTime() > Date.now() + 86_400_000) throw invalid(`${label}: no puede ser futura.`);
  return d;
};
/** "kind:id" of the acting user. */
const actorId = (req: Request) => `${ctx(req).actor.kind}:${ctx(req).actor.id}`;
/** Loads an encounter after a permission check. */
async function enc(req: Request, perm: string, id = req.params.id) {
  const e = entityOf(req);
  const x = await factDb().factEncounter.findFirst({ where: { id, entityId: e.id } });
  if (!x) throw notFound();
  await requirePerm(req, perm, x.professionalId);
  return x;
}
const CHANNELS = ["portal", "correo", "fisico", "otro"];

/** Payments, receivables and reminder routes. */
export function pagosRoutes(r: Router): void {
  /** Charges and payments of an encounter. */
  r.get("/encuentros/:id/cobros", wrap(async (req, res) => {
    const x = await enc(req, P.ver);
    const db = factDb();
    const [payments, glosas] = await Promise.all([
      db.factPayment.findMany({ where: { encounterId: x.id }, orderBy: { paidAt: "asc" } }),
      db.factGlosa.findMany({ where: { encounterId: x.id }, include: { events: { orderBy: { at: "asc" } } }, orderBy: { createdAt: "asc" } }),
    ]);
    res.json({ ledger: x.status === "sin_facturar" ? null : await ledgerFor(db, x.id), payments, glosas, sent: { at: x.arsSentAt, channel: x.arsSentChannel, reference: x.arsSentReference } });
  }));

  /** Registers a payment. */
  r.post("/encuentros/:id/pagos", wrap(async (req, res) => {
    const x = await enc(req, P.pagos);
    const b = req.body ?? {};
    const payer = b.payer === "ars" ? "ars" : b.payer === "paciente" ? "paciente" : null;
    if (!payer) throw invalid("Indica quién paga (paciente o ars).");
    if (payer === "ars" && !x.arsId) throw invalid("El encuentro no tiene ARS.");
    const amountCents = parseMoneyCents(String(b.amount ?? ""));
    if (amountCents === null || amountCents > 1e10) throw invalid("Monto inválido.");
    const out = await registerPayment(factDb(), x.entityId, x.id, {
      payer, method: String(b.method ?? ""), amountCents, paidAt: day(b.paidAt, "Fecha"), reference: str(b.reference, 80), batch: str(b.batch, 80), glosaReason: str(b.glosaReason, 500),
    }, actorId(req));
    await factAudit(req, ctx(req), "fact.pago.registrado", { object: x.id, after: { paymentId: out.payment?.id ?? null, payer, amountCents, glosaId: out.glosa?.id ?? null, glosaCents: out.glosa?.amountCents ?? 0, status: out.ledger.status } });
    res.status(201).json(out);
  }));

  const markSent = async (req: Request, id: string, b: Record<string, unknown>) => {
    const x = await enc(req, P.reclamos, id);
    if (!x.arsId) throw new FactError(409, "SIN_ARS", "El encuentro no tiene ARS.");
    if (x.status === "sin_facturar" || x.status === "anulado") throw new FactError(409, "NO_CONFIRMADO", "Confirma el encuentro antes de enviarlo.");
    const channel = CHANNELS.includes(String(b.channel)) ? String(b.channel) : null;
    if (!channel) throw invalid("Medio de envío inválido.");
    const data = { arsSentAt: day(b.sentAt, "Fecha de envío"), arsSentChannel: channel, arsSentReference: str(b.reference, 80) };
    await factDb().factEncounter.update({ where: { id: x.id }, data: { ...data, ...(x.status === "confirmado" ? { status: "enviado_ars" } : {}) } });
    await factAudit(req, ctx(req), "fact.reclamo.enviado", { object: x.id, after: { channel, sentAt: data.arsSentAt } });
    return { id: x.id, ok: true as const };
  };
  /** Marks an encounter as sent to the ARS. */
  r.post("/encuentros/:id/enviado", wrap(async (req, res) => res.json(await markSent(req, req.params.id, req.body ?? {}))));
  /** Marks several encounters as sent. */
  r.post("/encuentros/enviado-lote", wrap(async (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? (req.body.ids as unknown[]).filter((x): x is string => typeof x === "string").slice(0, 200) : [];
    if (!ids.length) throw invalid("Selecciona encuentros.");
    const results = [];
    for (const id of ids) {
      try { results.push(await markSent(req, id, req.body)); } catch (e) {
        if (e instanceof FactError && e.status !== 400) results.push({ id, ok: false, code: e.code }); else throw e;
      }
    }
    res.json({ results });
  }));

  /** Changes a glosa's status. */
  r.post("/glosas/:id/estado", wrap(async (req, res) => {
    const e = entityOf(req);
    const g = await factDb().factGlosa.findFirst({ where: { id: req.params.id, entityId: e.id } });
    if (!g) throw notFound();
    await enc(req, P.pagos, g.encounterId);
    const to = String(req.body?.status ?? "");
    const out = await resolveGlosa(factDb(), e.id, g.id, to, str(req.body?.note, 500), actorId(req));
    await factAudit(req, ctx(req), "fact.glosa.estado", { object: g.id, before: { status: g.status }, after: { status: to, encounterId: g.encounterId } });
    res.json(out);
  }));

  /** Accounts receivable with aging. */
  r.get("/cxc", wrap(async (req, res) => {
    const e = entityOf(req);
    await requirePerm(req, P.dashboards);
    const asOf = typeof req.query.corte === "string" ? day(req.query.corte, "Corte") : new Date();
    res.json({ asOf, rows: await receivables(factDb(), e.id, asOf) });
  }));

  /** Payment reminder settings and pending reminders. */
  r.get("/recordatorios", wrap(async (req, res) => {
    const e = entityOf(req);
    await requirePerm(req, P.reclamos);
    res.json(await reminders(factDb(), e.id, (e.settings ?? {}) as Record<string, unknown>, new Date()));
  }));

  /** Ajustes de la entidad (solo propietario). Claves conocidas, validadas. */
  r.patch("/entidad/ajustes", wrap(async (req, res) => {
    const e = entityOf(req);
    requireOwner(req);
    const next = { ...((e.settings ?? {}) as Record<string, unknown>), ...parseSettings(req.body ?? {}) };
    await factDb().factBillingEntity.update({ where: { id: e.id }, data: { settings: next as object } });
    await factAudit(req, ctx(req), "fact.entidad.ajustes", { object: e.id, after: { keys: Object.keys(req.body ?? {}).filter((k) => k in SETTINGS) } });
    res.json({ settings: next });
  }));
}

/** Registry of entity settings; later phases add keys. */
const SETTINGS: Record<string, (v: unknown) => unknown> = {
  recordatorioEnvioDias: (v) => intIn(v, 1, 365),
  recordatorioCobroDias: (v) => intIn(v, 1, 365),
  // Tipos de e-CF: los define la entidad con su contador (no se asumen). Dos dígitos.
  ecfTipoPaciente: ecfType, ecfTipoArs: ecfType, ecfTipoNotaCredito: ecfType,
  retencionAnios: (v) => intIn(v, 10, 30),
  // 5B — opciones DGII (enumeraciones de los XSD oficiales v1.0). Decisiones de negocio: las elige la entidad.
  ecfTipoIngresos: (v) => oneOf(v, ["01", "02", "03", "04", "05", "06"], "Tipo de ingresos"),
  ecfTipoPagoPaciente: (v) => oneOf(v, ["1", "2", "3"], "Tipo de pago"),
  ecfTipoPagoArs: (v) => oneOf(v, ["1", "2", "3"], "Tipo de pago"),
  ecfIndicadorFacturacion: (v) => oneOf(v, ["4"], "Indicador de facturación (solo 4 = exento soportado)"),
  ecfBienServicio: (v) => oneOf(v, ["1", "2"], "Bien o servicio"),
  emitirAutomatico: (v) => { if (typeof v !== "boolean") throw invalid("Valor inválido."); return v; },
  arsRnc: (v) => {
    if (!v || typeof v !== "object" || Array.isArray(v)) throw invalid("RNC por ARS inválido.");
    const out: Record<string, string> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      const d = String(x ?? "").replace(/\D/g, "");
      if (d && d.length !== 9 && d.length !== 11) throw invalid("RNC de ARS inválido (9 u 11 dígitos).");
      if (d) out[k.slice(0, 60)] = d;
    }
    return out;
  },
};
/** Value must be one of allowed (throws otherwise). */
function oneOf(v: unknown, allowed: string[], label: string) {
  if (v === null || v === "") return null;
  if (typeof v !== "string" || !allowed.includes(v)) throw invalid(`${label}: valor inválido.`);
  return v;
}
/** Validates an e-CF type code. */
function ecfType(v: unknown) {
  if (v === null || v === "") return null;
  if (typeof v !== "string" || !/^\d{2}$/.test(v)) throw invalid("Tipo de e-CF inválido (dos dígitos).");
  return v;
}
/** Integer within [lo, hi] (throws otherwise). */
function intIn(v: unknown, lo: number, hi: number) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) throw invalid(`Valor fuera de rango (${lo}–${hi}).`);
  return n;
}
/** Validates reminder/fiscal settings from the body. */
function parseSettings(b: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(b)) if (k in SETTINGS) out[k] = SETTINGS[k](v);
  return out;
}
