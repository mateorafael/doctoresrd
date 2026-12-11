/**
 * Nota dental PDF (PDFKit, like the receta / lab order). Everything printed comes from the entry's frozen snapshot.
 */
import PDFDocument from "pdfkit";
import { DENTAL_PROCEDURE_LABELS, DENTAL_SURFACE_LABELS, dentalTeethLabel, formatDrDate, formatDrDateTime, signedByLine, type RecordEntry } from "@doctoresrd/shared";
import { pdfSafe } from "./prescriptionPdf";

/** PDF of a dental note. */
export function renderDentalNotePdf(entry: RecordEntry, opts: { compress?: boolean } = {}): Promise<Buffer> {
  if (entry.type !== "dental_note" || entry.data.kind !== "dental_note") {
    return Promise.reject(Object.assign(new Error("Not a dental note"), { code: "NOT_A_DENTAL_NOTE" }));
  }
  const data = entry.data;
  const doc = new PDFDocument({
    size: "LETTER",
    margins: { top: 54, bottom: 54, left: 60, right: 60 },
    compress: opts.compress ?? true,
    info: {
      Title: pdfSafe(`Nota dental — ${data.patient.name}`),
      Author: pdfSafe(data.prescriber.name),
      Subject: "Nota dental",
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
  const teal = "#0e7490";
  const grey = "#4b5563";
  const t = (s: unknown) => pdfSafe(s);

  if (data.prescriber.institutionName) doc.fillColor("#111827").font("Helvetica-Bold").fontSize(15).text(t(data.prescriber.institutionName), { width: W });
  doc.font("Helvetica").fontSize(9.5).fillColor(grey);
  if (data.prescriber.institutionAddress) doc.text(t(data.prescriber.institutionAddress), { width: W });
  if (data.prescriber.phone) doc.text(t(`Tel.: ${data.prescriber.phone}`), { width: W });
  doc.moveDown(0.6);
  doc.fillColor("#111827").font("Helvetica-Bold").fontSize(12).text(t(data.prescriber.name), { width: W });
  doc.font("Helvetica").fontSize(10).fillColor(grey);
  if (data.prescriber.specialty) doc.text(t(data.prescriber.specialty), { width: W });
  if (data.prescriber.exequatur) doc.text(t(`Exequátur: ${data.prescriber.exequatur}`), { width: W });
  doc.moveDown(0.5);
  doc.moveTo(L, doc.y).lineTo(L + W, doc.y).lineWidth(2).strokeColor(teal).stroke();
  doc.moveDown(0.6);

  doc.font("Helvetica-Bold").fontSize(13).fillColor(teal).text("NOTA DENTAL", { width: W });
  doc.font("Helvetica").fontSize(10).fillColor("#111827").text(t(`Fecha y hora: ${formatDrDateTime(entry.occurredAt, "es", "long")}`), { width: W });
  doc.x = L;
  doc.moveDown(0.6);

  const row = (label: string, value: string) => {
    doc.font("Helvetica-Bold").fontSize(10).fillColor("#111827").text(t(`${label}: `), L, doc.y, { continued: true });
    doc.font("Helvetica").text(t(value), { width: W });
  };
  const p = data.patient;
  row("Paciente", p.name);
  row("Cédula", p.cedula || "—");
  row("Edad", p.age != null ? `${p.age} años${p.birthDate ? ` (nac. ${formatDrDate(`${p.birthDate}T12:00:00.000Z`, "es", "medium")})` : ""}` : "—");
  doc.moveDown(0.5);

  const proc = data.procedure === "otro" ? data.procedureOther ?? "Otro" : DENTAL_PROCEDURE_LABELS[data.procedure].es;
  row("Procedimiento", proc);
  row("Dientes (FDI)", data.teeth.length ? dentalTeethLabel(data.teeth) : "—");
  if (data.teeth.some((x) => x.surfaces.length)) {
    row("Superficies", Object.entries(DENTAL_SURFACE_LABELS).map(([k, v]) => `${k} = ${v.es}`).join("; "));
  }
  if (data.diagnosis) row("Diagnóstico", data.diagnosis);
  const codes = (entry.data.codes ?? []).map((c) => `${c.system} ${c.code} ${c.display}`);
  if (codes.length) row("Códigos", codes.join("; "));
  if (entry.body) row("Notas", entry.body);
  if (data.plan) row("Plan", data.plan);
  if (data.nextVisit) row("Próxima cita", formatDrDate(`${data.nextVisit}T12:00:00.000Z`, "es", "long"));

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
    .text(t(`Firmado electrónicamente en DoctoresRD por ${signedByLine(entry)} el ${formatDrDateTime(entry.createdAt, "es")} · Nota ${entry.id}`), L, doc.page.height - doc.page.margins.bottom - 24, {
      width: W,
      align: "center",
      lineBreak: true,
    });
  doc.end();
  return done;
}
