/**
 * Auxiliares B3 — central permission registry. Other modules call registerPermission()
 * from their own files; this code never needs to change for them.
 */
type RiskLevel = "normal" | "sensible" | "critico";
type PermissionDef = { key: string; name: string; description: string; category: string; risk: RiskLevel; ownerOnlyGrant?: boolean };

/**
 * NOT DELEGABLE (spec B3 §4): hard rules in code. No registered permission can enable
 * these, and registerPermission() refuses these keys. can() denies them to staff always.
 */
export const NON_DELEGABLE = new Set([
  "document.sign",
  "action.approve",
  "signature.void_other",
  "owner.modify",
  "owner.transfer",
  "signers.manage",
  "audit.modify",
  "legal.accept_for_other",
]);

const registry = new Map<string, PermissionDef>();
const KEY = /^[a-z][a-z0-9_.]{2,60}$/;

/** Adds a permission definition to the registry (keys must be unique). */
export function registerPermission(def: PermissionDef): void {
  if (!KEY.test(def.key) || NON_DELEGABLE.has(def.key)) throw new Error(`permiso no registrable: ${def.key}`);
  if (!["normal", "sensible", "critico"].includes(def.risk)) throw new Error("nivel de riesgo inválido");
  if (registry.has(def.key)) throw new Error(`permiso duplicado: ${def.key}`);
  registry.set(def.key, Object.freeze({ ...def }));
}
/** Looks up a permission definition by key. */
export const getPermission = (key: string): PermissionDef | undefined => registry.get(key);
/** All registered permissions (for the permissions matrix UI). */
export const listPermissions = (): PermissionDef[] => [...registry.values()];
/** Sensitive and critical permissions require a fresh password re-prompt to grant (unknown keys count as critical). */
export const needsReauth = (key: string): boolean => (registry.get(key)?.risk ?? "critico") !== "normal";

// ---- base permissions (spec B3 §1) ----
registerPermission({ key: "ver_datos_demograficos_paciente", name: "Ver datos demográficos del paciente", description: "Ver nombre, edad, contacto y datos de registro de los pacientes. No incluye notas clínicas.", category: "Pacientes", risk: "normal" });
registerPermission({ key: "preparar_documentos", name: "Preparar documentos", description: "Preparar borradores que un profesional revisa y firma. Nunca permite firmar.", category: "Documentos", risk: "normal" });
registerPermission({ key: "ver_reportes", name: "Ver reportes", description: "Ver los reportes y la bitácora de la entidad.", category: "Reportes", risk: "normal" });
registerPermission({ key: "descargar_reportes", name: "Descargar reportes", description: "Descargar reportes y la bitácora en CSV.", category: "Reportes", risk: "normal" });
registerPermission({ key: "ver_historial_clinico", name: "Ver historial clínico", description: "Ver notas clínicas, diagnósticos y resultados de los pacientes. Es información sensible.", category: "Pacientes", risk: "sensible" });
registerPermission({ key: "gestionar_auxiliares", name: "Gestionar auxiliares", description: "Administrar a otros auxiliares y sus permisos, solo dentro de los permisos propios. Solo lo otorga el propietario o un profesional firmante.", category: "Equipo", risk: "critico", ownerOnlyGrant: true });
registerPermission({ key: "anular_documentos_administrativos", name: "Anular documentos administrativos", description: "Anular documentos administrativos (nunca firmas ni documentos clínicos firmados).", category: "Documentos", risk: "critico" });

// ---- templates: only a starting point (spec B3 §1); only normal permissions ----
export const TEMPLATES: Record<string, { name: string; permissions: string[] }> = {
  sin_permisos: { name: "Sin permisos", permissions: [] },
  recepcion: { name: "Recepción", permissions: ["ver_datos_demograficos_paciente", "preparar_documentos"] },
  administrativo: { name: "Administrativo", permissions: ["ver_datos_demograficos_paciente", "preparar_documentos", "ver_reportes", "descargar_reportes"] },
  contable: { name: "Contable (solo lectura)", permissions: ["ver_reportes", "descargar_reportes"] },
  personalizado: { name: "Personalizado", permissions: [] },
};
