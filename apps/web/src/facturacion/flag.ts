/** Facturación feature flag (build time). Off unless VITE_BILLING_ENABLED is 1/true. */
export function billingEnabled(): boolean {
  const v = String(import.meta.env?.VITE_BILLING_ENABLED ?? "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "on" || v === "yes";
}
