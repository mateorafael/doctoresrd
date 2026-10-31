/**
 * Feature flags. AUXILIARES_ENABLED (default OFF): the Auxiliares module
 * (bitácora con cadena de hashes, notificaciones, staff…). With it off no new
 * route is mounted, no new job runs and existing flows are unchanged.
 * Read on every call so tests can toggle it.
 */
export function auxiliaresEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return ["1", "true", "on", "yes"].includes(String(env.AUXILIARES_ENABLED ?? "").trim().toLowerCase());
}
