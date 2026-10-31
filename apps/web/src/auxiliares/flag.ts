/** Auxiliares feature flag (build time). Off unless VITE_AUXILIARES_ENABLED is 1/true. */
export function auxiliaresEnabled(): boolean {
  const nodeEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  const v = String(import.meta.env?.VITE_AUXILIARES_ENABLED ?? nodeEnv?.VITE_AUXILIARES_ENABLED ?? "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "on" || v === "yes";
}
