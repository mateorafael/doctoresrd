/** Auxiliares feature flag (build time). Off unless VITE_AUXILIARES_ENABLED is 1/true. */
export function auxiliaresEnabled(): boolean {
  const v = String(import.meta.env?.VITE_AUXILIARES_ENABLED ?? "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "on" || v === "yes";
}
