/**
 * Admin routes for doctors: list, detail, edit, and exequátur verification.
 */
import { Router, type Request, type Response } from "express";
import { deliverAdminPasswordReset, type AdminResetDelivery } from "../services/passwordResetEmail";
import { doctors, getDoctor, toSummary } from "../data/fake";
import {
  createPasswordReset,
  doctorCredentials,
  deleteDoctorAccount,
  updateDoctorEmail,
} from "../data/authStore";
import {
  listProblemReports,
  setProblemReportResolved,
  toAdminProblemReport,
} from "../data/reportStore";
import { requireAdminAuth } from "../middleware/auth";
import {
  canApproveFacility,
  createAccountPasswordReset,
  findFacilityByEmail,
  findPatientByEmail,
  getFacility,
  listFacilities,
  setFacilityVerification,
  toAdminFacilityRow,
} from "../data/accountStore";
import { getAccessLog } from "../data/accessLog";
import { moduleLogger } from "../observability/logger";
import { getClientIp, hashClientIp } from "../services/reviewSecurity";
import { adminResolveVerification, getAdminPlanInfo } from "../services/billing";
import {
  addDaysToDateKey,
  dateKeyFromInput,
  drDayStart,
  isEventLevel,
  type AccessLogAction,
  type EventLevel,
} from "@doctoresrd/shared";
import { getEventsSummary, markEventsRead, queryEvents, recordEvent, type EventQuery } from "../observability/events";
import { MAX_READ_IDS } from "../observability/eventReads";
import { maskEmail } from "../observability/redact";
import { facilityLicenseUntilFromDay, isFacilityLicenseExpired } from "@doctoresrd/shared";
import { buildFacilityVerificationEmail, sendFacilityEmail } from "../services/facilityEmails";
import { buildDoctorVerificationEmail } from "../services/doctorVerificationEmails";

/** Records an admin action in the event log. */
function adminAction(summary: string, doctorId: string | null, details: Record<string, unknown>): void {
  recordEvent({ type: "admin.action", summary, doctorId, details });
}

const log = moduleLogger("admin");

/**
 * Verification decisions go to the append-only access log FIRST (actor admin);
 * if that row can't be written nothing changes (503).
 */
async function auditVerification(req: Request, res: Response, action: AccessLogAction, entity: string): Promise<boolean> {
  try {
    const ua = req.headers["user-agent"];
    await getAccessLog().append({
      actorType: "admin",
      actorId: req.auth?.sub ?? "admin",
      patientId: null,
      action,
      entity,
      ipHash: hashClientIp(getClientIp(req)),
      userAgent: typeof ua === "string" ? ua : null,
    });
    return true;
  } catch (err) {
    log.error({ err: { message: (err as Error)?.message }, action, entity }, "verification audit write failed; refused");
    res.status(503).json({
      error: "No pudimos registrar la decisión. Intenta de nuevo en unos segundos.",
      code: "ACCESS_LOG_FAILED",
    });
    return false;
  }
}

/** Admin doctor routes. */
export const adminRouter = Router();

adminRouter.use(requireAdminAuth);

/** Pending verifications first, then by name. */
function sortDoctorsForAdmin<T extends { verificationStatus: string; name: string }>(
  list: T[]
): T[] {
  const order = { pending: 0, verified: 1, rejected: 2, none: 3 } as const;
  return [...list].sort((a, b) => {
    const oa = order[a.verificationStatus as keyof typeof order] ?? 9;
    const ob = order[b.verificationStatus as keyof typeof order] ?? 9;
    if (oa !== ob) return oa - ob;
    return a.name.localeCompare(b.name, "es");
  });
}

/** Doctor summary + plan info (plan, status, renewal date) for admin views (item 20). */
function adminDoctorRow(d: Parameters<typeof toSummary>[0]) {
  return { ...toSummary(d), ...getAdminPlanInfo(d.id), hidden: Boolean((d as { hidden?: boolean }).hidden) };
}

/** List ALL doctor users (pending verification first). */
adminRouter.get("/doctors", (_req, res) => {
  res.json(sortDoctorsForAdmin(doctors.map((d) => adminDoctorRow(d))));
});

/** One doctor. */
adminRouter.get("/doctors/:id", (req, res) => {
  const doc = getDoctor(req.params.id);
  if (!doc) {
    res.status(404).json({ error: "Doctor not found", code: "DOCTOR_NOT_FOUND" });
    return;
  }
  res.json(adminDoctorRow(doc));
});

/** Edits a doctor. */
adminRouter.patch("/doctors/:id", (req, res) => {
  const doc = getDoctor(req.params.id);
  if (!doc) {
    res.status(404).json({ error: "Doctor not found", code: "DOCTOR_NOT_FOUND" });
    return;
  }

  try {
    if (typeof req.body?.active === "boolean") {
      doc.active = req.body.active;
      adminAction(
        `Admin ${req.body.active ? "activó" : "desactivó"} a ${doc.name}`,
        doc.id,
        { action: "set_active", active: req.body.active }
      );
    }
    if (typeof req.body?.hidden === "boolean") {
      doc.hidden = req.body.hidden;
      adminAction(
        `Admin ${req.body.hidden ? "ocultó del público" : "volvió a mostrar al público"} a ${doc.name}`,
        doc.id,
        { action: "set_hidden", hidden: req.body.hidden }
      );
    }
    if (typeof req.body?.email === "string") {
      updateDoctorEmail(req.params.id, req.body.email);
      adminAction(`Admin cambió el correo de ${doc.name}`, doc.id, {
        action: "change_email",
        email: maskEmail(req.body.email),
      });
    }
    res.json(adminDoctorRow(getDoctor(req.params.id)!));
  } catch (err) {
    const code = (err as { code?: string }).code;
    const message = err instanceof Error ? err.message : "Update failed";
    const status =
      code === "DOCTOR_NOT_FOUND"
        ? 404
        : code === "EMAIL_TAKEN"
          ? 409
          : 400;
    res.status(status).json({ error: message, code: code ?? "UPDATE_ERROR" });
  }
});

/**
 * Delete a doctor account (clean up test sign-ups). 409 for seeded demo doctors
 * (SEED_DOCTOR) or doctors with any non-cancelled booking (HAS_BOOKINGS); cancelled
 * bookings are deleted together with the account.
 */
adminRouter.delete("/doctors/:id", (req, res) => {
  try {
    const name = getDoctor(req.params.id)?.name ?? req.params.id;
    deleteDoctorAccount(req.params.id);
    adminAction(`Admin borró la cuenta de ${name}`, req.params.id, { action: "delete_doctor" });
    res.json({ ok: true, deleted: req.params.id });
  } catch (err) {
    const code = (err as { code?: string }).code;
    const message = err instanceof Error ? err.message : "Delete failed";
    res
      .status(code === "DOCTOR_NOT_FOUND" ? 404 : code ? 409 : 500)
      .json({ error: message, code: code ?? "DELETE_ERROR" });
  }
});

/** Audit row for an admin-triggered reset, written BEFORE the link is created (fail closed). */
async function auditReset(req: Request, res: Response, entity: string): Promise<boolean> {
  try {
    const ua = req.headers["user-agent"];
    await getAccessLog().append({
      actorType: "admin",
      actorId: req.auth?.sub ?? "admin",
      patientId: null,
      action: "admin.user_reset",
      entity,
      ipHash: hashClientIp(getClientIp(req)),
      userAgent: typeof ua === "string" ? ua : null,
    });
    return true;
  } catch {
    res.status(503).json({ error: "No pudimos registrar la acción. Intenta de nuevo en unos segundos.", code: "ACCESS_LOG_FAILED" });
    return false;
  }
}

/** What the admin sees: never the reset link (it only goes to the user's inbox). */
function withoutLink(d: AdminResetDelivery) {
  return d.emailed
    ? { emailed: true as const, emailTo: d.emailTo, expiresAt: d.expiresAt }
    : { emailed: false as const, reason: d.reason, expiresAt: d.expiresAt };
}

/**
 * Password reset for a doctor: emails the 1 h single-use link when mail is configured
 * ({ ok, emailed: true, emailTo (masked) }); otherwise returns it for the admin to
 * share ({ ok, emailed: false, reason, resetUrl }).
 */
adminRouter.post("/doctors/:id/password-reset", (req, res, next) => {
  (async () => {
    if (!getDoctor(req.params.id)) {
      res.status(404).json({ error: "Doctor not found", code: "DOCTOR_NOT_FOUND" });
      return;
    }
    if (!(await auditReset(req, res, `user:doctor:${req.params.id} password reset`))) return;
    let result;
    try {
      result = createPasswordReset(req.params.id);
    } catch (err) {
      const code = (err as { code?: string }).code;
      const message = err instanceof Error ? err.message : "Reset failed";
      res.status(code === "DOCTOR_NOT_FOUND" ? 404 : 400).json({ error: message, code: code ?? "RESET_ERROR" });
      return;
    }
    const doc = getDoctor(req.params.id);
    const email = doctorCredentials.find((c) => c.doctorId === req.params.id)?.email ?? doc?.email ?? null;
    const delivery = await deliverAdminPasswordReset({
      to: email,
      name: doc?.name ?? null,
      resetUrl: result.resetUrl,
      expiresAt: result.expiresAt,
      doctorId: req.params.id,
    });
    adminAction(
      delivery.emailed
        ? `Admin envió un enlace para restablecer la contraseña de ${doc?.name ?? req.params.id} a su correo`
        : `Admin generó un enlace para restablecer la contraseña de ${doc?.name ?? req.params.id}`,
      req.params.id,
      { action: "password_reset", emailed: delivery.emailed }
    );
    res.json({ ok: true, ...withoutLink(delivery) });
  })().catch(next);
});

/**
 * List verification requests, pending first.
 * ?status=queue (default): pending + doctors with no exequátur yet ("none",
 *   flagged missingExequatur) so the admin can approve them from the panel.
 * ?status=pending: only pending. ?status=all: every doctor.
 */
adminRouter.get("/verifications", (req, res) => {
  const statusFilter = String(req.query.status ?? "queue").toLowerCase();
  let list = doctors.map((d) => ({
    ...adminDoctorRow(d),
    missingExequatur: (d.verificationStatus ?? "none") === "none",
  }));
  if (statusFilter === "pending") {
    list = list.filter((d) => d.verificationStatus === "pending");
  } else if (statusFilter !== "all") {
    list = list.filter((d) => d.verificationStatus === "pending" || d.verificationStatus === "none");
  }
  res.json(sortDoctorsForAdmin(list));
});

/** Approves or rejects a doctor's verification (rejection emails the common reasons). */
adminRouter.patch("/verifications/:doctorId", (req, res, next) => {
  (async () => {
  const action = req.body?.action;
  if (action !== "approve" && action !== "reject") {
    res.status(400).json({
      error: 'action must be "approve" or "reject"',
      code: "INVALID_ACTION",
    });
    return;
  }
  const note = typeof req.body?.note === "string" ? req.body.note.trim().replace(/\s+/g, " ") : "";
  if (note.length > 500) {
    res.status(400).json({ error: "El motivo debe tener hasta 500 caracteres.", code: "INVALID_NOTE" });
    return;
  }
  if (action === "reject" && !note) {
    res.status(400).json({ error: "Escribe el motivo del rechazo (se le enviará al médico).", code: "NOTE_REQUIRED" });
    return;
  }
  if (!getDoctor(req.params.doctorId)) {
    res.status(404).json({ error: "Doctor not found", code: "DOCTOR_NOT_FOUND" });
    return;
  }
  if (!(await auditVerification(req, res, action === "approve" ? "doctor.verify" : "doctor.reject", `doctor:${req.params.doctorId}`))) {
    return;
  }
  try {
    const doc = adminResolveVerification(req.params.doctorId, action);
    adminAction(
      `Admin ${action === "approve" ? "aprobó" : "rechazó"} el exequátur de ${doc.name}`,
      doc.id,
      { action: `verification_${action}`, exequaturNumber: doc.exequaturNumber ?? null, ...(action === "reject" ? { note } : {}) }
    );
    // Email the decision (with the reason). Never blocks or fails the request.
    const to = doctorCredentials.find((c) => c.doctorId === doc.id)?.email ?? doc.email ?? null;
    if (to) {
      void sendFacilityEmail(() =>
        buildDoctorVerificationEmail({
          to,
          name: doc.name,
          action,
          exequaturNumber: doc.exequaturNumber ?? null,
          note: action === "reject" ? note : null,
          licenseVerifiedUntil: doc.licenseVerifiedUntil ?? null,
        })
      );
    }
    res.json(adminDoctorRow(doc));
  } catch (err) {
    const code = (err as { code?: string }).code;
    const message = err instanceof Error ? err.message : "Update failed";
    res
      .status(code === "DOCTOR_NOT_FOUND" ? 404 : code === "VERIFICATION_NOT_PENDING" ? 409 : 400)
      .json({ error: message, code: code ?? "VERIFICATION_ERROR" });
  }
  })().catch(next);
});

/* ------------------------------------------------------------------ */
/* Pharmacies / laboratories: RNC + habilitación review                */
/* ------------------------------------------------------------------ */

/** Longest habilitación verification an admin can grant at once. */
const FACILITY_LICENSE_MAX_MS = 5 * 366 * 24 * 60 * 60 * 1000;

const FACILITY_ORDER = { pending: 0, rejected: 1, verified: 2, none: 3 } as const;

/** ?status=pending (default) | verified | expired | rejected | all — pending first, then newest. */
adminRouter.get("/facilities", (req, res) => {
  const status = String(req.query.status ?? "pending").toLowerCase();
  const now = new Date();
  const rows = listFacilities()
    .filter((f) =>
      status === "all" ? true : status === "expired" ? isFacilityLicenseExpired(f, now) : f.verificationStatus === status
    )
    .map(toAdminFacilityRow)
    .sort((a, b) => {
      const oa = FACILITY_ORDER[a.verificationStatus as keyof typeof FACILITY_ORDER] ?? 9;
      const ob = FACILITY_ORDER[b.verificationStatus as keyof typeof FACILITY_ORDER] ?? 9;
      return oa !== ob ? oa - ob : b.createdAt.localeCompare(a.createdAt);
    });
  res.setHeader("Cache-Control", "no-store");
  res.json(rows);
});

/**
 * body { action: "approve" | "reject", note?, licenseVerifiedUntil? }
 *  - reject needs a reason (shown to the facility, also emailed) and also revokes.
 *  - approve (or renew an expired one) needs licenseVerifiedUntil = "YYYY-MM-DD"
 *    (valid through the end of that day, DR time): tomorrow … 5 years ahead.
 * The facility is emailed the decision when mail is configured.
 */
adminRouter.patch("/facilities/:id/verification", (req, res, next) => {
  (async () => {
    const action = req.body?.action;
    if (action !== "approve" && action !== "reject") {
      res.status(400).json({ error: 'action must be "approve" or "reject"', code: "INVALID_ACTION" });
      return;
    }
    const rawNote = typeof req.body?.note === "string" ? req.body.note.trim().replace(/\s+/g, " ") : "";
    if (rawNote.length > 500) {
      res.status(400).json({ error: "El motivo debe tener hasta 500 caracteres.", code: "INVALID_NOTE" });
      return;
    }
    if (action === "reject" && !rawNote) {
      res.status(400).json({ error: "Escribe el motivo del rechazo (lo verá el establecimiento).", code: "NOTE_REQUIRED" });
      return;
    }
    const f = getFacility(String(req.params.id).slice(0, 100));
    if (!f) {
      res.status(404).json({ error: "Establecimiento no encontrado.", code: "FACILITY_NOT_FOUND" });
      return;
    }
    if (action === "approve" && !canApproveFacility(f)) {
      res.status(400).json({
        error: "Falta el RNC o el número de habilitación de Salud Pública: no se puede aprobar.",
        code: "MISSING_DOCUMENTS",
      });
      return;
    }
    let until: string | null = null;
    if (action === "approve") {
      until = facilityLicenseUntilFromDay(req.body?.licenseVerifiedUntil);
      const now = Date.now();
      if (!until || Date.parse(until) <= now || Date.parse(until) > now + FACILITY_LICENSE_MAX_MS) {
        res.status(400).json({
          error: "Indica hasta qué fecha es válida la habilitación (una fecha futura, máximo 5 años).",
          code: "INVALID_LICENSE_EXPIRY",
        });
        return;
      }
    }
    if (!(await auditVerification(req, res, action === "approve" ? "facility.verify" : "facility.reject", `facility:${f.id}`))) {
      return;
    }
    setFacilityVerification(f, action, req.auth?.sub ?? "admin", action === "reject" ? rawNote : null, new Date(), until);
    adminAction(
      `Admin ${action === "approve" ? "verificó" : "rechazó"} ${f.kind === "pharmacy" ? "la farmacia" : "el laboratorio"} ${f.name}`,
      null,
      {
        action: `facility_${action}`,
        facilityId: f.id,
        rnc: f.rnc ?? null,
        licenseNumber: f.licenseNumber ?? null,
        licenseVerifiedUntil: f.licenseVerifiedUntil ?? null,
      }
    );
    // Email the decision (with the reason / expiry). Never blocks or fails the request.
    void sendFacilityEmail(() =>
      buildFacilityVerificationEmail({
        facility: { email: f.email, name: f.name, kind: f.kind },
        action,
        note: f.verificationNote,
        licenseVerifiedUntil: f.licenseVerifiedUntil,
      })
    );
    res.json(toAdminFacilityRow(f));
  })().catch(next);
});

/** "Reportar problema" submissions, newest first. */
adminRouter.get("/reports", (_req, res) => {
  res.json(listProblemReports().map(toAdminProblemReport));
});

/** Mark a report resolved / reopen it: body { resolved: boolean }. */
adminRouter.patch("/reports/:id", (req, res) => {
  if (typeof req.body?.resolved !== "boolean") {
    res.status(400).json({ error: "resolved must be a boolean", code: "INVALID_RESOLVED" });
    return;
  }
  const report = setProblemReportResolved(req.params.id, req.body.resolved);
  if (!report) {
    res.status(404).json({ error: "Report not found", code: "REPORT_NOT_FOUND" });
    return;
  }
  adminAction(
    req.body.resolved ? "Admin marcó un reporte como resuelto" : "Admin reabrió un reporte",
    null,
    { action: req.body.resolved ? "report_resolved" : "report_reopened", reportId: report.id }
  );
  res.json(toAdminProblemReport(report));
});

/** Parse a date filter: "YYYY-MM-DD" is a Dominican calendar day; else an ISO instant. */
function parseEventDate(raw: unknown, endOfDay: boolean): Date | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  const v = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const key = dateKeyFromInput(v);
    if (!key) return undefined;
    return drDayStart(endOfDay ? addDaysToDateKey(key, 1) : key);
  }
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t) : undefined;
}

/** Build an EventQuery from GET /admin/events query params. */
function eventQueryFromParams(q: Record<string, unknown>): EventQuery {
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  const levels = (str(q.level) ?? "")
    .split(",")
    .map((l) => l.trim())
    .filter(isEventLevel) as EventLevel[];
  return {
    levels: levels.length ? levels : undefined,
    type: str(q.type)?.slice(0, 60),
    doctorId: str(q.doctorId)?.slice(0, 80),
    requestId: str(q.requestId)?.slice(0, 100),
    q: str(q.q)?.slice(0, 200),
    from: parseEventDate(q.from, false),
    to: parseEventDate(q.to, true),
    page: Number(q.page) || 1,
    pageSize: Number(q.pageSize) || undefined,
  };
}

/** Registro read state is per admin (JWT sub). */
function viewerOf(req: { auth?: { sub?: string } }): string {
  return req.auth?.sub || "admin";
}

/**
 * Registro: mark events as read when the admin opens them.
 * POST /admin/events/read { ids: string[] } → the updated summary (badge count).
 */
adminRouter.post("/events/read", async (req, res, next) => {
  try {
    const raw: unknown = req.body?.ids;
    const ids = Array.isArray(raw)
      ? raw.filter((v): v is string => typeof v === "string" && v.length > 0 && v.length <= 100)
      : [];
    if (!ids.length || (Array.isArray(raw) && raw.length > MAX_READ_IDS)) {
      res.status(400).json({ error: "ids must be 1–200 event ids", code: "INVALID_IDS" });
      return;
    }
    const viewer = viewerOf(req);
    await markEventsRead(viewer, ids);
    res.json(await getEventsSummary(new Date(), viewer));
  } catch (err) {
    next(err);
  }
});

/**
 * Registro: GET /admin/events?level=error,warn&type=payment.&doctorId=&q=&from=YYYY-MM-DD&to=YYYY-MM-DD&page=1&pageSize=50
 * Newest first. `type` is exact or a prefix ending in ".".
 */
adminRouter.get("/events", async (req, res, next) => {
  try {
    res.json(await queryEvents(eventQueryFromParams(req.query as Record<string, unknown>), viewerOf(req)));
  } catch (err) {
    next(err);
  }
});

/** Counts for the tab badge and the "Salud del sistema" card. */
adminRouter.get("/events/summary", async (req, res, next) => {
  try {
    res.json(await getEventsSummary(new Date(), viewerOf(req)));
  } catch (err) {
    next(err);
  }
});

/**
 * Password-reset link for a patient / doctor / pharmacy / laboratory account,
 * found by email (same 1 h single-use link as "Olvidé mi contraseña"). The link
 * is emailed to the user and NEVER returned; every request is audit-logged.
 * POST /admin/accounts/password-reset { accountType, email }
 */
adminRouter.post("/accounts/password-reset", (req, res, next) => {
  (async () => {
    const accountType = String(req.body?.accountType ?? "");
    const email = typeof req.body?.email === "string" ? req.body.email : "";
    const wanted = email.trim().toLowerCase();
    let acct: { id: string; email?: string | null; name?: string | null } | undefined;
    if (accountType === "patient") acct = findPatientByEmail(email);
    else if (accountType === "pharmacy" || accountType === "laboratory") acct = findFacilityByEmail(accountType, email);
    else if (accountType === "doctor" && wanted) {
      const cred = doctorCredentials.find((c) => c.email.toLowerCase() === wanted);
      const doc = cred ? getDoctor(cred.doctorId) : doctors.find((d) => d.email?.toLowerCase() === wanted);
      if (doc) acct = { id: doc.id, email: cred?.email ?? doc.email ?? null, name: doc.name };
    }
    if (!acct) {
      res.status(404).json({ error: "Cuenta no encontrada", code: "ACCOUNT_NOT_FOUND" });
      return;
    }
    if (!(await auditReset(req, res, `user:${accountType}:${acct.id} password reset → ${maskEmail(acct.email ?? "")}`))) return;
    const result = accountType === "doctor" ? createPasswordReset(acct.id) : createAccountPasswordReset(accountType === "patient" ? "patient" : "facility", acct.id);
    const delivery = await deliverAdminPasswordReset({
      to: acct.email ?? null,
      name: acct.name ?? null,
      resetUrl: result.resetUrl,
      expiresAt: result.expiresAt,
      ...(accountType === "doctor" ? { doctorId: acct.id } : {}),
    });
    adminAction(
      `Admin ${delivery.emailed ? "envió" : "intentó enviar"} un enlace para restablecer la contraseña de una cuenta de ${accountType} (${maskEmail(acct.email ?? "")})`,
      accountType === "doctor" ? acct.id : null,
      { action: "account_password_reset", accountType, accountId: acct.id, emailed: delivery.emailed }
    );
    res.json({ ok: true, ...withoutLink(delivery) });
  })().catch(next);
});

