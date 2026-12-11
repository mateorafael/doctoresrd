/**
 * Facturación permissions registered in the Auxiliares permission registry.
 */
import { registerPermission, getPermission, TEMPLATES } from "../auxiliares/permissions/registry";

/**
 * Facturación permissions in the central registry (B3). Staff get them by grant; the
 * owner holds all of them over their own entity (can()). Anular comprobantes, notas de
 * crédito, tarifarios y configuración: SOLO propietario/administrador (checked in code,
 * never registered = never delegable).
 */
export const FACT_PERMS = {
  ver: "fact_ver_encuentros",
  confirmar: "fact_confirmar_cargos",
  pagos: "fact_registrar_pagos",
  reclamos: "fact_enviar_reclamos",
  dashboards: "fact_ver_dashboards",
  descargar: "fact_descargar",
} as const;

let done = false;
/** Registers the billing permissions (run once at boot). */
export function registerFactPermissions(): void {
  if (done || getPermission(FACT_PERMS.ver)) return void (done = true);
  done = true;
  const c = "Facturación";
  registerPermission({ key: FACT_PERMS.ver, name: "Ver encuentros de facturación", description: "Ver los encuentros, cargos y pacientes a facturar de la entidad. Incluye ARS, plan y diagnósticos codificados.", category: c, risk: "sensible" });
  registerPermission({ key: FACT_PERMS.confirmar, name: "Confirmar cargos", description: "Confirmar cargos (uno o en lote), editar autorización y diagnósticos antes de confirmar.", category: c, risk: "normal" });
  registerPermission({ key: FACT_PERMS.pagos, name: "Registrar pagos", description: "Registrar pagos del paciente y de la ARS, y glosas.", category: c, risk: "normal" });
  registerPermission({ key: FACT_PERMS.reclamos, name: "Enviar reclamos a ARS", description: "Generar documentos de reclamación y marcarlos como enviados.", category: c, risk: "normal" });
  registerPermission({ key: FACT_PERMS.dashboards, name: "Ver dashboards de facturación", description: "Ver los tableros de ingresos, cuentas por cobrar y glosas.", category: c, risk: "normal" });
  registerPermission({ key: FACT_PERMS.descargar, name: "Descargar Excel y comprobantes", description: "Descargar el Excel mensual y los comprobantes fiscales.", category: c, risk: "normal" });
  TEMPLATES.facturacion = { name: "Facturación / secretaria", permissions: [FACT_PERMS.confirmar, FACT_PERMS.pagos, FACT_PERMS.reclamos, FACT_PERMS.dashboards, FACT_PERMS.descargar] };
  TEMPLATES.contable_facturacion = { name: "Contable (facturación, solo lectura)", permissions: [FACT_PERMS.dashboards, FACT_PERMS.descargar] };
}
