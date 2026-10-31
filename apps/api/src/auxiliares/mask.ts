/** Masking helpers for the Auxiliares module (UI, logs, audit snapshots). */
export { maskEmail, maskPhone } from "../observability/redact";

/** Cédula → only the last 3 digits survive: "***-*****67-8". */
export function maskCedula3(value: string | null | undefined): string | null {
  if (!value) return null;
  const d = String(value).replace(/\D/g, "");
  if (d.length < 3) return "***";
  const last = d.slice(-3);
  return `***-*****${last.slice(0, 2)}-${last.slice(2)}`;
}
