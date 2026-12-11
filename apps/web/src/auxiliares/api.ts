/**
 * Auxiliares audit log and notification endpoints.
 */
import { request, requestBlob } from "../api/client";
import { getDoctorToken } from "../auth/doctorSession";
import { getAccountToken, getSessionRole } from "../auth/accountSession";

/** Audit log item. */
export type AuditItem = {
  id: string;
  seq: number;
  createdAt: string;
  actor: string;
  action: string;
  object: string | null;
  patientId: string | null;
};
/** Page of audit items. */
export type AuditPage = { items: AuditItem[]; total: number; page: number; pageSize: number };
/** Notification. */
export type NotificationItem = { id: string; type: string; title: string; readAt: string | null; createdAt: string };
/** Page of notifications. */
export type NotificationsPage = { items: NotificationItem[]; total: number; unread: number; page: number };
/** Audit filters. */
export type AuditFilters = { action?: string; patientId?: string; from?: string; to?: string; page?: number };

/** Owner token (doctor, pharmacy or laboratory); cookie sessions also work. */
export function ownerToken(): string | null {
  const role = getSessionRole();
  if (role === "doctor") return getDoctorToken();
  if (role === "pharmacy" || role === "laboratory") return getAccountToken([role]);
  return null;
}
/** Whether the owner (not an auxiliar) is logged in. */
export function isOwnerSession(): boolean {
  const r = getSessionRole();
  return r === "doctor" || r === "pharmacy" || r === "laboratory";
}

/** Query string from filters. */
function qs(f: AuditFilters): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v !== undefined && v !== "" && v !== null) p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** Audit page. */
export const fetchAudit = (f: AuditFilters) => request<AuditPage>(`/auxiliares/audit${qs(f)}`, {}, ownerToken());
/** Audit CSV download. */
export const downloadAuditCsv = (f: AuditFilters) => requestBlob(`/auxiliares/audit.csv${qs({ ...f, page: undefined })}`, ownerToken() ?? "");
/** Notifications. */
export const fetchNotifications = () => request<NotificationsPage>(`/auxiliares/notifications`, {}, ownerToken());
/** Marks notifications read. */
export const markNotificationsRead = (body: { ids?: string[]; all?: boolean }) =>
  request<{ updated: number }>(`/auxiliares/notifications/read`, { method: "POST", body: JSON.stringify(body) }, ownerToken());

/** Dates/times always shown in Dominican Republic time. */
export function formatDr(iso: string): string {
  return new Intl.DateTimeFormat("es-DO", { timeZone: "America/Santo_Domingo", dateStyle: "short", timeStyle: "short" }).format(new Date(iso));
}
