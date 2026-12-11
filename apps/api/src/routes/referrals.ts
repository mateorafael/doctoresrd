/**
 * Doctor-to-doctor patient referrals.
 *
 * Only a doctor who passes the same gate as "Buscar paciente" (active, plan or free
 * mode, current verification, exequátur) can refer, only to ANOTHER active, public
 * doctor, and only a patient they already have access to (a logged cédula lookup
 * or an earlier referral). The referral, the sender's "referral.send" row and the
 * receiver's "referral.received" row are stored together (fail closed); the latter
 * grants the receiver record access the same way a lookup does. The receiving
 * doctor is emailed (no clinical details).
 */
import { Router, type Request, type Response } from "express";
import {
  REFERRAL_NOTE_MAX,
  REFERRAL_SIGNATURE_MAX_BYTES,
  formatCedula,
  maskCedula,
  normalizeCedula,
  type ReferralDetail,
  type ReferralDoctorRef,
  type ReferralInbox,
  type ReferralSummary,
} from "@doctoresrd/shared";
import { findPatientByCedula, getPatient } from "../data/accountStore";
import { getAccessLog, type AccessLogInput } from "../data/accessLog";
import { doctorCredentials } from "../data/authStore";
import { getDoctor, isPubliclyListed } from "../data/fake";
import { getReferralStore, type ReferralRow } from "../data/referralStore";
import { requireRoles } from "../middleware/auth";
import { moduleLogger } from "../observability/logger";
import { sendMail } from "../services/mail";
import { clientKey, createLimiter, sendRateLimited } from "../services/rateLimit";
import { buildReferralEmail } from "../services/referralEmail";
import { renderReferralPdf } from "../services/referralPdf";
import { getClientIp, hashClientIp } from "../services/reviewSecurity";
import { lookupGate } from "./patientLookup";

const log = moduleLogger("referrals");
/** Doctor-to-doctor referrals. */
export const referralsRouter = Router();

/** Max referrals per doctor per day. */
export const REFERRALS_PER_DOCTOR_PER_DAY = 20;
const REFERRALS_PER_IP = 40;
const referralDoctorLimiter = createLimiter(REFERRALS_PER_DOCTOR_PER_DAY, 24 * 60 * 60 * 1000, "referrals.referralDoctorLimiter");
const referralIpLimiter = createLimiter(REFERRALS_PER_IP, 60 * 60 * 1000, "referrals.referralIpLimiter");
const referralReadLimiter = createLimiter(300, 10 * 60 * 1000, "referrals.referralReadLimiter");
const LIST_LIMIT = 100;

const requireDoctor = requireRoles("doctor");

/** Error response. */
function bad(res: Response, status: number, code: string, error: string) {
  res.status(status).json({ error, code });
}

/** User-Agent for the audit log. */
function ua(req: Request): string | null {
  const v = req.headers["user-agent"];
  return typeof v === "string" ? v.slice(0, 300) : null;
}

/** Trimmed text up to max chars. */
function cleanText(v: unknown, max: number): string {
  // eslint-disable-next-line no-control-regex -- strip control chars from free text
  return typeof v === "string" ? v.replace(/\r\n/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim().slice(0, max) : "";
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Decodes a PNG data URL / base64 string; null when not a (small enough) PNG. */
export function decodeSignaturePng(v: unknown): Buffer | null {
  if (typeof v !== "string") return null;
  const b64 = v.replace(/^data:image\/png;base64,/, "").trim();
  if (!b64 || b64.length > Math.ceil(REFERRAL_SIGNATURE_MAX_BYTES / 3) * 4 + 4 || !/^[A-Za-z0-9+/]+=*$/.test(b64)) return null;
  const buf = Buffer.from(b64, "base64");
  if (buf.length < 67 || buf.length > REFERRAL_SIGNATURE_MAX_BYTES || !buf.subarray(0, 8).equals(PNG_MAGIC)) return null;
  return buf;
}

/** Name and specialty of a doctor. */
function doctorRef(id: string): ReferralDoctorRef {
  const d = getDoctor(id);
  return { id, name: d?.name ?? "Médico", specialty: d?.specialtyNameEs ?? d?.specialtyName ?? null, profilePath: `/doctores/${encodeURIComponent(id)}` };
}

/** Referral list item. */
function summary(r: ReferralRow): ReferralSummary {
  const p = getPatient(r.patientId);
  return {
    id: r.id,
    createdAt: r.createdAt,
    from: doctorRef(r.fromDoctorId),
    to: doctorRef(r.toDoctorId),
    patientId: r.patientId,
    patientName: p?.name ?? "Paciente",
    patientCedulaMasked: p?.cedula ? maskCedula(p.cedula) : "—",
    ...(p?.cedula ? { patientCedula: formatCedula(p.cedula) } : {}),
    readAt: r.readAt,
  };
}

/** Requires an approved doctor with exequátur; responds if not. */
function gateOrFail(req: Request, res: Response): boolean {
  const gate = lookupGate("doctor", req.auth!.sub);
  if (!gate.ok) {
    res.status(gate.status).json({ error: gate.error, code: gate.code });
    return false;
  }
  return true;
}

/** Rate limit for reads; true if blocked. */
function readLimited(req: Request, res: Response): boolean {
  const k = `doctor:${req.auth!.sub}`;
  if (referralReadLimiter.isLimited(k)) {
    sendRateLimited(res, referralReadLimiter.retryAfterSeconds(k), "Demasiadas solicitudes seguidas. Espera unos minutos.");
    return true;
  }
  referralReadLimiter.record(k);
  return false;
}

/** Can the signed-in doctor refer patients to this doctor? (Profile button.) */
referralsRouter.get("/can-refer/:doctorId", requireDoctor, (req, res) => {
  const me = req.auth!.sub;
  const to = getDoctor(String(req.params.doctorId));
  res.json({ canRefer: Boolean(to && to.id !== me && isPubliclyListed(to)) });
});

/** Who signs (click-to-sign preview): the doctor's own profile. No saved image is reused. */
function signerSnapshot(doctorId: string): { signerName: string; signerExequatur: string; signerSpecialty: string | null } {
  const me = getDoctor(doctorId);
  return {
    signerName: cleanText(me?.name ?? "", 120),
    signerExequatur: cleanText(me?.exequaturNumber ?? "", 40),
    signerSpecialty: me?.specialtyNameEs ?? me?.specialtyName ?? null,
  };
}

/** Preview of the doctor's electronic signature block. */
referralsRouter.get("/signature", requireDoctor, (req, res) => {
  res.json(signerSnapshot(req.auth!.sub));
});

/** The click time must be a real, recent instant (not future, at most 12 h old). */
function validSignedAt(v: unknown, now = new Date()): string | null {
  if (typeof v !== "string" || v.length > 40) return null;
  const t = Date.parse(v);
  if (!Number.isFinite(t)) return null;
  if (t > now.getTime() + 2 * 60_000 || t < now.getTime() - 12 * 3600_000) return null;
  return new Date(t).toISOString();
}

/** Sends a signed referral (receiver is emailed). */
referralsRouter.post("/", requireDoctor, (req, res, next) => {
  (async () => {
    const fromId = req.auth!.sub;
    if (!gateOrFail(req, res)) return;
    const acct = `doctor:${fromId}`;
    const ip = clientKey(req);
    if (referralDoctorLimiter.isLimited(acct) || referralIpLimiter.isLimited(ip)) {
      const wait = Math.max(referralDoctorLimiter.retryAfterSeconds(acct), referralIpLimiter.retryAfterSeconds(ip));
      sendRateLimited(res, wait, "Has enviado muchas referencias. Intenta más tarde.");
      return;
    }
    const b = (req.body ?? {}) as Record<string, unknown>;
    const toId = typeof b.toDoctorId === "string" ? b.toDoctorId.slice(0, 100) : "";
    const to = toId ? getDoctor(toId) : undefined;
    if (to && to.id === fromId) return bad(res, 400, "SELF_REFERRAL", "No puedes referirte un paciente a ti mismo.");
    if (!to || !isPubliclyListed(to)) return bad(res, 404, "DOCTOR_NOT_FOUND", "No encontramos a ese médico.");

    const note = cleanText(b.note, REFERRAL_NOTE_MAX + 1);
    if (note.length < 10) return bad(res, 400, "NOTE_REQUIRED", "Escribe una nota sobre el paciente y el motivo de la referencia.");
    if (note.length > REFERRAL_NOTE_MAX) return bad(res, 400, "NOTE_TOO_LONG", `La nota no puede pasar de ${REFERRAL_NOTE_MAX} caracteres.`);
    // Click-to-sign: the snapshot comes from the doctor's own profile, never from the body.
    const signedAt = b.signed === true ? validSignedAt(b.signedAt) : null;
    if (!signedAt) return bad(res, 400, "SIGNATURE_REQUIRED", "Firma la referencia (botón «Firmar») antes de enviar. / Sign the referral before sending.");
    const { signerName, signerExequatur, signerSpecialty } = signerSnapshot(fromId);
    if (signerName.length < 3) return bad(res, 400, "SIGNER_NAME_REQUIRED", "Tu perfil no tiene nombre completo.");
    if (!signerExequatur) return bad(res, 400, "SIGNER_EXEQUATUR_REQUIRED", "Agrega tu número de exequátur en tu perfil antes de firmar.");

    const cedula = normalizeCedula(b.cedula);
    if (!cedula) return bad(res, 400, "INVALID_CEDULA", "La cédula debe tener 11 dígitos (formato ###-#######-#).");
    referralDoctorLimiter.record(acct);
    referralIpLimiter.record(ip);
    const patient = findPatientByCedula(cedula);
    // Same answer for "doesn't exist" and "you have no access": no cédula probing.
    if (!patient || !patient.active || !(await getAccessLog().hasLookedUp("doctor", fromId, patient.id))) {
      return bad(
        res,
        404,
        "PATIENT_NOT_ACCESSIBLE",
        "No encontramos ese paciente entre los que has buscado. Búscalo primero en Buscar pacientes."
      );
    }

    const base = { ipHash: hashClientIp(getClientIp(req)), userAgent: ua(req), patientId: patient.id };
    let row: ReferralRow;
    try {
      row = await getReferralStore().create(
        { fromDoctorId: fromId, toDoctorId: to.id, patientId: patient.id, note, signaturePng: null, signerName, signerExequatur, signerSpecialty, signedAt },
        (id): AccessLogInput[] => [
          { ...base, actorType: "doctor", actorId: fromId, action: "referral.send", entity: `referral:${id}:to:${to.id}` },
          { ...base, actorType: "doctor", actorId: to.id, action: "referral.received", entity: `referral:${id}:from:${fromId}` },
        ]
      );
    } catch (err) {
      log.error({ err: { message: (err as Error)?.message } }, "referral store failed");
      return bad(res, 503, "ACCESS_LOG_FAILED", "No pudimos registrar la referencia. Intenta de nuevo.");
    }

    const email = doctorCredentials.find((c) => c.doctorId === to.id)?.email ?? to.email ?? null;
    let emailSent = false;
    if (email) {
      const from = getDoctor(fromId);
      try {
        const r = await sendMail(buildReferralEmail({ to: email, toName: to.name, fromName: from?.name ?? "Un médico", toDoctorId: to.id }));
        emailSent = r.sent;
      } catch (err) {
        log.warn({ err: { message: (err as Error)?.message } }, "referral email failed");
      }
    }
    log.info({ referral: row.id, from: fromId, to: to.id, emailSent }, "referral created");
    res.status(201).json({ ...summary(row), emailSent });
  })().catch(next);
});

/** Received referrals. */
referralsRouter.get("/received", requireDoctor, (req, res, next) => {
  (async () => {
    if (readLimited(req, res)) return;
    const store = getReferralStore();
    const rows = await store.received(req.auth!.sub, LIST_LIMIT);
    const body: ReferralInbox = { items: rows.map(summary), unread: await store.unreadCount(req.auth!.sub) };
    res.json(body);
  })().catch(next);
});

/** Unread count. */
referralsRouter.get("/received/unread", requireDoctor, (req, res, next) => {
  getReferralStore()
    .unreadCount(req.auth!.sub)
    .then((unread) => res.json({ unread }))
    .catch(next);
});

/** Sent referrals. */
referralsRouter.get("/sent", requireDoctor, (req, res, next) => {
  (async () => {
    if (readLimited(req, res)) return;
    const rows = await getReferralStore().sent(req.auth!.sub, LIST_LIMIT);
    res.json({ items: rows.map(summary), unread: 0 } satisfies ReferralInbox);
  })().catch(next);
});

/** Referral where the doctor is sender or receiver. */
async function loadOwn(req: Request, res: Response): Promise<{ row: ReferralRow; isReceiver: boolean } | null> {
  const row = await getReferralStore().get(String(req.params.id).slice(0, 100));
  const me = req.auth!.sub;
  if (!row || (row.fromDoctorId !== me && row.toDoctorId !== me)) {
    bad(res, 404, "REFERRAL_NOT_FOUND", "No encontramos esa referencia.");
    return null;
  }
  return { row, isReceiver: row.toDoctorId === me };
}

/** One referral (marks it read for the receiver). */
referralsRouter.get("/:id", requireDoctor, (req, res, next) => {
  (async () => {
    if (readLimited(req, res)) return;
    const own = await loadOwn(req, res);
    if (!own) return;
    const { row, isReceiver } = own;
    if (isReceiver && !row.readAt) {
      await getReferralStore().markRead(row.id);
      row.readAt = new Date().toISOString();
    }
    const body: ReferralDetail = {
      ...summary(row),
      note: row.note,
      signatureDataUrl: row.signaturePng ? `data:image/png;base64,${row.signaturePng.toString("base64")}` : null,
      signerName: row.signerName,
      signerExequatur: row.signerExequatur,
      signerSpecialty: row.signerSpecialty,
      signedAt: row.signedAt,
    };
    res.json(body);
  })().catch(next);
});

/** Referral PDF. */
referralsRouter.get("/:id/pdf", requireDoctor, (req, res, next) => {
  (async () => {
    if (readLimited(req, res)) return;
    const own = await loadOwn(req, res);
    if (!own) return;
    const { row } = own;
    const s = summary(row);
    const from = getDoctor(row.fromDoctorId);
    const pdf = await renderReferralPdf(
      {
        createdAt: row.createdAt,
        from: { name: s.from.name, specialty: s.from.specialty, exequatur: from?.exequaturNumber ?? null, institution: from?.locations?.[0]?.name || null },
        to: { name: s.to.name, specialty: s.to.specialty },
        patientName: s.patientName,
        patientCedulaMasked: s.patientCedula ?? s.patientCedulaMasked,
        note: row.note,
        signaturePng: row.signaturePng,
        signerName: row.signerName,
        signerExequatur: row.signerExequatur,
        signerSpecialty: row.signerSpecialty,
        signedAt: row.signedAt,
      },
      { compress: req.query.compress !== "0" }
    );
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="referencia-${row.id}.pdf"`);
    res.setHeader("Cache-Control", "no-store");
    res.end(pdf);
  })().catch(next);
});
