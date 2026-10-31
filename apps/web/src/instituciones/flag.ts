/** Instituciones feature flag (build time). Off unless VITE_INSTITUCIONES_ENABLED is 1/true. */
export function institucionesEnabled(): boolean {
  const v = String(import.meta.env?.VITE_INSTITUCIONES_ENABLED ?? "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "on" || v === "yes";
}
