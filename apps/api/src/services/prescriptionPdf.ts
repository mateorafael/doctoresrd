/**
 * EMR phase 2 — prescription (receta) PDF, rendered on the server with PDFKit.
 *
 * Chosen over a client-side print page because the output is the same on every
 * device/browser (pharmacies print from all kinds of machines), the layout can't
 * be altered by browser print settings, and it can be tested byte-for-byte.
 *
 * Everything printed comes from the entry's frozen snapshot (data.patient /
 * data.prescriber): later profile changes never alter a signed receta.
 * Standard Helvetica (WinAnsi) covers Spanish (á é í ó ú ñ ü ¿ ¡); anything else
 * is replaced so the PDF never breaks.
 */
import PDFDocument from "pdfkit";
import { formatDrDate, formatDrDateTime, signedByLine, type PrescriptionData, type RecordEntry } from "@doctoresrd/shared";

type PrescriptionPdfOptions = {
  /** Tests: uncompressed content streams so the text can be inspected. */
  compress?: boolean;
  /** Entry that corrects this one (the PDF is then marked CORREGIDA). */
  correctedBy?: Pick<RecordEntry, "id" | "occurredAt"> | null;
  /** Entry this one corrects. */
  corrects?: Pick<RecordEntry, "id" | "occurredAt"> | null;
  now?: Date;
};

/** Keep printable WinAnsi characters only. */
export function pdfSafe(s: unknown): string {
  return String(s ?? "")
    .normalize("NFC")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[^\x20-\x7e\xa0-\xff\u2013\u2014\u2022\u2026\n]/g, "?");
}

/** Type guard for prescription data. */
function isPrescriptionData(d: unknown): d is PrescriptionData {
  return Boolean(d && typeof d === "object" && (d as { kind?: unknown }).kind === "prescription");
}

/** Prescription PDF. */
export function renderPrescriptionPdf(entry: RecordEntry, opts: PrescriptionPdfOptions = {}): Promise<Buffer> {
  if (entry.type !== "prescription" || !isPrescriptionData(entry.data)) {
    return Promise.reject(Object.assign(new Error("Not a prescription"), { code: "NOT_A_PRESCRIPTION" }));
  }
  const data = entry.data;
  const doc = new PDFDocument({
    size: "LETTER",
    margins: { top: 54, bottom: 54, left: 60, right: 60 },
    compress: opts.compress ?? true,
    info: {
      Title: pdfSafe(`Receta — ${data.patient.name}`),
      Author: pdfSafe(data.prescriber.name),
      Subject: "Receta médica",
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
  const brand = "#1d4ed8";
  const grey = "#4b5563";
  const t = (s: unknown) => pdfSafe(s);

  // Header: institution + prescriber.
  doc.fillColor("#111827").font("Helvetica-Bold").fontSize(15).text(t(data.prescriber.institutionName), { width: W });
  doc.font("Helvetica").fontSize(9.5).fillColor(grey).text(t(data.prescriber.institutionAddress), { width: W });
  if (data.prescriber.phone) doc.text(t(`Tel.: ${data.prescriber.phone}`), { width: W });
  doc.moveDown(0.6);
  doc.fillColor("#111827").font("Helvetica-Bold").fontSize(12).text(t(data.prescriber.name), { width: W });
  doc.font("Helvetica").fontSize(10).fillColor(grey);
  if (data.prescriber.specialty) doc.text(t(data.prescriber.specialty), { width: W });
  if (data.prescriber.exequatur) doc.text(t(`Exequátur: ${data.prescriber.exequatur}`), { width: W });
  doc.moveDown(0.5);
  doc.moveTo(L, doc.y).lineTo(L + W, doc.y).lineWidth(2).strokeColor(brand).stroke();
  doc.moveDown(0.6);

  // Title + date/time.
  doc.font("Helvetica-Bold").fontSize(13).fillColor(brand).text("RECETA MÉDICA", { width: W });
  doc
    .font("Helvetica")
    .fontSize(10)
    .fillColor("#111827")
    .text(t(`Fecha y hora: ${formatDrDateTime(entry.occurredAt, "es", "long")}`), { width: W });
  doc.x = L;
  doc.moveDown(0.8);

  // Phase 4: corrected AFTER it was dispensed = ANULADA (voided), with a watermark.
  const voided = Boolean(opts.correctedBy && entry.fulfilledAt);
  if (voided) {
    const cx = doc.page.width / 2;
    const cy = doc.page.height / 2;
    const y0 = doc.y;
    doc.save();
    doc.rotate(-30, { origin: [cx, cy] });
    doc.font("Helvetica-Bold").fontSize(96).fillColor("#b91c1c").fillOpacity(0.12);
    doc.text("ANULADA", cx - 260, cy - 50, { width: 520, align: "center", lineBreak: false });
    doc.restore();
    doc.fillOpacity(1);
    doc.x = L;
    doc.y = y0;
  }
  if (opts.correctedBy) {
    doc
      .font("Helvetica-Bold")
      .fontSize(10)
      .fillColor("#b91c1c")
      .text(
        t(
          voided
            ? `ANULADA — el médico corrigió esta receta después de despacharse (corrección del ${formatDrDateTime(opts.correctedBy.occurredAt, "es")}). Vale la receta corregida. No despachar esta.`
            : `CORREGIDA — esta receta fue reemplazada por la del ${formatDrDateTime(opts.correctedBy.occurredAt, "es")}. No despachar.`
        ),
        { width: W }
      );
    doc.moveDown(0.5);
  }
  if (entry.fulfilledAt) {
    doc
      .font("Helvetica-Bold")
      .fontSize(10)
      .fillColor("#0f766e")
      .text(
        t(
          `DESPACHADA por ${entry.fulfilledByName ?? "farmacia"} el ${formatDrDateTime(entry.fulfilledAt, "es")}`.replace(/\.?$/, ".") +
            " No volver a despachar."
        ),
        { width: W }
      );
    doc.moveDown(0.5);
  }
  if (opts.corrects) {
    doc
      .font("Helvetica-Oblique")
      .fontSize(9.5)
      .fillColor(grey)
      .text(t(`Corrige la receta del ${formatDrDateTime(opts.corrects.occurredAt, "es")}.`), { width: W });
    doc.moveDown(0.4);
  }

  // Patient block.
  const p = data.patient;
  const ageText =
    p.age != null
      ? `${p.age} años${p.birthDate ? ` (nac. ${formatDrDate(`${p.birthDate}T12:00:00.000Z`, "es", "medium")})` : ""}`
      : p.birthDate
        ? `Nac. ${formatDrDate(`${p.birthDate}T12:00:00.000Z`, "es", "medium")}`
        : "—";
  const row = (label: string, value: string) => {
    doc.font("Helvetica-Bold").fontSize(10).fillColor("#111827").text(t(`${label}: `), { continued: true });
    doc.font("Helvetica").text(t(value), { width: W });
  };
  row("Paciente", p.name);
  row("Cédula", p.cedula || "—");
  row("Edad", ageText);
  if (p.insurance) row("Seguro médico", `${p.insurance.insurerName}${p.insurance.plan ? ` · ${p.insurance.plan}` : ""} — Afiliado/póliza ${p.insurance.policyNumber}`);
  if (data.diagnosis) row("Diagnóstico", data.diagnosis);
  doc.moveDown(0.8);

  // Rx.
  doc.font("Helvetica-Bold").fontSize(20).fillColor(brand).text("Rx", { width: W });
  doc.moveDown(0.2);
  data.medications.forEach((m, i) => {
    if (doc.y > doc.page.height - doc.page.margins.bottom - 140) doc.addPage();
    doc
      .font("Helvetica-Bold")
      .fontSize(11)
      .fillColor("#111827")
      .text(t(`${i + 1}. ${m.name} ${m.concentration} — ${m.form}`), { width: W });
    doc
      .font("Helvetica")
      .fontSize(10)
      .fillColor("#111827")
      .text(t(`Dosis: ${m.dose} · Frecuencia: ${m.frequency} · Duración: ${m.duration}`), L + 14, doc.y, { width: W - 14 })
      .text(t(`Cantidad: ${m.quantity}`), { width: W - 14 });
    if (m.instructions) doc.font("Helvetica-Oblique").text(t(`Indicaciones: ${m.instructions}`), { width: W - 14 });
    doc.x = L;
    doc.moveDown(0.6);
  });

  if (entry.body.trim()) {
    doc.moveDown(0.2);
    doc.font("Helvetica-Bold").fontSize(10).fillColor("#111827").text("Indicaciones adicionales", { width: W });
    doc.font("Helvetica").fontSize(10).text(t(entry.body), { width: W });
  }

  // Signature line (bottom of the last page).
  const sigTop = Math.max(doc.y + 40, doc.page.height - doc.page.margins.bottom - 120);
  if (sigTop > doc.page.height - doc.page.margins.bottom - 90) doc.addPage();
  const y = Math.max(doc.y + 40, doc.page.height - doc.page.margins.bottom - 120);
  const sigW = 240;
  const sigX = L + W - sigW;
  doc.moveTo(sigX, y).lineTo(sigX + sigW, y).lineWidth(0.8).strokeColor("#111827").stroke();
  doc
    .font("Helvetica-Bold")
    .fontSize(10)
    .fillColor("#111827")
    .text(t(data.prescriber.name), sigX, y + 4, { width: sigW, align: "center" });
  doc.font("Helvetica").fontSize(9).fillColor(grey);
  if (data.prescriber.exequatur) doc.text(t(`Exequátur ${data.prescriber.exequatur}`), sigX, doc.y, { width: sigW, align: "center" });
  doc.text("Firma y sello", sigX, doc.y, { width: sigW, align: "center" });

  doc
    .font("Helvetica")
    .fontSize(8)
    .fillColor(grey)
    .text(
      t(
        `Firmado electrónicamente en DoctoresRD por ${signedByLine(entry)} el ${formatDrDateTime(entry.createdAt, "es")} · ` +
          `Receta ${entry.id}`
      ),
      L,
      doc.page.height - doc.page.margins.bottom - 24,
      { width: W, align: "center", lineBreak: true }
    );

  doc.end();
  return done;
}

/** Tests / debugging: text of an UNCOMPRESSED PDFKit document (hex-encoded runs). */
export function extractPdfText(pdf: Buffer): string {
  const src = pdf.toString("latin1");
  const parts: string[] = [];
  const re = /\[([^\]]*)\]\s*TJ|<([0-9a-fA-F]+)>\s*Tj/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const hexes = m[1] !== undefined ? [...m[1].matchAll(/<([0-9a-fA-F]+)>/g)].map((x) => x[1]!) : [m[2]!];
    parts.push(hexes.map((h) => Buffer.from(h, "hex").toString("latin1")).join(""));
  }
  return parts.join("\n");
}
