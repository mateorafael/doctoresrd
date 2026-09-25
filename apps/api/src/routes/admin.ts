import { Router } from "express";
import { doctors, getDoctor, toSummary } from "../data/fake";
import {
  createPasswordReset,
  deleteDoctorAccount,
  updateDoctorEmail,
} from "../data/authStore";
import {
  listProblemReports,
  setProblemReportResolved,
  toAdminProblemReport,
} from "../data/reportStore";
import { requireAdminAuth } from "../middleware/auth";
import { adminResolveVerification, getAdminPlanInfo } from "../services/billing";

export const adminRouter = Router();

adminRouter.use(requireAdminAuth);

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
  return { ...toSummary(d), ...getAdminPlanInfo(d.id) };
}

/** List ALL doctor users (pending verification first). */
adminRouter.get("/doctors", (_req, res) => {
  res.json(sortDoctorsForAdmin(doctors.map((d) => adminDoctorRow(d))));
});

adminRouter.get("/doctors/:id", (req, res) => {
  const doc = getDoctor(req.params.id);
  if (!doc) {
    res.status(404).json({ error: "Doctor not found", code: "DOCTOR_NOT_FOUND" });
    return;
  }
  res.json(adminDoctorRow(doc));
});

adminRouter.patch("/doctors/:id", (req, res) => {
  const doc = getDoctor(req.params.id);
  if (!doc) {
    res.status(404).json({ error: "Doctor not found", code: "DOCTOR_NOT_FOUND" });
    return;
  }

  try {
    if (typeof req.body?.active === "boolean") {
      doc.active = req.body.active;
    }
    if (typeof req.body?.email === "string") {
      updateDoctorEmail(req.params.id, req.body.email);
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
 * (SEED_DOCTOR) or doctors with bookings (HAS_BOOKINGS).
 */
adminRouter.delete("/doctors/:id", (req, res) => {
  try {
    deleteDoctorAccount(req.params.id);
    res.json({ ok: true, deleted: req.params.id });
  } catch (err) {
    const code = (err as { code?: string }).code;
    const message = err instanceof Error ? err.message : "Delete failed";
    res
      .status(code === "DOCTOR_NOT_FOUND" ? 404 : code ? 409 : 500)
      .json({ error: message, code: code ?? "DELETE_ERROR" });
  }
});

/** Fake mode: no email send — returns resetUrl for admin to share. */
adminRouter.post("/doctors/:id/password-reset", (req, res) => {
  try {
    const result = createPasswordReset(req.params.id);
    res.json({
      ok: true,
      mode: "fake",
      resetUrl: result.resetUrl,
      expiresAt: result.expiresAt,
      message:
        "Modo fake: no se envió correo. Usa resetUrl para compartir el enlace de restablecimiento.",
    });
  } catch (err) {
    const code = (err as { code?: string }).code;
    const message = err instanceof Error ? err.message : "Reset failed";
    res
      .status(code === "DOCTOR_NOT_FOUND" ? 404 : 400)
      .json({ error: message, code: code ?? "RESET_ERROR" });
  }
});

/** List verification requests (pending first; ?status=pending|all). */
adminRouter.get("/verifications", (req, res) => {
  const statusFilter = String(req.query.status ?? "pending").toLowerCase();
  let list = doctors.map((d) => adminDoctorRow(d));
  if (statusFilter !== "all") {
    list = list.filter((d) => d.verificationStatus === "pending");
  } else {
    list = list.filter((d) => d.verificationStatus !== "none");
  }
  res.json(sortDoctorsForAdmin(list));
});

adminRouter.patch("/verifications/:doctorId", (req, res) => {
  const action = req.body?.action;
  if (action !== "approve" && action !== "reject") {
    res.status(400).json({
      error: 'action must be "approve" or "reject"',
      code: "INVALID_ACTION",
    });
    return;
  }
  try {
    const doc = adminResolveVerification(req.params.doctorId, action);
    res.json(adminDoctorRow(doc));
  } catch (err) {
    const code = (err as { code?: string }).code;
    const message = err instanceof Error ? err.message : "Update failed";
    res
      .status(code === "DOCTOR_NOT_FOUND" ? 404 : 400)
      .json({ error: message, code: code ?? "VERIFICATION_ERROR" });
  }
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
  res.json(toAdminProblemReport(report));
});
