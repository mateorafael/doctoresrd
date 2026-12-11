/**
 * Institution endpoints, types and labels.
 */
import { request } from "../api/client";
const API_BASE = import.meta.env?.VITE_API_URL ?? "http://localhost:3001";
/** Logged-in institution user. */
export type InstMe = { user: { id: string; name: string; role: string; permissions: string[] }; institution: { id: string; kind: string; name: string; status: string; city: string } };
/** POST helper. */
const post = <T,>(p: string, body?: unknown) => request<T>(p, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });
/** Institution endpoints. */
export const instApi = {
  register: (b: Record<string, unknown>) => post<{ institution: { id: string; status: string } }>("/instituciones/registro", b),
  login: (email: string, password: string) => post<InstMe>("/instituciones/auth/login", { email, password }),
  logout: () => post<{ ok: true }>("/instituciones/auth/logout"),
  me: () => request<InstMe>("/instituciones/auth/me"),
  profile: () => request<{ institution: InstOwnProfile }>("/instituciones/perfil"),
  addSite: (b: Record<string, unknown>) => post("/instituciones/sedes", b),
  removeSite: (id: string) => request(`/instituciones/sedes/${encodeURIComponent(id)}`, { method: "DELETE" }),
  addDepartment: (b: Record<string, unknown>) => post("/instituciones/departamentos", b),
  removeDepartment: (id: string) => request(`/instituciones/departamentos/${encodeURIComponent(id)}`, { method: "DELETE" }),
  searchDoctors: (q: { nombre?: string; exequatur?: string }) => request<{ doctors: InstDoctorCard[] }>(`/instituciones/medicos/buscar?${new URLSearchParams(q as Record<string, string>)}`),
  affiliations: () => request<{ affiliations: (Affiliation & { doctor: InstDoctorCard | null })[] }>("/instituciones/afiliaciones"),
  invite: (b: Record<string, unknown>) => post<{ affiliation: Affiliation }>("/instituciones/afiliaciones", b),
  updateAffiliation: (id: string, b: Record<string, unknown>) => request<{ affiliation: Affiliation }>(`/instituciones/afiliaciones/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(b) }),
  instAct: (id: string, act: "aceptar" | "rechazar" | "terminar") => post<{ affiliation: Affiliation }>(`/instituciones/afiliaciones/${encodeURIComponent(id)}/${act}`),
  history: (id: string) => request<{ events: { action: string; actorType: string; at: string }[] }>(`/instituciones/afiliaciones/${encodeURIComponent(id)}/historial`),
  doctorSearch: (q: string) => request<{ institutions: { id: string; name: string; kind: string; city: string }[] }>(`/medico/instituciones/buscar?q=${encodeURIComponent(q)}`),
  doctorAffiliations: () => request<{ affiliations: (Affiliation & { institution: { id: string; name: string; kind: string; city: string } })[] }>("/medico/instituciones/afiliaciones"),
  doctorRequest: (institutionId: string) => post<{ affiliation: Affiliation }>("/medico/instituciones/afiliaciones", { institutionId }),
  doctorAct: (id: string, act: "aceptar" | "rechazar" | "terminar") => post<{ affiliation: Affiliation }>(`/medico/instituciones/afiliaciones/${encodeURIComponent(id)}/${act}`),
  atiendeEn: (doctorId: string) => request<{ atiendeEn: AtiendeEn[] }>(`/instituciones/publico/medico/${encodeURIComponent(doctorId)}`),
  publicInstitution: (id: string) => request<{ institution: PublicInstitution }>(`/instituciones/publico/institucion/${encodeURIComponent(id)}`),
  search: (q: { q?: string; ciudad?: string; ars?: string; servicio?: string; tipo?: string }) => {
    const p = new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][]);
    return request<{ institutions: InstHit[] }>(`/instituciones/publico/buscar?${p}`);
  },
  savePublicProfile: (b: Record<string, unknown>) => request<{ ok: true }>("/instituciones/perfil-publico", { method: "PATCH", body: JSON.stringify(b) }),
  setSiteLocation: (id: string, lat: number | null, lng: number | null) => request(`/instituciones/sedes/${encodeURIComponent(id)}/ubicacion`, { method: "PATCH", body: JSON.stringify({ lat, lng }) }),
  users: () => request<{ users: InstUserRow[]; templates: Record<string, string[]> }>("/instituciones/usuarios"),
  inviteUser: (b: Record<string, unknown>) => post<{ user: InstUserRow }>("/instituciones/usuarios", b),
  setUserPerms: (id: string, permissions: string[]) => request(`/instituciones/usuarios/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ permissions }) }),
  revokeUser: (id: string) => post(`/instituciones/usuarios/${encodeURIComponent(id)}/revocar`),
  reauth: (password: string) => post("/instituciones/auth/reauth", { password }),
  activate: (token: string, password: string) => post<{ ok: true }>("/instituciones/activar", { token, password }),
  legal: () => request<{ pending: InstLegalDoc[] }>("/instituciones/legal"),
  acceptLegal: (d: InstLegalDoc) => post<{ ok: true; pending: number }>("/instituciones/legal/aceptar", { document: d.document, version: d.version, textHash: d.textHash }),
  agenda: (desde?: string, hasta?: string) => request<{ bookings: InstBooking[]; doctors: { id: string; name: string; access: string }[] }>(`/instituciones/agenda?${new URLSearchParams(Object.entries({ desde, hasta }).filter(([, v]) => v) as [string, string][])}`),
  cancelBooking: (id: string, reason?: string) => post<{ ok: true }>(`/instituciones/agenda/${encodeURIComponent(id)}/cancelar`, { reason }),
  panel: () => request<InstPanel>("/instituciones/panel"),
  billingActivate: () => post("/instituciones/facturacion/activar"),
  billingEncounters: () => request<{ encounters: InstBillingRow[] }>("/instituciones/facturacion/encuentros"),
  claim: (encId: string) => request<{ claim: Record<string, unknown>; claims: { id: string; encf: string | null; cubreArsCents: number; createdAt: string }[] }>(`/instituciones/facturacion/encuentros/${encodeURIComponent(encId)}/reclamacion`),
  createClaim: (encId: string) => post<{ claim: { id: string } }>(`/instituciones/facturacion/encuentros/${encodeURIComponent(encId)}/reclamacion`),
  claimPdfUrl: (id: string) => `${API_BASE}/instituciones/facturacion/reclamaciones/${encodeURIComponent(id)}/pdf`,
  doctorAgendaAccess: (affId: string, access: string) => request(`/medico/instituciones/afiliaciones/${encodeURIComponent(affId)}/agenda`, { method: "PATCH", body: JSON.stringify({ access }) }),
  doctorClaimAuth: (instId: string) => request<DoctorClaimAuth>(`/medico/instituciones/${encodeURIComponent(instId)}/reclamaciones`),
  doctorGrant: (instId: string, instUserId: string, a: DoctorClaimAuth["authorization"]) => post(`/medico/instituciones/${encodeURIComponent(instId)}/reclamaciones/autorizaciones`, { instUserId, accept: true, version: a.version, textHash: a.textHash }),
  doctorRevoke: (instId: string, grantId: string | "todas") => post(`/medico/instituciones/${encodeURIComponent(instId)}/reclamaciones/autorizaciones/${encodeURIComponent(grantId)}/revocar`),
  announcements: () => request<{ announcements: InstAnnouncement[] }>("/instituciones/anuncios"),
  addAnnouncement: (b: { title: string; body: string; expiresAt?: string }) => post<{ announcement: InstAnnouncement }>("/instituciones/anuncios", b),
  removeAnnouncement: (id: string) => request(`/instituciones/anuncios/${encodeURIComponent(id)}`, { method: "DELETE" }),
  publicAnnouncements: (id: string) => request<{ announcements: InstAnnouncement[] }>(`/instituciones/publico/institucion/${encodeURIComponent(id)}/anuncios`),
  publicReviews: (id: string) => request<InstReviews>(`/instituciones/publico/institucion/${encodeURIComponent(id)}/resenas`),
  canReview: (id: string, token: string) => request<{ eligible: boolean; mine: { rating: number; comment: string | null } | null }>(`/instituciones/publico/institucion/${encodeURIComponent(id)}/resenas/puedo`, {}, token),
  saveReview: (id: string, token: string, rating: number, comment: string) => request(`/instituciones/publico/institucion/${encodeURIComponent(id)}/resenas`, { method: "PUT", body: JSON.stringify({ rating, comment }) }, token),
  adminReviews: (token: string, status = "publicada") => request<{ reviews: { id: string; institutionId: string; rating: number; comment: string | null; status: string; createdAt: string }[] }>(`/admin/instituciones/resenas?status=${status}`, {}, token),
  adminModerate: (token: string, id: string, act: "ocultar" | "publicar") => request(`/admin/instituciones/resenas/${encodeURIComponent(id)}/${act}`, { method: "POST" }, token),
  adminList: (token: string, status = "pendiente") => request<{ institutions: AdminInstitutionRow[] }>(`/admin/instituciones?status=${status}`, {}, token),
  adminDecide: (token: string, id: string, approve: boolean, reason?: string) =>
    request(`/admin/instituciones/${encodeURIComponent(id)}/${approve ? "aprobar" : "rechazar"}`, { method: "POST", body: JSON.stringify({ reason }) }, token),
};
/** User-facing message of an error. */
export const errMsg = (e: unknown) => (e as { message?: string })?.message || "Ocurrió un error. Intenta de nuevo.";
/** Doctor card in searches. */
export type InstDoctorCard = { id: string; name: string; specialtyId: string; specialtyName: string; photoUrl: string | null; locationLabel: string | null };
/** Affiliation. */
export type Affiliation = { id: string; institutionId: string; doctorId: string; status: string; initiatedBy: string; siteId: string | null; departmentId: string | null; days: number[]; startTime: string | null; endTime: string | null; office: string | null };
/** "Atiende en" item. */
export type AtiendeEn = { institutionId: string; name: string; kind: string; city: string; site: { name: string; address: string; city: string } | null; department: string | null; days: number[]; startTime: string | null; endTime: string | null; office: string | null };
/** Opening hours per weekday (or 24 h). */
export type InstHours = { "24h"?: true } & Record<string, { open: string; close: string } | true | undefined>;
/** Public institution. */
export type PublicInstitution = { id: string; name: string; kind: string; city: string; address: string; phone: string; description: string | null; hours: InstHours | null; photos: string[]; services: string[]; insurers: string[]; sites: { id: string; name: string; address: string; city: string; phone: string | null; lat: number | null; lng: number | null }[]; departments: { id: string; name: string }[]; doctors: (InstDoctorCard & { departmentId: string | null; departmentName: string | null })[] };
/** The institution's own profile, as its administrators edit it (sites include inactive ones). */
export type InstOwnProfile = Pick<PublicInstitution, "description" | "hours" | "photos" | "services" | "insurers" | "departments"> & {
  sites: (PublicInstitution["sites"][number] & { active?: boolean })[];
};
/** A row of the admin verification queue (RNC, health permit, responsible person). */
export type AdminInstitutionRow = { id: string; kind: string; name: string; rnc: string; healthPermit: string; city: string; responsibleName: string; email: string };
/** Search result. */
export type InstHit = { id: string; name: string; kind: string; city: string; services: string[]; insurers: string[]; photo: string | null };
/** Service labels. */
export const SERVICE_LABEL: Record<string, string> = { emergencia: "Emergencia", laboratorio: "Laboratorio", imagenes: "Imágenes", farmacia: "Farmacia" };
/** Institution kind labels. */
export const KIND_LABEL: Record<string, string> = { hospital: "Hospital", clinica: "Clínica" };
/** Affiliation status labels. */
export const AFF_STATUS: Record<string, string> = { pendiente_medico: "Pendiente del médico", pendiente_institucion: "Pendiente de la institución", activa: "Activa", rechazada: "Rechazada", terminada: "Terminada" };
/** Short weekday names (Sunday first). */
export const DAY_NAMES = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
/** Schedule text of an affiliation. */
export const scheduleText = (a: { days: number[]; startTime: string | null; endTime: string | null }) =>
  [a.days.map((d) => DAY_NAMES[d]).join(", "), a.startTime && a.endTime ? `${a.startTime}–${a.endTime}` : ""].filter(Boolean).join(" · ");
/** Public page path. */
export const instPath = (id: string) => `/instituciones/${encodeURIComponent(id)}`;
/** OpenStreetMap link. */
export const mapUrl = (lat: number, lng: number) => `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`;
/** Opening hours as lines of text. */
export const hoursLines = (h: InstHours | null): string[] => {
  if (!h) return [];
  if (h["24h"]) return ["Abierto 24 horas"];
  return ["1", "2", "3", "4", "5", "6", "0"].filter((d) => h[d] && h[d] !== true).map((d) => { const x = h[d] as { open: string; close: string }; return `${DAY_NAMES[Number(d)]}: ${x.open}–${x.close}`; });
};
/** Médicos agrupados: hospital → departamento › especialidad; clínica → especialidad. */
export function groupDoctors(kind: string, docs: PublicInstitution["doctors"]): { title: string; groups: { title: string; doctors: PublicInstitution["doctors"] }[] }[] {
  const bySpec = (list: PublicInstitution["doctors"]) => {
    const m = new Map<string, PublicInstitution["doctors"]>();
    for (const d of list) m.set(d.specialtyName, [...(m.get(d.specialtyName) ?? []), d]);
    return [...m].sort(([a], [b]) => a.localeCompare(b, "es")).map(([title, doctors]) => ({ title, doctors }));
  };
  if (kind !== "hospital") return [{ title: "", groups: bySpec(docs) }];
  const m = new Map<string, PublicInstitution["doctors"]>();
  for (const d of docs) { const k = d.departmentName ?? "Otros médicos"; m.set(k, [...(m.get(k) ?? []), d]); }
  return [...m].sort(([a], [b]) => (a === "Otros médicos" ? 1 : b === "Otros médicos" ? -1 : a.localeCompare(b, "es"))).map(([title, list]) => ({ title, groups: bySpec(list) }));
}
/** Institution user. */
export type InstUserRow = { id: string; name: string; email: string; role: string; permissions: string[]; status: string; lastLoginAt: string | null; confidentialityAccepted: boolean };
/** Legal document. */
export type InstLegalDoc = { document: string; title: string; version: string; text: string; textHash: string };
/** Permission labels. */
export const PERM_LABEL: Record<string, string> = {
  "inst.profile.edit": "Editar perfil público, sedes y departamentos",
  "inst.affiliations.manage": "Invitar y terminar afiliaciones de médicos",
  "inst.agenda.view": "Ver la agenda de médicos que lo permitan",
  "inst.agenda.manage": "Gestionar citas de médicos que lo permitan",
  "inst.billing.view": "Ver la facturación de la institución (sin datos clínicos)",
  "inst.announcements.manage": "Publicar anuncios",
  "inst.reviews.moderate": "Responder reseñas de la institución",
};
/** Role labels. */
export const ROLE_LABEL: Record<string, string> = { owner: "Dueño", admin: "Administrador", staff: "Profesional Auxiliar" };
/** User status labels. */
export const USER_STATUS: Record<string, string> = { invitado: "Invitado", activo: "Activo", revocado: "Revocado" };
/** Permission template labels. */
export const TEMPLATE_LABEL: Record<string, string> = { recepcion: "Recepción", "recepcion-cobros": "Recepción y cobros", cobros: "Facturación" };
/** Owners have every permission. */
export const hasPerm = (me: InstMe, p: string) => me.user.role === "owner" || me.user.permissions.includes(p);
/** Appointment in the shared agenda. */
export type InstBooking = { id: string; doctorId: string; doctorName: string; start: string; end: string; status: string; patientName: string; phone: string; canManage: boolean };
/** Panel counters. */
export type InstPanel = { medicosActivos: number; afiliacionesPendientes: number; usuariosActivos: number; medicosConAgendaCompartida: number; citasProximos7Dias: number };
/** Institution billing row. */
export type InstBillingRow = { id: string; number: number; doctorId: string; serviceDate: string; status: string; arsId: string | null; type: string; totals: { tarifaCents: number; cubreArsCents: number; pacientePagaCents: number }; glosas: { amountCents: number; status: string }[]; canClaim: boolean };
/** Doctor's claim authorization. */
export type DoctorClaimAuth = { authorization: { version: string; text: string; textHash: string }; staff: { id: string; name: string; role: string; billing: boolean; confidentialityAccepted: boolean; selectable: boolean }[]; grants: { id: string; instUserId: string; grantedAt: string }[] };
/** Agenda sharing labels. */
export const AGENDA_ACCESS_LABEL: Record<string, string> = { none: "No compartir", view: "Recepción puede ver", manage: "Recepción puede ver y cancelar" };
/** Booking status labels. */
export const BOOKING_STATUS: Record<string, string> = { pending: "Pendiente", confirmed: "Confirmada", cancelled: "Cancelada", completed: "Completada", no_show: "No asistió" };
/** Cents to RD$. */
export const money = (c: number) => `RD$ ${(c / 100).toLocaleString("es-DO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** Announcement. */
export type InstAnnouncement = { id: string; title: string; body: string; createdAt: string; expiresAt: string | null };
/** Reviews summary. */
export type InstReviews = { count: number; average: number | null; reviews: { id: string; rating: number; comment: string | null; createdAt: string }[] };
/** Star rating text. */
export const stars = (n: number) => "★".repeat(n) + "☆".repeat(5 - n);
