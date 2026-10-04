/**
 * EMR phase 1 — Buscar Paciente.
 *
 *   POST /patients/lookup { cedula }   doctor | pharmacy | laboratory
 *   GET  /patients/lookup/history      patients this account looked up ("Historial")
 *
 * POST (not GET ?cedula=) so the cédula never lands in URLs, proxy/access logs or
 * browser history. Every lookup — found or not — appends an access_logs row
 * BEFORE the answer is sent; if the row can't be written, no data is returned.
 * Patients (and anonymous visitors) can never search or list patients.
 *
 * Gating (consistent with the doctor plan gate):
 *   doctor      active account + active plan (or past_due in grace) + current exequátur verification
 *   pharmacy /  active account + active plan (or past_due in grace) + admin-verified RNC
 *   laboratory  (checked on EVERY request, so record access stops when either lapses
 *               and comes back when fixed)
 */
import { Router, type Request, type Response } from "express";
import { isFacilityLicenseExpired, maskCedula, normalizeCedula, type PatientLookupHistoryItem } from "@doctoresrd/shared";
import { findPatientByCedula, getFacility, getPatient, patientCedulaMasked, toPatientLookup } from "../data/accountStore";
import { getAccessLog } from "../data/accessLog";
import { getDoctor, isPubliclyListed } from "../data/fake";
import { requireRoles } from "../middleware/auth";
import { moduleLogger } from "../observability/logger";
import { facilityHasActivePlan } from "../services/facilityBilling";
import { isVerificationCurrent } from "../services/billingGuards";
import { clientKey, createLimiter, sendRateLimited } from "../services/rateLimit";
import { getClientIp, hashClientIp } from "../services/reviewSecurity";

const log = moduleLogger("patient-lookup");

export const patientLookupRouter = Router();

/** Per account: 30 lookups / 10 min. Per IP: 60 / 10 min (several staff behind one NAT). */
export const LOOKUPS_PER_ACCOUNT = 30;
export const LOOKUPS_PER_IP = 60;
export const LOOKUP_WINDOW_MS = 10 * 60 * 1000;
export const lookupAccountLimiter = createLimiter(LOOKUPS_PER_ACCOUNT, LOOKUP_WINDOW_MS);
export const lookupIpLimiter = createLimiter(LOOKUPS_PER_IP, LOOKUP_WINDOW_MS);
export const HISTORY_LIMIT = 50;

const requireLookupRole = requireRoles("doctor", "pharmacy", "laboratory");

type Gate = { ok: true } | { ok: false; status: number; code: string; error: string };

/** May this logged-in actor use Buscar Paciente right now? */
export function lookupGate(role: string, actorId: string, now: Date = new Date()): Gate {
  if (role === "doctor") {
    const doc = getDoctor(actorId);
    if (!doc || doc.active === false) {
      return { ok: false, status: 401, code: "UNAUTHORIZED", error: "Tu sesión ya no es válida. Inicia sesión de nuevo." };
    }
    if (!isPubliclyListed(doc)) {
      return {
        ok: false,
        status: 403,
        code: "PLAN_REQUIRED",
        error: "Necesitas un plan activo para buscar pacientes. Actívalo en tu Perfil.",
      };
    }
    // Current exequátur verification (approved and not past licenseVerifiedUntil).
    if (!isVerificationCurrent(doc, now)) {
      return {
        ok: false,
        status: 403,
        code: "VERIFICATION_REQUIRED",
        error: "Tu exequátur debe estar verificado para buscar pacientes.",
      };
    }
    return { ok: true };
  }
  const f = getFacility(actorId);
  if (!f || !f.active || f.kind !== role) {
    return { ok: false, status: 401, code: "UNAUTHORIZED", error: "Tu sesión ya no es válida. Inicia sesión de nuevo." };
  }
  if (!facilityHasActivePlan(f, now)) {
    return {
      ok: false,
      status: 403,
      code: "PLAN_REQUIRED",
      error: "Necesitas un plan activo para buscar pacientes. Actívalo en tu Perfil.",
    };
  }
  // Admin-approved RNC (checked on every request: revoking stops access at once).
  if (f.verificationStatus !== "verified") {
    return {
      ok: false,
      status: 403,
      code: "VERIFICATION_REQUIRED",
      error:
        f.verificationStatus === "rejected"
          ? "Tu cuenta no fue verificada. Revisa el motivo en tu Perfil y corrige tus datos."
          : "Tu cuenta está en verificación: un administrador revisará tu RNC. Te avisaremos cuando esté lista.",
    };
  }
  // Phase 4: the verification expires (licenseVerifiedUntil) until the admin renews it.
  if (isFacilityLicenseExpired(f, now)) {
    return {
      ok: false,
      status: 403,
      code: "VERIFICATION_EXPIRED",
      error:
        "La verificación de tu habilitación venció. Escríbenos (Reportar problema) con tu habilitación vigente para renovarla.",
    };
  }
  return { ok: true };
}

function sendGate(res: Response, gate: Gate): boolean {
  if (gate.ok) return true;
  res.status(gate.status).json({ error: gate.error, code: gate.code });
  return false;
}

function userAgent(req: Request): string | null {
  const ua = req.headers["user-agent"];
  return typeof ua === "string" ? ua : null;
}

patientLookupRouter.post("/lookup", requireLookupRole, (req, res, next) => {
  (async () => {
    const { sub: actorId, role } = req.auth!;
    if (!sendGate(res, lookupGate(role, actorId))) return;

    const ip = clientKey(req);
    const acct = `${role}:${actorId}`;
    if (lookupAccountLimiter.isLimited(acct) || lookupIpLimiter.isLimited(ip)) {
      const wait = Math.max(lookupAccountLimiter.retryAfterSeconds(acct), lookupIpLimiter.retryAfterSeconds(ip));
      sendRateLimited(res, wait, "Demasiadas búsquedas de pacientes seguidas. Espera unos minutos.");
      return;
    }

    // Re-open from "Historial": by patient id, only for patients this account already looked up.
    const byId = typeof req.body?.patientId === "string" ? req.body.patientId.slice(0, 100) : "";
    let patient: ReturnType<typeof getPatient>;
    let cedula: string | null = null;
    if (byId) {
      const seen = await getAccessLog().lookupHistory(role, actorId, HISTORY_LIMIT);
      if (!seen.some((r) => r.patientId === byId)) {
        res.status(404).json({ error: "No encontramos ese paciente en tu historial.", code: "PATIENT_NOT_FOUND" });
        return;
      }
      patient = getPatient(byId);
      cedula = patient?.cedula ?? null;
    } else {
      cedula = normalizeCedula(req.body?.cedula);
      if (!cedula) {
        res.status(400).json({ error: "La cédula debe tener 11 dígitos (formato ###-#######-#).", code: "INVALID_CEDULA" });
        return;
      }
      patient = findPatientByCedula(cedula);
    }
    lookupAccountLimiter.record(acct);
    lookupIpLimiter.record(ip);

    const found = Boolean(patient && patient.active);
    try {
      await getAccessLog().append({
        actorType: role,
        actorId,
        patientId: found ? patient!.id : null,
        action: found ? "patient.lookup" : "patient.lookup_miss",
        entity: found ? `patient:${patient!.id}` : null,
        ipHash: hashClientIp(getClientIp(req)),
        userAgent: userAgent(req),
      });
    } catch (err) {
      log.error({ err: { message: (err as Error)?.message }, actor: acct }, "access log write failed; lookup refused");
      res.status(503).json({
        error: "No pudimos registrar la consulta. Intenta de nuevo en unos segundos.",
        code: "ACCESS_LOG_FAILED",
      });
      return;
    }
    // Never the full cédula in logs.
    log.info({ actor: acct, cedula: cedula ? maskCedula(cedula) : null, found, fromHistory: Boolean(byId) }, "patient lookup");
    if (!found) {
      res.status(404).json({ error: "No encontramos un paciente con esa cédula.", code: "PATIENT_NOT_FOUND" });
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    res.json(toPatientLookup(patient!));
  })().catch(next);
});

patientLookupRouter.get("/lookup/history", requireLookupRole, (req, res, next) => {
  (async () => {
    const { sub: actorId, role } = req.auth!;
    // History is available even without a plan (it only lists names they already saw).
    const rows = await getAccessLog().lookupHistory(role, actorId, HISTORY_LIMIT);
    const items: PatientLookupHistoryItem[] = [];
    for (const r of rows) {
      const p = getPatient(r.patientId);
      if (!p) continue;
      items.push({
        patientId: p.id,
        name: p.name,
        cedulaMasked: patientCedulaMasked(p),
        photoUrl: p.photoUrl,
        lastViewedAt: r.lastViewedAt,
        views: r.views,
      });
    }
    res.setHeader("Cache-Control", "no-store");
    res.json(items);
  })().catch(next);
});
