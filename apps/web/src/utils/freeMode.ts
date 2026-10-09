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

export const FREE_MODE: boolean = readFreeMode(
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_FREE_MODE
);

/** Exact copy requested by Rafael (Spanish). */
export const FREE_PLAN_NOTICE_ES = "Gratis para Doctores, Laboratorios y Farmacias hasta previo aviso.";

/** Admin verification queue title: no paid-plan wording while the site is free (QA I-09). */
export function adminQueueTitleKey(freeMode: boolean): "adminPendingQueue" | "adminUrgentQueue" {
  return freeMode ? "adminPendingQueue" : "adminUrgentQueue";
}
