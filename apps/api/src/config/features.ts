/**
 * Feature flags. AUXILIARES_ENABLED (default OFF): the Auxiliares module
 * (bitácora con cadena de hashes, notificaciones, staff…). With it off no new
 * route is mounted, no new job runs and existing flows are unchanged.
 * Read on every call so tests can toggle it.
 */
export function auxiliaresEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return ["1", "true", "on", "yes"].includes(String(env.AUXILIARES_ENABLED ?? "").trim().toLowerCase());
}

/**
 * BILLING_ENABLED (default OFF): the Facturación module (apps/api/src/facturacion).
 * Off → no /facturacion route, no job, no permission registered; existing flows unchanged.
 */
export function billingEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return ["1", "true", "on", "yes"].includes(String(env.BILLING_ENABLED ?? "").trim().toLowerCase());
}

/** Retroactive encounter migration starts here (FACT_BACKFILL_FROM, YYYY-MM-DD; default 2026-01-01). */
export function billingBackfillFrom(env: NodeJS.ProcessEnv = process.env): Date {
  const v = String(env.FACT_BACKFILL_FROM ?? "").trim();
  const d = /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T04:00:00.000Z`) : null; // 00:00 en RD (UTC-4)
  return d && !Number.isNaN(d.getTime()) ? d : new Date("2026-01-01T04:00:00.000Z");
}

/**
 * INSTITUCIONES_ENABLED (default OFF): clínicas y hospitales (apps/api/src/instituciones).
 * Off → no /instituciones or /admin/instituciones route; existing flows unchanged.
 */
export function institucionesEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return ["1", "true", "on", "yes"].includes(String(env.INSTITUCIONES_ENABLED ?? "").trim().toLowerCase());
}
