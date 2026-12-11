/**
 * Referral letter PDF ("Descargar PDF"): letterhead with logo, date, both
 * doctors, patient name, masked cédula, the note and the drawn signature.
 * Same approach as the prescription PDF (PDFKit, WinAnsi-safe text).
 */
import PDFDocument from "pdfkit";
import { formatDrDateTime } from "@doctoresrd/shared";
import { brandLogoJpeg } from "./brandLogo";
import { pdfSafe } from "./prescriptionPdf";
import { signatureFontTtf } from "./signatureFont";

type ReferralPdfData = {
  createdAt: string;
  from: { name: string; specialty: string | null; exequatur: string | null; institution: string | null };
  to: { name: string; specialty: string | null };
  patientName: string;
  patientCedulaMasked: string;
  note: string;
  /** Old drawn signature (referrals before click-to-sign). */
  signaturePng: Buffer | null;
  signerName: string;
  signerExequatur: string;
  signerSpecialty?: string | null;
  /** Click-to-sign instant; when set the PDF stamps the electronic signature block. */
  signedAt?: string | null;
};

/** Referral PDF with the signature block. */
export function renderReferralPdf(data: ReferralPdfData, opts: { compress?: boolean } = {}): Promise<Buffer> {
  const doc = new PDFDocument({
    size: "LETTER",
    margins: { top: 54, bottom: 54, left: 60, right: 60 },
    compress: opts.compress ?? true,
    info: { Title: "Referencia médica", Author: pdfSafe(data.from.name), Subject: "Referencia médica", Creator: "DoctoresRD" },
  });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  const W = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const L = doc.page.margins.left;
  const brand = "#1d4ed8";
  const grey = "#4b5563";
  const ink = "#111827";
  const t = (s: unknown) => pdfSafe(s);

  // Letterhead.
  const top = doc.y;
  try {
    doc.image(brandLogoJpeg(), L, top, { width: 150 });
  } catch {
    doc.font("Helvetica-Bold").fontSize(16).fillColor(brand).text("DoctoresRD", L, top);
  }
  doc.font("Helvetica").fontSize(9.5).fillColor(grey).text("www.doctoresrd.com", L, top + 8, { width: W, align: "right" });
  doc.y = top + 46;
  doc.x = L;
  doc.moveTo(L, doc.y).lineTo(L + W, doc.y).lineWidth(2).strokeColor(brand).stroke();
  doc.moveDown(0.8);

  doc.font("Helvetica-Bold").fontSize(14).fillColor(brand).text("REFERENCIA MÉDICA", { width: W });
  doc.font("Helvetica").fontSize(10).fillColor(ink).text(t(`Fecha: ${formatDrDateTime(data.createdAt, "es", "long")}`), { width: W });
  doc.moveDown(0.8);

  const field = (label: string, value: string, sub?: string | null) => {
    doc.font("Helvetica-Bold").fontSize(9).fillColor(grey).text(t(label.toUpperCase()), { width: W });
    doc.font("Helvetica-Bold").fontSize(11.5).fillColor(ink).text(t(value), { width: W });
    if (sub) doc.font("Helvetica").fontSize(10).fillColor(grey).text(t(sub), { width: W });
    doc.moveDown(0.6);
  };
  const fromSub = [data.from.specialty, data.from.exequatur ? `Exequátur: ${data.from.exequatur}` : null, data.from.institution]
    .filter(Boolean)
    .join(" · ");
  field("Médico que refiere", data.from.name, fromSub || null);
  field("Referido a", data.to.name, data.to.specialty);
  field("Paciente", data.patientName, `Cédula: ${data.patientCedulaMasked}`);

  doc.font("Helvetica-Bold").fontSize(9).fillColor(grey).text("NOTA / MOTIVO DE LA REFERENCIA", { width: W });
  doc.moveDown(0.2);
  doc.font("Helvetica").fontSize(11).fillColor(ink).text(t(data.note), { width: W, lineGap: 2 });
  doc.moveDown(1.5);

  // Signature block (kept together on one page).
  if (doc.y > doc.page.height - doc.page.margins.bottom - 140) doc.addPage();
  const sy = doc.y;
  if (data.signedAt) {
    // Click-to-sign: the name in a script font (Great Vibes, embedded), no image.
    try {
      doc.registerFont("Signature", signatureFontTtf());
      doc.font("Signature").fontSize(30).fillColor("#0f2a6b").text(data.signerName, L, sy + 30, { width: 320, lineBreak: false });
    } catch {
      doc.font("Helvetica-Oblique").fontSize(20).fillColor("#0f2a6b").text(t(data.signerName), L, sy + 40, { width: 320 });
    }
  } else if (data.signaturePng) {
    try {
      doc.image(data.signaturePng, L, sy, { fit: [220, 80] });
    } catch {
      /* unreadable image: the printed name below still identifies the signer */
    }
  }
  doc.y = sy + 84;
  doc.moveTo(L, doc.y).lineTo(L + 240, doc.y).lineWidth(0.8).strokeColor(ink).stroke();
  doc.moveDown(0.3);
  doc.font("Helvetica-Bold").fontSize(10.5).fillColor(ink).text(t(data.signerName), L, doc.y, { width: 300 });
  if (data.signerSpecialty) doc.font("Helvetica").fontSize(9.5).fillColor(grey).text(t(data.signerSpecialty), { width: 300 });
  doc.font("Helvetica").fontSize(9.5).fillColor(grey).text(t(`Exequátur: ${data.signerExequatur}`), { width: 300 });
  if (data.signedAt) {
    doc.text(t(`Firmado: ${formatDrDateTime(data.signedAt, "es", "long")} (hora RD)`), { width: 320 });
    doc.font("Helvetica-Oblique").text("Firmado electrónicamente en DoctoresRD", { width: 320 });
  } else doc.text("Firma electrónica registrada en DoctoresRD", { width: 300 });

  doc.end();
  return done;
}
