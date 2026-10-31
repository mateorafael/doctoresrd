/**
 * Adenda v1.2 de Compliance (adenda-politica-privacidad-v1.2.md), texto exacto.
 * Se muestra SOLO si está activo Instituciones o Facturación. Con la adenda activa,
 * privacidad y consentimiento se muestran como versión 1.2 (LEGAL_VERSION 1.2).
 */
import { billingEnabled } from "../facturacion/flag";
import { institucionesEnabled } from "../instituciones/flag";

export const ADENDA_V12_BULLETS = [
  "- **Clínicas y hospitales.** Si usted reserva una cita con un médico afiliado a una clínica u hospital, esa institución verá los datos de la cita y de la facturación (su nombre, contacto, fecha, médico y montos). Nunca verá su historial clínico.",
  "- **Su ARS.** Para cobrar a su seguro de salud (ARS), su médico o la institución le enviarán una reclamación con los datos que la ARS exige, que pueden incluir el diagnóstico codificado (CIE-10) y los servicios prestados. Si usted prefiere pagar sin usar su seguro, no se envía ninguna reclamación.",
];
export const adendaActive = (): boolean => institucionesEnabled() || billingEnabled();
const block = "\n" + ADENDA_V12_BULLETS.join("\n") + "\n";

/** Destinatarios: al final de la sección 4 (acceso a sus datos por terceros). */
export function privacyWithAdenda(md: string, on = adendaActive()): string {
  return on ? md.replace("Versión 1.1 — Vigente desde 30 de octubre de 2026", "Versión 1.2 — Vigente desde 31 de octubre de 2026").replace("\n\n## 5. ", `\n${block}\n## 5. `) : md;
}
/** Autorizaciones: tras la última autorización numerada. */
export function consentWithAdenda(md: string, on = adendaActive()): string {
  return on ? md.replace("Versión 1.1 — 30 de octubre de 2026", "Versión 1.2 — 31 de octubre de 2026").replace("\n\nHe leído la", `\n${block}\nHe leído la`) : md;
}
