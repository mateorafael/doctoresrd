/**
 * Lab order (orden de laboratorio) PDF, rendered on the server with PDFKit like the
 * receta. Everything printed comes from the entry's frozen snapshot.
 */
import PDFDocument from "pdfkit";
import { formatDrDate, formatDrDateTime, LAB_ORDER_URGENCY_LABELS, signedByLine, type RecordEntry } from "@doctoresrd/shared";
import { pdfSafe } from "./prescriptionPdf";

type LabOrderPdfOptions = { compress?: boolean };

/** PDF of a lab order. */
export function renderLabOrderPdf(entry: RecordEntry, opts: LabOrderPdfOptions = {}): Promise<Buffer> {
  if (entry.type !== "lab_order" || entry.data.kind !== "lab_order") {
    return Promise.reject(Object.assign(new Error("Not a lab order"), { code: "NOT_A_LAB_ORDER" }));
  }
  const data = entry.data;
  const doc = new PDFDocument({
    size: "LETTER",
    margins: { top: 54, bottom: 54, left: 60, right: 60 },
    compress: opts.compress ?? true,
    info: {
      Title: pdfSafe(`Orden de laboratorio — ${data.patient.name}`),
      Author: pdfSafe(data.prescriber.name),
      Subject: "Orden de laboratorio",
      Creator: "DoctoresRD",
    },
  });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  const W = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const L = doc.page.margins.left;
  const purple = "#6d28d9";
  const grey = "#4b5563";
  const t = (s: unknown) => pdfSafe(s);

  doc.fillColor("#111827").font("Helvetica-Bold").fontSize(15).text(t(data.prescriber.institutionName), { width: W });
  doc.font("Helvetica").fontSize(9.5).fillColor(grey).text(t(data.prescriber.institutionAddress), { width: W });
  if (data.prescriber.phone) doc.text(t(`Tel.: ${data.prescriber.phone}`), { width: W });
  doc.moveDown(0.6);
  doc.fillColor("#111827").font("Helvetica-Bold").fontSize(12).text(t(data.prescriber.name), { width: W });
  doc.font("Helvetica").fontSize(10).fillColor(grey);
  if (data.prescriber.specialty) doc.text(t(data.prescriber.specialty), { width: W });
  if (data.prescriber.exequatur) doc.text(t(`Exequátur: ${data.prescriber.exequatur}`), { width: W });
  doc.moveDown(0.5);
  doc.moveTo(L, doc.y).lineTo(L + W, doc.y).lineWidth(2).strokeColor(purple).stroke();
  doc.moveDown(0.6);

  doc.font("Helvetica-Bold").fontSize(13).fillColor(purple).text("ORDEN DE LABORATORIO", { width: W });
  doc
    .font("Helvetica")
    .fontSize(10)
    .fillColor("#111827")
    .text(t(`Fecha y hora: ${formatDrDateTime(entry.occurredAt, "es", "long")}`), { width: W });
  doc.x = L;
  doc.moveDown(0.6);

  if (entry.fulfilledAt) {
    doc
      .font("Helvetica-Bold")
      .fontSize(10)
      .fillColor("#0f766e")
      .text(t(`PROCESADA por ${entry.fulfilledByName ?? "laboratorio"} el ${formatDrDateTime(entry.fulfilledAt, "es")}.`), { width: W });
    doc.moveDown(0.5);
  }

  const p = data.patient;
  const ageText =
    p.age != null
      ? `${p.age} años${p.birthDate ? ` (nac. ${formatDrDate(`${p.birthDate}T12:00:00.000Z`, "es", "medium")})` : ""}`
      : "—";
  const row = (label: string, value: string) => {
    doc.font("Helvetica-Bold").fontSize(10).fillColor("#111827").text(t(`${label}: `), { continued: true });
    doc.font("Helvetica").text(t(value), { width: W });
  };
  row("Paciente", p.name);
  row("Cédula", p.cedula || "—");
  row("Edad", ageText);
  if (p.insurance) row("Seguro médico", `${p.insurance.insurerName}${p.insurance.plan ? ` · ${p.insurance.plan}` : ""} — Afiliado/póliza ${p.insurance.policyNumber}`);
  row("Motivo / diagnóstico", data.reason);
  row("Urgencia", LAB_ORDER_URGENCY_LABELS[data.urgency].es);
  if (data.fasting) row("Indicación", "Paciente en ayunas");
  doc.moveDown(0.8);

  doc.font("Helvetica-Bold").fontSize(14).fillColor(purple).text("Estudios solicitados", { width: W });
  doc.moveDown(0.2);
  data.tests.forEach((x, i) => {
    if (doc.y > doc.page.height - doc.page.margins.bottom - 140) doc.addPage();
    doc.font("Helvetica").fontSize(11).fillColor("#111827").text(t(`${i + 1}. ${x.name}`), L, doc.y, { width: W });
    doc.moveDown(0.3);
  });
  if (entry.body.trim()) {
    doc.moveDown(0.3);
    doc.font("Helvetica-Bold").fontSize(10).fillColor("#111827").text("Notas para el laboratorio", { width: W });
    doc.font("Helvetica").fontSize(10).text(t(entry.body), { width: W });
  }

  const y = Math.max(doc.y + 40, doc.page.height - doc.page.margins.bottom - 120);
  if (y > doc.page.height - doc.page.margins.bottom - 60) doc.addPage();
  const y2 = Math.max(doc.y + 40, doc.page.height - doc.page.margins.bottom - 120);
  const sigW = 240;
  const sigX = L + W - sigW;
  doc.moveTo(sigX, y2).lineTo(sigX + sigW, y2).lineWidth(0.8).strokeColor("#111827").stroke();
  doc.font("Helvetica-Bold").fontSize(10).fillColor("#111827").text(t(data.prescriber.name), sigX, y2 + 4, { width: sigW, align: "center" });
  doc.font("Helvetica").fontSize(9).fillColor(grey);
  if (data.prescriber.exequatur) doc.text(t(`Exequátur ${data.prescriber.exequatur}`), sigX, doc.y, { width: sigW, align: "center" });
  doc.text("Firma y sello", sigX, doc.y, { width: sigW, align: "center" });
  doc
    .font("Helvetica")
    .fontSize(8)
    .fillColor(grey)
    .text(
      t(`Firmado electrónicamente en DoctoresRD por ${signedByLine(entry)} el ${formatDrDateTime(entry.createdAt, "es")} · Orden ${entry.id}`),
      L,
      doc.page.height - doc.page.margins.bottom - 24,
      { width: W, align: "center", lineBreak: true }
    );
  doc.end();
  return done;
}
