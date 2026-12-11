/**
 * Representación impresa of DoctoresRD's own e-CF (DGII "Representación Impresa"): emisor, e-NCF, buyer,
 * lines, taxed totals (RD$) with the USD amount charged, security code, signature date and the QR
 * (≥ 22 mm, bottom left). Test-environment copies carry a clear "copia de prueba, sin validez fiscal" banner.
 */
import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import { LEGAL_OPERATOR_ADDRESS } from "@doctoresrd/shared";
import { fecha } from "../facturacion/fiscal/dgii/xml";
import type { EcfRow } from "./store";

const MM = 72 / 25.4;
const NAME: Record<string, string> = { "31": "Factura de Crédito Fiscal Electrónica", "32": "Factura de Consumo Electrónica" };
const STATUS: Record<string, string> = {
  en_cola: "En proceso de envío", firmado: "Firmado; en proceso de envío", enviado: "Recibido por la DGII; en validación",
  aceptado: "Aceptado", aceptado_condicional: "Aceptado condicional", rechazado: "Rechazado",
};
const ENV: Record<string, string> = { testecf: "ambiente de pruebas de la DGII", certecf: "ambiente de certificación de la DGII", demo: "simulación de demostración (sin envío a la DGII)", ecf: "DGII" };
/** Status in Spanish. */
const statusLabel = (s: string) => STATUS[s] ?? s;
/** Cents to US$. */
const usd = (c: number) => `US$ ${(c / 100).toFixed(2)}`;
/** Cents to RD$. */
const rd = (c: number) => `RD$ ${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Printable PDF of a platform e-CF. */
export async function renderEcfPdf(r: EcfRow): Promise<Uint8Array> {
  const test = r.environment !== "ecf";
  // QR as vector squares (QRCode.create works in the Workers bundle; toBuffer needs Node's PNG path).
  const qr = r.qr_url ? QRCode.create(r.qr_url, { errorCorrectionLevel: "M" }).modules : null;
  const doc = new PDFDocument({ size: "LETTER", margins: { top: 54, bottom: 54, left: 60, right: 60 }, info: { Title: r.encf, Creator: "DoctoresRD" } });
  const chunks: Uint8Array[] = [];
  const done = new Promise<Uint8Array>((res, rej) => {
    doc.on("data", (c: Uint8Array) => chunks.push(c));
    doc.on("end", () => res(Buffer.concat(chunks)));
    doc.on("error", rej);
  });
  const L = 60, W = doc.page.width - 120;
  doc.font("Helvetica-Bold").fontSize(13).text(r.emisor_name, L, 54, { width: W * 0.58 });
  doc.font("Helvetica").fontSize(9).text(`RNC: ${r.emisor_rnc}`, { width: W * 0.58 })
    .text(LEGAL_OPERATOR_ADDRESS, { width: W * 0.58 })
    .text("DoctoresRD.com · contacto@doctoresrd.com", { width: W * 0.58 });
  doc.font("Helvetica-Bold").fontSize(10).text(NAME[r.ecf_type] ?? `e-CF tipo ${r.ecf_type}`, L + W * 0.58, 54, { width: W * 0.42, align: "right" });
  doc.font("Helvetica").fontSize(9).text(`e-NCF: ${r.encf}`, { width: W * 0.42, align: "right" })
    .text(`Fecha de emisión: ${fecha(new Date(r.issued_at))}`, { width: W * 0.42, align: "right" });
  if (r.ecf_type === "31") doc.text(`Vencimiento de la secuencia: ${fecha(new Date(process.env.PLATFORM_ECF_SEQ_EXPIRES ?? "2028-12-31T12:00:00Z"))}`, { width: W * 0.42, align: "right" });

  let y = 128;
  if (test) {
    doc.save().rect(L, y, W, 46).fill("#fdecea").restore();
    doc.fillColor("#a4262c").font("Helvetica-Bold").fontSize(12).text("COPIA DE PRUEBA · SIN VALIDEZ FISCAL", L + 10, y + 8, { width: W - 20, align: "center" });
    doc.font("Helvetica").fontSize(8.5).text(`Este documento se generó en el ${ENV[r.environment] ?? r.environment}. No es un comprobante fiscal y no sirve para crédito fiscal ni para gastos deducibles.`, L + 10, y + 25, { width: W - 20, align: "center" });
    doc.fillColor("black");
    y += 58;
  }
  doc.font("Helvetica").fontSize(9);
  if (r.ecf_type === "31") doc.text(`Comprador: ${r.buyer_name ?? ""} · RNC/Cédula: ${r.buyer_tax_id ?? ""}`, L, y, { width: W });
  else doc.text(`Cliente: ${r.buyer_name ?? "Consumidor final"}`, L, y, { width: W });
  if (r.period_start && r.period_end) doc.text(`Periodo del servicio: ${fecha(new Date(r.period_start))} al ${fecha(new Date(r.period_end))}`, L, doc.y, { width: W });
  doc.text("Forma de pago: tarjeta de crédito o débito (HandyPay) · Contado", L, doc.y, { width: W });
  doc.moveDown();
  const y0 = doc.y;
  doc.font("Helvetica-Bold").text("Cant.", L, y0, { width: 40 }).text("Descripción", L + 45, y0, { width: W - 175 }).text("Valor (sin ITBIS)", L + W - 125, y0, { width: 125, align: "right" });
  doc.font("Helvetica");
  const y1 = doc.y + 4;
  doc.text(String(r.quantity), L, y1, { width: 40 }).text(r.description, L + 45, y1, { width: W - 175 }).text(rd(r.net_cents), L + W - 125, y1, { width: 125, align: "right" });
  doc.moveDown(1.2);
  const tot = (label: string, v: string, bold = false) => doc.font(bold ? "Helvetica-Bold" : "Helvetica").text(`${label}: ${v}`, L, doc.y, { width: W, align: "right" });
  tot("Monto gravado (ITBIS 18%)", rd(r.net_cents));
  tot("ITBIS 18%", rd(r.itbis_cents));
  tot("Total", rd(r.total_cents), true);
  doc.moveDown(0.5).font("Helvetica").fontSize(8.5)
    .text(`Cobrado en dólares: ${usd(r.orig_total_cents)} (${usd(r.orig_net_cents)} + ITBIS ${usd(r.orig_itbis_cents)}). Tasa de cambio usada: RD$ ${r.rate.toFixed(4)} por US$ 1.`, L, doc.y, { width: W, align: "right" });
  doc.moveDown().fontSize(9).text(`Estado en la DGII: ${statusLabel(r.status)}${r.track_id && !r.track_id.startsWith("SIMULADO") ? ` · TrackId: ${r.track_id}` : ""}`, L, doc.y, { width: W });

  const size = 25 * MM, qy = doc.page.height - 54 - size - 30;
  if (qr) {
    const n = qr.size, cell = size / (n + 2);
    doc.save().rect(L, qy, size, size).fill("white");
    for (let yy = 0; yy < n; yy++) for (let xx = 0; xx < n; xx++) if (qr.get(yy, xx)) doc.rect(L + (xx + 1) * cell, qy + (yy + 1) * cell, cell, cell);
    doc.fill("black").restore();
  }
  doc.font("Helvetica").fontSize(8).text(`Código de seguridad: ${r.security_code ?? ""}`, L + size + 12, qy + 8, { width: W - size - 12, lineBreak: false });
  const firma = /<FechaHoraFirma>([^<]+)<\/FechaHoraFirma>/.exec(r.signed_xml ?? "")?.[1];
  if (firma) doc.text(`Fecha de firma digital: ${firma}`, L + size + 12, qy + 20, { width: W - size - 12, lineBreak: false });
  if (test) doc.fillColor("#a4262c").text("Copia de prueba: sin validez fiscal.", L + size + 12, qy + 32, { width: W - size - 12, lineBreak: false }).fillColor("black");
  doc.end();
  return done;
}
