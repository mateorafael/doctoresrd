import { Router } from "express";
import { doctors, getDoctor, toSummary } from "../data/fake";
import { requireAdminAuth } from "../middleware/auth";
import { adminResolveVerification } from "../services/billing";

export const adminRouter = Router();

adminRouter.use(requireAdminAuth);

adminRouter.get("/doctors", (_req, res) => {
  res.json(doctors.map(toSummary));
});

adminRouter.patch("/doctors/:id", (req, res) => {
  const doc = getDoctor(req.params.id);
  if (!doc) {
    res.status(404).json({ error: "Doctor not found" });
    return;
  }

  if (typeof req.body?.active === "boolean") {
    doc.active = req.body.active;
  }

  res.json(toSummary(doc));
});

/** List verification requests (pending first; ?status=pending|all). */
adminRouter.get("/verifications", (req, res) => {
  const statusFilter = String(req.query.status ?? "pending").toLowerCase();
  let list = doctors.map(toSummary);
  if (statusFilter !== "all") {
    list = list.filter((d) => d.verificationStatus === "pending");
  } else {
    list = list.filter((d) => d.verificationStatus !== "none");
  }
  list.sort((a, b) => {
    const order = { pending: 0, verified: 1, rejected: 2, none: 3 } as const;
    return (order[a.verificationStatus] ?? 9) - (order[b.verificationStatus] ?? 9);
  });
  res.json(list);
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
    res.json(toSummary(doc));
  } catch (err) {
    const code = (err as { code?: string }).code;
    const message = err instanceof Error ? err.message : "Update failed";
    res
      .status(code === "DOCTOR_NOT_FOUND" ? 404 : 400)
      .json({ error: message, code: code ?? "VERIFICATION_ERROR" });
  }
});
