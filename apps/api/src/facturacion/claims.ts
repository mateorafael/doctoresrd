/**
 * Fase 6 — Documento de reclamación ARS (individual y lote mensual por ARS) + CSV.
 * Se excluye todo encuentro con falta de autorización o sin e-CF a la ARS aceptado ("no incluidos y por qué").
 * Adjuntos solo por referencia (no se guardan archivos). El PDF se regenera de forma determinista desde los cargos confirmados.
 */
import PDFDocument from "pdfkit";
import type { Db } from "./db";
import { FactError, invalid, notFound } from "./context";
import { getPatient } from "../data/accountStore";
import { fecha, money as dec } from "./fiscal/dgii/xml";

/** Cents to "1,234.56". */
const money = (c: number) => (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Supporting documents that can be attached to an ARS claim. */
export const ATTACH_KINDS = { orden_medica: "Orden médica", receta: "Receta", resultado_laboratorio: "Resultado de laboratorio" } as const;
/** Why an encounter is left out of a claim batch. */
export const EXCLUDE_REASON: Record<string, string> = {
  no_es_ars: "No tiene cargos a la ARS",
  falta_autorizacion: "Falta número de autorización",
  sin_ecf_aceptado: "Sin e-CF a la ARS aceptado",
  anulado: "Encuentro anulado",
};
/** Default PDF title of a claim. */
export const DEFAULT_TITLE = "Reclamación de servicios de salud";
const ACCEPTED = ["aceptado", "aceptado_condicional"];

type ClaimLine = { code: string; description: string; quantity: number; tarifaCents: number; cubreArsCents: number; copayCents: number };
type ClaimData = {
  encounterId: string; number: number; serviceDate: Date; arsId: string; arsName: string; plan: string | null; affiliate: string | null;
  authorization: string | null; dx: { code: string; description: string }[]; patientName: string; patientCedula: string | null;
  lines: ClaimLine[]; encf: string | null; totals: { tarifaCents: number; cubreArsCents: number; copayCents: number };
  attachments: { kind: string; reference: string }[]; reason: string | null;
};

/** Datos de la reclamación + motivo de exclusión (null = reclamable). */
export async function claimData(db: Db, entityId: string, encounterId: string): Promise<ClaimData> {
  const enc = await db.factEncounter.findFirst({ where: { id: encounterId, entityId } });
  if (!enc) throw notFound();
  const charges = (await db.factCharge.findMany({ where: { encounterId, mode: "ars" }, orderBy: { position: "asc" } }));
  const svcIds = charges.map((c) => c.serviceId).filter((x): x is string => !!x);
  const svcs = new Map((await db.factService.findMany({ where: { id: { in: svcIds }, entityId }, select: { id: true, code: true } })).map((s) => [s.id, s.code]));
  const ins = enc.insuranceId ? await db.factPatientInsurance.findUnique({ where: { id: enc.insuranceId } }) : null;
  const codes = [enc.dxPrimary, ...enc.dxSecondary].filter((x): x is string => !!x);
  const icd = new Map((await db.factIcd10Code.findMany({ where: { code: { in: codes } } })).map((c) => [c.code, c.description]));
  const fd = await db.factFiscalDoc.findFirst({ where: { encounterId, entityId, recipient: "ars", kind: "factura", status: { in: ACCEPTED } }, orderBy: { createdAt: "desc" } });
  const att = await db.factClaimAttachment.findMany({ where: { entityId, encounterId }, orderBy: { createdAt: "asc" } });
  const lines = charges.map((c) => ({ code: (c.serviceId && svcs.get(c.serviceId)) || "", description: c.description, quantity: c.quantity, tarifaCents: c.tarifaCents, cubreArsCents: c.cubreArsCents, copayCents: c.pacientePagaCents }));
  const sum = (k: keyof Pick<ClaimLine, "tarifaCents" | "cubreArsCents" | "copayCents">) => lines.reduce((a, l) => a + l[k], 0);
  const p = getPatient(enc.patientId);
  const needsAuth = charges.some((c) => c.requiresAuth);
  const reason = enc.status === "anulado" ? "anulado"
    : !charges.length || sum("cubreArsCents") <= 0 ? "no_es_ars"
    : needsAuth && !enc.authorizationNumber ? "falta_autorizacion"
    : !fd?.encf ? "sin_ecf_aceptado" : null;
  return {
    encounterId, number: enc.number, serviceDate: enc.serviceDate, arsId: enc.arsId ?? charges[0]?.arsId ?? "", arsName: ins?.arsName ?? enc.arsId ?? "", plan: enc.plan ?? ins?.plan ?? null,
    affiliate: ins?.affiliateNumber ?? null, authorization: enc.authorizationNumber, dx: codes.map((c) => ({ code: c, description: icd.get(c) ?? "" })),
    patientName: p?.name ?? "", patientCedula: p?.cedula ?? null, lines, encf: fd?.encf ?? null,
    totals: { tarifaCents: sum("tarifaCents"), cubreArsCents: sum("cubreArsCents"), copayCents: sum("copayCents") },
    attachments: att.map((a) => ({ kind: a.kind, reference: a.reference })), reason,
  };
}

/** Creates a claim (reclamación) for one encounter. */
export async function createClaim(db: Db, entityId: string, encounterId: string, by: string) {
  const d = await claimData(db, entityId, encounterId);
  if (d.reason) throw new FactError(409, d.reason.toUpperCase(), EXCLUDE_REASON[d.reason]!);
  return db.factClaim.create({ data: { entityId, encounterId, arsId: d.arsId, encf: d.encf!, cubreArsCents: d.totals.cubreArsCents, createdBy: by } });
}

/** Rango del mes en hora de RD (UTC-4, sin horario de verano). */
export function monthRange(period: string): { from: Date; to: Date } {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(period);
  if (!m) throw invalid("Periodo inválido (AAAA-MM).");
  const y = Number(m[1]), mo = Number(m[2]);
  return { from: new Date(Date.UTC(y, mo - 1, 1, 4)), to: new Date(Date.UTC(y, mo, 1, 4)) };
}

/** Creates a monthly claim batch for one ARS. */
export async function createBatch(db: Db, entityId: string, arsId: string, period: string, by: string) {
  if (!arsId) throw invalid("Falta la ARS.");
  const { from, to } = monthRange(period);
  const encs = await db.factEncounter.findMany({ where: { entityId, arsId, serviceDate: { gte: from, lt: to }, status: { notIn: ["sin_facturar"] } }, orderBy: { number: "asc" }, select: { id: true, number: true } });
  const data = await Promise.all(encs.map((e) => claimData(db, entityId, e.id)));
  const inc = data.filter((d) => !d.reason), exc = data.filter((d) => d.reason).map((d) => ({ encounterId: d.encounterId, number: d.number, reason: d.reason! }));
  if (!inc.length && !exc.length) throw new FactError(409, "LOTE_VACIO", "No hay encuentros de esa ARS en el periodo.");
  return db.$transaction(async (tx) => {
    const b = await tx.factClaimBatch.create({ data: { entityId, arsId, period, cubreArsCents: inc.reduce((a, d) => a + d.totals.cubreArsCents, 0), excluded: exc, createdBy: by } });
    for (const d of inc) await tx.factClaim.create({ data: { entityId, encounterId: d.encounterId, arsId, batchId: b.id, encf: d.encf!, cubreArsCents: d.totals.cubreArsCents, createdBy: by } });
    return { batch: b, included: inc.length, excluded: exc };
  });
}

/** Loads a batch with its claims. */
async function batchData(db: Db, entityId: string, id: string) {
  const b = await db.factClaimBatch.findFirst({ where: { id, entityId }, include: { claims: { select: { encounterId: true } } } });
  if (!b) throw notFound();
  const claims = await Promise.all(b.claims.map((c) => claimData(db, entityId, c.encounterId)));
  claims.sort((a, c) => a.number - c.number);
  return { batch: b, claims, excluded: b.excluded as { encounterId: string; number: number; reason: string }[] };
}

/** The ARS-specific claim template, if one was set up. */
async function templateFor(db: Db, entityId: string, arsId: string) {
  return (await db.factClaimTemplate.findFirst({ where: { entityId, arsId } })) ?? (await db.factClaimTemplate.findFirst({ where: { entityId, arsId: "" } }));
}

/** Cents to "RD$ 1,234.56". */
const pesos = (c: number) => `RD$ ${money(c)}`;
type PDF = InstanceType<typeof PDFDocument>;

/** Draws one claim page in the PDF. */
function claimPage(doc: PDF, ent: { name: string; rnc: string | null; cedula: string | null; licenseNumber: string | null; address: string | null; stamp: Uint8Array | null }, provCode: string | null, t: { title: string; intro: string | null; footer: string | null }, d: ClaimData) {
  const L = 50, W = doc.page.width - 100;
  doc.font("Helvetica-Bold").fontSize(14).text(t.title, L, 50, { width: W, align: "center" });
  if (t.intro) doc.font("Helvetica").fontSize(9).text(t.intro, { width: W, align: "center" });
  doc.moveDown(0.8).font("Helvetica-Bold").fontSize(10).text("Prestador", L);
  doc.font("Helvetica").fontSize(9).text(`${ent.name} — RNC/Cédula: ${ent.rnc ?? ent.cedula ?? "pendiente de configurar"}`, L, doc.y, { width: W })
    .text(`Exequátur / permiso MSP: ${ent.licenseNumber ?? "pendiente de configurar"} — Código de prestador: ${provCode ?? "pendiente de configurar"}`, { width: W });
  if (ent.address) doc.text(ent.address, { width: W });
  doc.moveDown(0.5).font("Helvetica-Bold").fontSize(10).text("Paciente", L);
  doc.font("Helvetica").fontSize(9).text(`${d.patientName} — Cédula: ${d.patientCedula ?? "—"}`, L, doc.y, { width: W })
    .text(`ARS: ${d.arsName} — Plan: ${d.plan ?? "—"} — Afiliado: ${d.affiliate ?? "—"}`, { width: W });
  doc.moveDown(0.5).text(`Encuentro N.º ${d.number} — Fecha: ${fecha(d.serviceDate)} — Autorización: ${d.authorization ?? "—"} — e-NCF: ${d.encf ?? "—"}`, L, doc.y, { width: W });
  doc.text(`CIE-10: ${d.dx.length ? d.dx.map((x) => `${x.code}${x.description ? ` ${x.description}` : ""}`).join("; ") : "—"}`, { width: W });
  doc.moveDown(0.5);
  const cols: [string, number, "left" | "right"][] = [["Código", 55, "left"], ["Descripción", W - 345, "left"], ["Cant.", 35, "right"], ["Tarifa", 85, "right"], ["Cubierto", 85, "right"], ["Copago", 85, "right"]];
  const row = (vals: string[], bold = false) => {
    const y = doc.y; let x = L;
    doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(8.5);
    let h = 0;
    vals.forEach((v, i) => { doc.text(v, x, y, { width: cols[i]![1], align: cols[i]![2] }); h = Math.max(h, doc.y - y); x += cols[i]![1]; });
    doc.y = y + h + 3; doc.x = L;
  };
  row(cols.map((c) => c[0]), true);
  for (const l of d.lines) row([l.code, l.description, String(l.quantity), money(l.tarifaCents), money(l.cubreArsCents), money(l.copayCents)]);
  row(["", "Totales", "", money(d.totals.tarifaCents), money(d.totals.cubreArsCents), money(d.totals.copayCents)], true);
  doc.moveDown(0.5);
  const by = doc.y;
  doc.rect(L, by, W, 26).lineWidth(1.5).stroke();
  doc.font("Helvetica-Bold").fontSize(12).text(`MONTO A PAGAR POR LA ARS: ${pesos(d.totals.cubreArsCents)}`, L, by + 7, { width: W, align: "center" });
  doc.y = by + 34; doc.x = L;
  doc.font("Helvetica-Bold").fontSize(9).text("Adjuntos (referencias)", L);
  doc.font("Helvetica").text(d.attachments.length ? d.attachments.map((a) => `${ATTACH_KINDS[a.kind as keyof typeof ATTACH_KINDS] ?? a.kind}: ${a.reference}`).join("\n") : "Ninguno", { width: W });
  const sy = Math.max(doc.y + 20, doc.page.height - 170);
  if (ent.stamp) { try { doc.image(Buffer.from(ent.stamp), L + W - 120, sy - 10, { fit: [110, 70] }); } catch { /* sello ilegible: se omite */ } }
  doc.moveTo(L, sy + 50).lineTo(L + 200, sy + 50).lineWidth(0.7).stroke();
  doc.font("Helvetica").fontSize(8.5).text("Firma del prestador", L, sy + 54, { width: 200 }).text("Sello", L + W - 120, sy + 64, { width: 110, align: "center" });
  if (t.footer) doc.fontSize(8).text(t.footer, L, doc.page.height - 75, { width: W, align: "center", lineBreak: false });
}

/** Renders claims to a PDF buffer. */
async function render(db: Db, entityId: string, arsId: string, claims: ClaimData[], batch?: { period: string; excluded: { number: number; reason: string }[] }) {
  const ent = await db.factBillingEntity.findUniqueOrThrow({ where: { id: entityId } });
  const prov = await db.factProviderCode.findUnique({ where: { entityId_arsId: { entityId, arsId } } });
  const tpl = await templateFor(db, entityId, arsId);
  const t = { title: tpl?.title ?? DEFAULT_TITLE, intro: tpl?.intro ?? null, footer: tpl?.footer ?? null };
  const doc = new PDFDocument({ size: "LETTER", margins: { top: 50, bottom: 40, left: 50, right: 50 }, autoFirstPage: false, info: { Title: t.title, Creator: "DoctoresRD" } });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((res, rej) => { doc.on("data", (c: Buffer) => chunks.push(c)); doc.on("end", () => res(Buffer.concat(chunks))); doc.on("error", rej); });
  if (batch) {
    doc.addPage();
    const L = 50, W = doc.page.width - 100;
    doc.font("Helvetica-Bold").fontSize(14).text(`Lote de reclamaciones — ${claims[0]?.arsName || arsId} — ${batch.period}`, L, 50, { width: W, align: "center" });
    doc.font("Helvetica").fontSize(9).text(`${ent.name} — Código de prestador: ${prov?.code ?? "pendiente de configurar"}`, { width: W, align: "center" }).moveDown();
    doc.font("Helvetica-Bold").text("Índice", L);
    claims.forEach((c, i) => doc.font("Helvetica").text(`${i + 2}. Encuentro N.º ${c.number} — ${fecha(c.serviceDate)} — e-NCF ${c.encf} — ${pesos(c.totals.cubreArsCents)}`, L, doc.y, { width: W }));
    const tot = (k: keyof ClaimData["totals"]) => claims.reduce((a, c) => a + c.totals[k], 0);
    doc.moveDown().font("Helvetica-Bold").text(`Reclamaciones: ${claims.length} — Tarifa: ${pesos(tot("tarifaCents"))} — Copagos: ${pesos(tot("copayCents"))}`, L, doc.y, { width: W });
    doc.fontSize(12).text(`MONTO A PAGAR POR LA ARS: ${pesos(tot("cubreArsCents"))}`, { width: W });
    if (batch.excluded.length) {
      doc.moveDown().fontSize(10).text("No incluidos y por qué", L);
      for (const x of batch.excluded) doc.font("Helvetica").fontSize(9).text(`Encuentro N.º ${x.number}: ${EXCLUDE_REASON[x.reason] ?? x.reason}`, L, doc.y, { width: W });
    }
  }
  for (const c of claims) { doc.addPage(); claimPage(doc, ent, prov?.code ?? null, t, c); }
  doc.end();
  return done;
}

/** PDF of a single claim. */
export const claimPdf = (db: Db, entityId: string, d: ClaimData) => render(db, entityId, d.arsId, [d]);
/** PDF of a whole batch. */
export async function batchPdf(db: Db, entityId: string, id: string) {
  const { batch, claims, excluded } = await batchData(db, entityId, id);
  return render(db, entityId, batch.arsId, claims, { period: batch.period, excluded });
}

/** Escapes a CSV cell and neutralizes spreadsheet formulas. */
const csvCell = (v: string | number) => { const s = String(v); return /^[=+\-@\t\r]/.test(s) ? `'${s}` : /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
/** CSV of a batch (for ARS portals that take spreadsheets). */
export async function batchCsv(db: Db, entityId: string, id: string): Promise<string> {
  const { claims, excluded } = await batchData(db, entityId, id);
  const rows: (string | number)[][] = [["encuentro", "fecha", "paciente", "cedula", "afiliado", "plan", "autorizacion", "cie10", "e_ncf", "codigo", "descripcion", "cantidad", "tarifa", "cubierto_ars", "copago"]];
  for (const c of claims) for (const l of c.lines)
    rows.push([c.number, fecha(c.serviceDate), c.patientName, c.patientCedula ?? "", c.affiliate ?? "", c.plan ?? "", c.authorization ?? "", c.dx.map((x) => x.code).join(" "), c.encf ?? "", l.code, l.description, l.quantity, dec(l.tarifaCents), dec(l.cubreArsCents), dec(l.copayCents)]);
  const tot = (k: keyof ClaimData["totals"]) => dec(claims.reduce((a, c) => a + c.totals[k], 0));
  rows.push(["TOTAL", "", "", "", "", "", "", "", "", "", `${claims.length} reclamaciones`, "", tot("tarifaCents"), tot("cubreArsCents"), tot("copayCents")]);
  for (const x of excluded) rows.push([x.number, "", "", "", "", "", "", "", "", "", `No incluido: ${EXCLUDE_REASON[x.reason] ?? x.reason}`, "", "", "", ""]);
  return "\uFEFF" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
