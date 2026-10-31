/**
 * Fase 5B — envío del comprobante al paciente por correo (Resend vía services/mail), patrón outbox:
 * fila en fact_fiscal_mails, reintentos con backoff, registro de entrega. Sin correo del paciente → "sin_correo"
 * (el comprobante sigue descargable). La dirección no se guarda; se resuelve al enviar. Nada de PII en logs.
 */
import type { Db } from "../db";
import { getPatient } from "../../data/accountStore";
import { sendMail, isValidEmail } from "../../services/mail";
import { moduleLogger } from "../../observability/logger";
import { fiscalPdf, ECF_NAME } from "./pdf";

const log = moduleLogger("facturacion.mail");
const BACKOFF_MIN = [1, 5, 30, 120, 360, 720];
export const MAIL_MAX_ATTEMPTS = 8;
const LOCK_MS = 120_000;

export async function processMail(db: Db, id: string, now = new Date()): Promise<string> {
  // claim: mover nextAttemptAt adelante evita doble envío entre instancias
  const c = await db.factFiscalMail.updateMany({ where: { id, status: "pendiente", nextAttemptAt: { lte: now } }, data: { nextAttemptAt: new Date(now.getTime() + LOCK_MS) } });
  if (c.count !== 1) return "skip";
  const m = await db.factFiscalMail.findUniqueOrThrow({ where: { id }, include: { doc: true } });
  const enc = await db.factEncounter.findUnique({ where: { id: m.doc.encounterId }, select: { patientId: true } });
  const email = enc ? getPatient(enc.patientId)?.email ?? null : null;
  if (!isValidEmail(email)) {
    await db.factFiscalMail.update({ where: { id }, data: { status: "sin_correo", lastError: "PACIENTE_SIN_CORREO" } });
    return "sin_correo";
  }
  const ent = await db.factBillingEntity.findUniqueOrThrow({ where: { id: m.entityId }, select: { name: true } });
  const { filename, pdf } = await fiscalPdf(db, m.entityId, m.docId);
  const tipo = ECF_NAME[m.doc.ecfType ?? ""] ?? "Comprobante fiscal electrónico";
  const attachments = [{ filename, content: pdf.toString("base64") }];
  if (m.doc.signedXml) attachments.push({ filename: `${m.doc.encf}.xml`, content: Buffer.from(m.doc.signedXml).toString("base64") });
  const r = await sendMail({
    to: email!, tag: "fact_comprobante", idempotencyKey: `fact-mail-${m.id}`,
    subject: `${tipo} ${m.doc.encf} — ${ent.name}`,
    text: `Adjunto su ${tipo.toLowerCase()} ${m.doc.encf} emitido por ${ent.name}.\n\nEste correo solo contiene su comprobante fiscal. No responda a este mensaje.`,
    attachments,
  });
  const attempts = m.attempts + 1;
  if (r.sent) {
    await db.factFiscalMail.update({ where: { id }, data: { status: "enviado", attempts, sentAt: now, providerId: r.id ?? null, lastError: null } });
    return "enviado";
  }
  const code = r.reason === "not_configured" ? "CORREO_NO_CONFIGURADO" : r.reason === "invalid_recipient" ? "CORREO_INVALIDO" : "ENVIO_FALLIDO";
  const final = r.reason === "invalid_recipient" || attempts >= MAIL_MAX_ATTEMPTS;
  await db.factFiscalMail.update({ where: { id }, data: {
    attempts, lastError: code, status: final ? "fallido" : "pendiente",
    nextAttemptAt: new Date(now.getTime() + BACKOFF_MIN[Math.min(attempts - 1, BACKOFF_MIN.length - 1)] * 60_000),
  } });
  log.warn({ mailId: id, attempts, code }, "fact comprobante mail not sent");
  return final ? "fallido" : "retry";
}

let queue: Promise<unknown> = Promise.resolve();
export function sweepMails(db: Db, now = new Date(), limit = 25): Promise<number> {
  const run = queue.then(async () => {
    const due = await db.factFiscalMail.findMany({ where: { status: "pendiente", nextAttemptAt: { lte: now } }, select: { id: true }, orderBy: { nextAttemptAt: "asc" }, take: limit });
    let n = 0;
    for (const d of due) if ((await processMail(db, d.id, now)) !== "skip") n++;
    return n;
  });
  queue = run.catch(() => undefined);
  return run;
}
