/**
 * Fase 5B — Representación Impresa del e-CF (guía DGII "Representación Impresa (Modelos ilustrativos)").
 * Solo se genera para comprobantes ACEPTADOS (o aceptados condicional): incluye e-NCF, código de seguridad,
 * fecha de firma y QR (≥ 22×22 mm, abajo a la izquierda) con la URL de consulta DGII.
 */
import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import type { Db } from "../db";
import { FactError } from "../context";
import { fecha, money } from "./dgii/xml";

/** Human names of the e-CF types (E31, E32, E33, E34…). */
export const ECF_NAME: Record<string, string> = {
  "31": "Factura de Crédito Fiscal Electrónica", "32": "Factura de Consumo Electrónica",
  "33": "Nota de Débito Electrónica", "34": "Nota de Crédito Electrónica",
};
const MM = 72 / 25.4;

/** Printable PDF of a fiscal receipt. */
export async function fiscalPdf(db: Db, entityId: string, id: string): Promise<{ filename: string; pdf: Buffer }> {
  const d = await db.factFiscalDoc.findFirst({ where: { id, entityId } });
  if (!d) throw new FactError(404, "NOT_FOUND", "No encontrado.");
  if (d.status !== "aceptado" && d.status !== "aceptado_condicional") throw new FactError(409, "NO_ACEPTADO", "La representación impresa solo es válida para un comprobante aceptado.");
  const ent = await db.factBillingEntity.findUniqueOrThrow({ where: { id: entityId } });
  const ch = await db.factCharge.findMany({ where: { encounterId: d.encounterId }, orderBy: { position: "asc" } });
  const pick = (c: (typeof ch)[number]) => (d.recipient === "ars" ? c.cubreArsCents : c.pacientePagaCents);
  const lines = d.kind === "nota_credito"
    ? [{ description: d.creditReason || "Nota de crédito", quantity: 1, amountCents: d.amountCents }]
    : ch.filter((c) => pick(c) > 0).map((c) => ({ description: c.description, quantity: c.quantity, amountCents: pick(c) }));
  const ref = d.referencesId ? await db.factFiscalDoc.findUnique({ where: { id: d.referencesId }, select: { encf: true } }) : null;
  const firma = /<FechaHoraFirma>([^<]+)<\/FechaHoraFirma>/.exec(d.signedXml ?? "")?.[1] ?? null;
  const qr = d.qrUrl ? await QRCode.toBuffer(d.qrUrl, { errorCorrectionLevel: "M", margin: 1, width: 300 }) : null;

  const doc = new PDFDocument({ size: "LETTER", margins: { top: 54, bottom: 54, left: 60, right: 60 }, info: { Title: `${d.encf ?? "e-CF"}`, Creator: "DoctoresRD" } });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((res, rej) => { doc.on("data", (c: Buffer) => chunks.push(c)); doc.on("end", () => res(Buffer.concat(chunks))); doc.on("error", rej); });
  const L = 60, W = doc.page.width - 120;
  doc.font("Helvetica-Bold").fontSize(13).text(ent.name, L, 54, { width: W * 0.6 });
  doc.font("Helvetica").fontSize(9).text(`RNC: ${ent.rnc ?? ent.cedula ?? "pendiente de configurar"}`, { width: W * 0.6 });
  if (ent.address) doc.text(ent.address, { width: W * 0.6 });
  doc.font("Helvetica-Bold").fontSize(10).text(ECF_NAME[d.ecfType ?? ""] ?? `e-CF tipo ${d.ecfType}`, L + W * 0.6, 54, { width: W * 0.4, align: "right" });
  doc.font("Helvetica").fontSize(9).text(`e-NCF: ${d.encf}`, { width: W * 0.4, align: "right" })
    .text(`Fecha de emisión: ${d.issuedAt ? fecha(d.issuedAt) : ""}`, { width: W * 0.4, align: "right" });
  doc.moveDown(2).x = L;
  doc.y = Math.max(doc.y, 130);
  if (d.buyerTaxId || d.buyerName) doc.fontSize(9).text(`Comprador: ${d.buyerName ?? ""}${d.buyerTaxId ? ` — RNC/Cédula: ${d.buyerTaxId}` : ""}`, L, doc.y, { width: W });
  if (ref?.encf) doc.text(`e-NCF modificado: ${ref.encf}${d.creditReason ? ` — ${d.creditReason}` : ""}`, L, doc.y, { width: W });
  doc.moveDown();
  const y0 = doc.y;
  doc.font("Helvetica-Bold").text("Cant.", L, y0, { width: 40 }).text("Descripción", L + 45, y0, { width: W - 160 }).text("Valor", L + W - 110, y0, { width: 110, align: "right" });
  doc.font("Helvetica");
  for (const l of lines) {
    const y = doc.y + 4;
    doc.text(String(l.quantity), L, y, { width: 40 }).text(l.description, L + 45, y, { width: W - 160 }).text(money(l.amountCents), L + W - 110, y, { width: 110, align: "right" });
  }
  doc.moveDown().font("Helvetica-Bold").text(`Monto exento: RD$ ${money(d.amountCents)}`, L, doc.y, { width: W, align: "right" })
    .text(`ITBIS: RD$ ${money(d.itbisCents)}`, { width: W, align: "right" }).text(`Total: RD$ ${money(d.amountCents + d.itbisCents)}`, { width: W, align: "right" });
  // Pie: QR abajo a la izquierda (25 mm) + código de seguridad y fecha de firma.
  const size = 25 * MM, qy = doc.page.height - 54 - size - 30;
  if (qr) doc.image(qr, L, qy, { width: size, height: size });
  doc.font("Helvetica").fontSize(8).text(`Código de seguridad: ${d.securityCode ?? ""}`, L, qy + size + 4, { width: W, lineBreak: false });
  if (firma) doc.text(`Fecha de firma digital: ${firma}`, L, qy + size + 14, { width: W, lineBreak: false });
  doc.end();
  return { filename: `${d.encf ?? d.id}.pdf`, pdf: await done };
}
