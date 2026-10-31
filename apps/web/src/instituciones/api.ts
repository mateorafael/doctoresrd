import { request } from "../api/client";
export type InstMe = { user: { id: string; name: string; role: string; permissions: string[] }; institution: { id: string; kind: string; name: string; status: string; city: string } };
const post = <T,>(p: string, body?: unknown) => request<T>(p, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });
export const instApi = {
  register: (b: Record<string, unknown>) => post<{ institution: { id: string; status: string } }>("/instituciones/registro", b),
  login: (email: string, password: string) => post<InstMe>("/instituciones/auth/login", { email, password }),
  logout: () => post<{ ok: true }>("/instituciones/auth/logout"),
  me: () => request<InstMe>("/instituciones/auth/me"),
  profile: () => request<{ institution: any }>("/instituciones/perfil"),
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
  adminList: (token: string, status = "pendiente") => request<{ institutions: any[] }>(`/admin/instituciones?status=${status}`, {}, token),
  adminDecide: (token: string, id: string, approve: boolean, reason?: string) =>
    request(`/admin/instituciones/${encodeURIComponent(id)}/${approve ? "aprobar" : "rechazar"}`, { method: "POST", body: JSON.stringify({ reason }) }, token),
};
export const errMsg = (e: unknown) => (e as { message?: string })?.message || "Ocurrió un error. Intenta de nuevo.";
export type InstDoctorCard = { id: string; name: string; specialtyId: string; specialtyName: string; photoUrl: string | null; locationLabel: string | null };
export type Affiliation = { id: string; institutionId: string; doctorId: string; status: string; initiatedBy: string; siteId: string | null; departmentId: string | null; days: number[]; startTime: string | null; endTime: string | null; office: string | null };
export type AtiendeEn = { institutionId: string; name: string; kind: string; city: string; site: { name: string; address: string; city: string } | null; department: string | null; days: number[]; startTime: string | null; endTime: string | null; office: string | null };
export type PublicInstitution = { id: string; name: string; kind: string; city: string; sites: { id: string; name: string; address: string; city: string }[]; departments: { id: string; name: string }[]; doctors: InstDoctorCard[] };
export const AFF_STATUS: Record<string, string> = { pendiente_medico: "Pendiente del médico", pendiente_institucion: "Pendiente de la institución", activa: "Activa", rechazada: "Rechazada", terminada: "Terminada" };
export const DAY_NAMES = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
export const scheduleText = (a: { days: number[]; startTime: string | null; endTime: string | null }) =>
  [a.days.map((d) => DAY_NAMES[d]).join(", "), a.startTime && a.endTime ? `${a.startTime}–${a.endTime}` : ""].filter(Boolean).join(" · ");
export const instPath = (id: string) => `/instituciones/${encodeURIComponent(id)}`;
