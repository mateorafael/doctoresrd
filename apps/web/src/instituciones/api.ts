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
  adminList: (token: string, status = "pendiente") => request<{ institutions: any[] }>(`/admin/instituciones?status=${status}`, {}, token),
  adminDecide: (token: string, id: string, approve: boolean, reason?: string) =>
    request(`/admin/instituciones/${encodeURIComponent(id)}/${approve ? "aprobar" : "rechazar"}`, { method: "POST", body: JSON.stringify({ reason }) }, token),
};
export const errMsg = (e: unknown) => (e as { message?: string })?.message || "Ocurrió un error. Intenta de nuevo.";
