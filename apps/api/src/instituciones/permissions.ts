/**
 * Permisos de institución (F4). Evaluados SOLO por el can() central (auxiliares/can.ts).
 * Ninguno da acceso clínico: la institución nunca ve historiales (Ley 172-13; Compliance).
 */
const INST_PERMISSIONS = {
  "inst.profile.edit": "Editar perfil público, sedes y departamentos",
  "inst.affiliations.manage": "Invitar y terminar afiliaciones de médicos",
  "inst.agenda.view": "Ver la agenda de médicos que lo permitan",
  "inst.agenda.manage": "Gestionar citas de médicos que lo permitan",
  "inst.billing.view": "Ver la facturación de la institución (sin datos clínicos)",
  "inst.announcements.manage": "Publicar anuncios",
  "inst.reviews.moderate": "Responder reseñas de la institución",
} as const;
/** Solo el dueño: gestionar administradores (anti-escalada). */
const INST_OWNER_ONLY = new Set<string>(["inst.users.manage"]);
/** Administradores: gestionan auxiliares, dentro de los permisos que ellos mismos tienen. */
const INST_ADMIN_EXTRA = new Set<string>(["inst.staff.manage"]);
/** Permission templates per institution role. */
export const INST_TEMPLATES: Record<string, string[]> = {
  recepcion: ["inst.agenda.view", "inst.agenda.manage"],
  "recepcion-cobros": ["inst.agenda.view", "inst.billing.view"],
  cobros: ["inst.billing.view"],
};
/** True for a known institution permission. */
export const isInstPermission = (p: string): p is keyof typeof INST_PERMISSIONS => Object.prototype.hasOwnProperty.call(INST_PERMISSIONS, p);
/** Audit chain key of an institution. */
export const instChainKey = (institutionId: string) => `institution:${institutionId}`;

/** An institution user acting. */
export type InstActor = { kind: "institution"; id: string; institutionId: string; role: "owner" | "admin" | "staff"; permissions: string[]; approved: boolean };

/** Pure decision used by can(). Deny by default. */
export function instHolds(a: InstActor, permission: string, chainKey: string | undefined): boolean {
  if (!a.approved || !chainKey || chainKey !== instChainKey(a.institutionId)) return false;
  if (a.role === "owner") return isInstPermission(permission) || INST_OWNER_ONLY.has(permission) || INST_ADMIN_EXTRA.has(permission);
  if (INST_OWNER_ONLY.has(permission)) return false;
  if (INST_ADMIN_EXTRA.has(permission)) return a.role === "admin";
  return isInstPermission(permission) && a.permissions.includes(permission);
}
