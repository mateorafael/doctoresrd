/**
 * FREE plan for now ("hasta previo aviso"): no prices, no payment step. Doctors send
 * their exequátur for admin review and become public once approved; pharmacies and
 * labs need the admin's approval. Billing UI stays in the code behind this flag.
 *
 * Build-time: VITE_FREE_MODE=false (or 0/off/no) turns the paid UI back on. Default ON.
 * The API has its own FREE_MODE flag; billing status carries `freeMode` once deployed.
 */
export function readFreeMode(raw: unknown): boolean {
  const v = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return !["0", "false", "off", "no"].includes(v);
}

/** Whether the platform is free right now. */
export const FREE_MODE: boolean = readFreeMode(
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_FREE_MODE
);

/** Exact copy requested by Rafael (Spanish). */
export const FREE_PLAN_NOTICE_ES = "Gratis para Doctores, Laboratorios y Farmacias hasta previo aviso.";

/** Admin verification queue title: no paid-plan wording while the site is free (QA I-09). */
export function adminQueueTitleKey(freeMode: boolean): "adminPendingQueue" | "adminUrgentQueue" {
  return freeMode ? "adminPendingQueue" : "adminUrgentQueue";
}

type VerificationStatus = "none" | "pending" | "verified" | "rejected" | string | undefined;

/**
 * Admin can approve a doctor that is pending, rejected, or has not sent an exequátur yet
 * ("none" — Rafael approves those directly from the panel, zero friction).
 */
export function canAdminApprove(status: VerificationStatus): boolean {
  return status === "pending" || status === "rejected" || status === "none" || !status;
}

/** True when the doctor never sent an exequátur ("sin exequátur" in the admin queue). */
export function isMissingExequatur(d: { verificationStatus?: VerificationStatus }): boolean {
  return d.verificationStatus === "none" || !d.verificationStatus;
}

/** Admin verification queue: pending requests first, then doctors without an exequátur. */
export function adminVerificationQueue<T extends { verificationStatus?: VerificationStatus }>(rows: T[]): T[] {
  return [
    ...rows.filter((d) => d.verificationStatus === "pending"),
    ...rows.filter((d) => isMissingExequatur(d)),
  ];
}
