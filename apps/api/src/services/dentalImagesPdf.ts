/**
 * Imágenes dentales PDF (PDFKit): header + metadata + the images (re-encoded to JPEG, fitted to the page).
 * PDF attachments cannot be embedded: they are listed by name (download them from the record).
 */
import PDFDocument from "pdfkit";
import sharp from "sharp";
import { DENTAL_IMAGE_KIND_LABELS, dentalTeethLabel, formatDrDate, formatDrDateTime, signedByLine, type RecordEntry } from "@doctoresrd/shared";
import { pdfSafe } from "./prescriptionPdf";

type PdfImageFile = { fileName: string; mimeType: string; data: Buffer };

/** PDF of a dental entry's images. */
export async function renderDentalImagesPdf(entry: RecordEntry, files: PdfImageFile[], opts: { compress?: boolean } = {}): Promise<Buffer> {
  if (entry.type !== "dental_images" || entry.data.kind !== "dental_images") {
    throw Object.assign(new Error("Not a dental images entry"), { code: "NOT_DENTAL_IMAGES" });
  }
  const data = entry.data;
  const doc = new PDFDocument({
    size: "LETTER",
    margins: { top: 54, bottom: 54, left: 60, right: 60 },
    compress: opts.compress ?? true,
    info: { Title: pdfSafe(`Imágenes dentales — ${data.patient.name}`), Author: pdfSafe(data.prescriber.name), Subject: "Imágenes dentales", Creator: "DoctoresRD" },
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
  doc.moveDown(0.6);
  doc.fillColor("#111827").font("Helvetica-Bold").fontSize(12).text(t(data.prescriber.name), { width: W });
  doc.font("Helvetica").fontSize(10).fillColor(grey);
  if (data.prescriber.specialty) doc.text(t(data.prescriber.specialty), { width: W });
  if (data.prescriber.exequatur) doc.text(t(`Exequátur: ${data.prescriber.exequatur}`), { width: W });
  doc.moveDown(0.5);
  doc.moveTo(L, doc.y).lineTo(L + W, doc.y).lineWidth(2).strokeColor(teal).stroke();
  doc.moveDown(0.6);
  doc.font("Helvetica-Bold").fontSize(13).fillColor(teal).text("IMÁGENES DENTALES", L, doc.y, { width: W });
  doc.font("Helvetica").fontSize(10).fillColor("#111827").text(t(`Fecha y hora: ${formatDrDateTime(entry.occurredAt, "es", "long")}`), { width: W });
  doc.moveDown(0.6);
  const row = (label: string, value: string) => {
    doc.font("Helvetica-Bold").fontSize(10).fillColor("#111827").text(t(`${label}: `), L, doc.y, { continued: true });
    doc.font("Helvetica").text(t(value), { width: W });
  };
  const p = data.patient;
  row("Paciente", p.name);
  row("Cédula", p.cedula || "—");
  row("Edad", p.age != null ? `${p.age} años${p.birthDate ? ` (nac. ${formatDrDate(`${p.birthDate}T12:00:00.000Z`, "es", "medium")})` : ""}` : "—");
  row("Tipo de imagen", DENTAL_IMAGE_KIND_LABELS[data.imageKind].es);
  row("Dientes (FDI)", data.teeth.length ? dentalTeethLabel(data.teeth) : "—");
  if (entry.title) row("Título", entry.title);
  if (entry.body) row("Notas", entry.body);
  doc.moveDown(0.8);

  let n = 0;
  for (const f of files) {
    n++;
    if (f.mimeType === "application/pdf") {
      doc.font("Helvetica").fontSize(9.5).fillColor(grey).text(t(`Archivo ${n}: ${f.fileName} (PDF; se descarga desde el expediente)`), L, doc.y, { width: W });
      doc.moveDown(0.4);
      continue;
    }
    try {
      const jpg = await sharp(f.data, { failOn: "none" }).rotate().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" }).jpeg({ quality: 82 }).toBuffer();
      const meta = await sharp(jpg).metadata();
      const maxH = doc.page.height - doc.page.margins.top - doc.page.margins.bottom - 40;
      const scale = Math.min(W / (meta.width ?? W), maxH / (meta.height ?? maxH), 1);
      const w = (meta.width ?? W) * scale;
      const h = (meta.height ?? maxH) * scale;
      if (doc.y + h + 20 > doc.page.height - doc.page.margins.bottom) doc.addPage();
      doc.font("Helvetica").fontSize(9).fillColor(grey).text(t(`Imagen ${n}: ${f.fileName}`), L, doc.y, { width: W });
      const y = doc.y + 3;
      doc.image(jpg, L, y, { width: w, height: h });
      doc.y = y + h + 12;
      doc.x = L;
    } catch {
      doc.font("Helvetica").fontSize(9.5).fillColor(grey).text(t(`Archivo ${n}: ${f.fileName} (no se pudo incluir en el PDF)`), L, doc.y, { width: W });
      doc.moveDown(0.4);
    }
  }
  doc.font("Helvetica").fontSize(8).fillColor(grey).text(t(`Firmado electrónicamente en DoctoresRD por ${signedByLine(entry)} el ${formatDrDateTime(entry.createdAt, "es")} · Registro ${entry.id}`), L, doc.y + 6, { width: W, align: "center" });
  doc.end();
  return done;
}
