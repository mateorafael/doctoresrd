import { request, requestBlob } from "../api/client";
import { getDoctorToken } from "../auth/doctorSession";
import { getAccountToken, getSessionRole } from "../auth/accountSession";

export type AuditItem = {
  id: string;
  seq: number;
  createdAt: string;
  actor: string;
  action: string;
  object: string | null;
  patientId: string | null;
};
export type AuditPage = { items: AuditItem[]; total: number; page: number; pageSize: number };
export type NotificationItem = { id: string; type: string; title: string; readAt: string | null; createdAt: string };
export type NotificationsPage = { items: NotificationItem[]; total: number; unread: number; page: number };
export type AuditFilters = { action?: string; patientId?: string; from?: string; to?: string; page?: number };

/** Owner token (doctor, pharmacy or laboratory); cookie sessions also work. */
export function ownerToken(): string | null {
  const role = getSessionRole();
  if (role === "doctor") return getDoctorToken();
  if (role === "pharmacy" || role === "laboratory") return getAccountToken([role]);
  return null;
}
export function isOwnerSession(): boolean {
  const r = getSessionRole();
  return r === "doctor" || r === "pharmacy" || r === "laboratory";
}

function qs(f: AuditFilters): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v !== undefined && v !== "" && v !== null) p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
}

export const fetchAudit = (f: AuditFilters) => request<AuditPage>(`/auxiliares/audit${qs(f)}`, {}, ownerToken());
export const downloadAuditCsv = (f: AuditFilters) => requestBlob(`/auxiliares/audit.csv${qs({ ...f, page: undefined })}`, ownerToken() ?? "");
export const fetchNotifications = () => request<NotificationsPage>(`/auxiliares/notifications`, {}, ownerToken());
export const markNotificationsRead = (body: { ids?: string[]; all?: boolean }) =>
  request<{ updated: number }>(`/auxiliares/notifications/read`, { method: "POST", body: JSON.stringify(body) }, ownerToken());

/** Dates/times always shown in Dominican Republic time. */
export function formatDr(iso: string): string {
  return new Intl.DateTimeFormat("es-DO", { timeZone: "America/Santo_Domingo", dateStyle: "short", timeStyle: "short" }).format(new Date(iso));
}
