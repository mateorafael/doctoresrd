/** Auxiliares B2 — staff portal client (drd_staff httpOnly cookie; no token kept in JS). */
import { api, request } from "../api/client";
import { ownerToken } from "./api";

/** Legal document an auxiliar accepts. */
export type LegalDoc = { document: "privacidad" | "terminos" | "confidencialidad"; title: string; version: string; text: string };
/** Practice an auxiliar works for. */
export type StaffContext = { membershipId: string; ownerType: "doctor" | "pharmacy" | "laboratory"; ownerName: string | null };
/** Logged-in auxiliar. */
export type StaffMe = {
  user: { id: string; title: string; firstNames: string; lastNames: string; profession: string | null; email: string; cedula: string; photoUrl: string | null; totpEnabled: boolean; recoveryCodesLeft: number };
  display: string;
  context: StaffContext | null;
  contexts: StaffContext[];
  needsContext: boolean;
  needsLegal: LegalDoc[];
  needsTotpSetup: boolean;
};
/** Invitation details. */
export type ActivationInfo = { needsPassword: boolean; profile: { title: string; firstNames: string; lastNames: string; profession: string | null; photoUrl: string | null }; context: StaffContext; legal: LegalDoc[]; titles: string[] };
/** Team member. */
export type TeamMember = { membershipId: string; status: "invitado" | "activo" | "revocado"; title: string; name: string; profession: string | null; email: string; cedula: string; photoUrl: string | null; totpEnabled: boolean; invitedAt: string; activatedAt: string | null; revokedAt: string | null; lastAccessAt: string | null };
/** Login session. */
export type SessionItem = { id: string; current?: boolean; createdAt: string; lastSeenAt: string; userAgent: string | null; revokedAt?: string | null };

const P = "/auxiliares/portal";
/** POST JSON helper. */
const post = <T,>(path: string, body: unknown, token?: string | null) => request<T>(path, { method: "POST", body: JSON.stringify(body) }, token);

/** Link tokens travel in the URL fragment (#t=…): never sent to servers, logs or referrers. */
export function tokenFromHash(hash: string): string | null {
  const m = /(?:^#|&)t=([A-Za-z0-9_-]{20,100})/.exec(hash);
  return m ? m[1] : null;
}
/** Absolute photo URL. */
export const photoSrc = (u: string | null) => (u ? `${api.baseUrl}${u}` : null);
/** Order legal documents are shown in. */
export const LEGAL_ORDER = ["privacidad", "terminos", "confidencialidad"] as const;

/** Auxiliar portal endpoints. */
export const staffApi = {
  activateCheck: (token: string, cedula: string) => post<ActivationInfo>(`${P}/activate/check`, { token, cedula }),
  activateComplete: (b: { token: string; cedula: string; password: string; accept: Record<string, boolean>; profileConfirmed: boolean; profile?: Record<string, string>; photo?: string | null }) => post<{ ok: true }>(`${P}/activate/complete`, b),
  login: (email: string, password: string, code?: string) => post<{ ok?: true; needsTotp?: boolean; needsContext?: boolean; contexts?: StaffContext[] }>(`${P}/login`, { email, password, code }),
  chooseContext: (membershipId: string) => post<{ ok: true }>(`${P}/context`, { membershipId }),
  logout: () => post<{ ok: true }>(`${P}/logout`, {}),
  me: () => request<StaffMe>(`${P}/me`),
  acceptLegal: (accept: Record<string, boolean>) => post<{ ok: true }>(`${P}/legal/accept`, { accept }),
  forgot: (email: string) => post<{ ok: true; message: string }>(`${P}/password/forgot`, { email }),
  reset: (token: string, password: string) => post<{ ok: true }>(`${P}/password/reset`, { token, password }),
  changePassword: (current: string, password: string) => post<{ ok: true; otherSessionsClosed: number }>(`${P}/password/change`, { current, password }),
  sessions: () => request<{ items: SessionItem[] }>(`${P}/sessions`),
  revokeSession: (id: string) => post<{ ok: true }>(`${P}/sessions/${encodeURIComponent(id)}/revoke`, {}),
  totpSetup: (password: string) => post<{ secret: string; otpauthUri: string }>(`${P}/totp/setup`, { password }),
  totpEnable: (code: string) => post<{ ok: true; recoveryCodes: string[] }>(`${P}/totp/enable`, { code }),
  totpDisable: (password: string, code: string) => post<{ ok: true }>(`${P}/totp/disable`, { password, code }),
  changeEmail: (password: string, newEmail: string) => post<{ ok: true; message: string }>(`${P}/email/change`, { password, newEmail }),
  confirmEmail: (token: string) => post<{ ok: true }>(`${P}/email/confirm`, { token }),
};

/** Pending item for the auxiliar. */
export type PendingItem = { id: string; docType: string; status: string; reason: "preparado" | "asignado" };

/** Owner (supervisor) side. */
export const teamApi = {
  options: () => request<{ titles: string[]; professions: string[] }>(`/auxiliares/staff/options`, {}, ownerToken()),
  list: () => request<{ items: TeamMember[] }>(`/auxiliares/staff`, {}, ownerToken()),
  invite: (b: { title: string; firstNames: string; lastNames: string; cedula: string; email: string; profession?: string; photo?: string | null }) => post<{ ok: true; message: string }>(`/auxiliares/staff`, b, ownerToken()),
  resend: (id: string) => post<{ ok: true }>(`/auxiliares/staff/${encodeURIComponent(id)}/resend`, {}, ownerToken()),
  pending: (id: string) => request<{ items: PendingItem[] }>(`/auxiliares/staff/${encodeURIComponent(id)}/pending`, {}, ownerToken()),
  /** B5: re-authentication + confirmation; pending documents go to `reassignTo` ("owner" or a membership id). */
  async revoke(id: string, b: { password: string; reassignTo?: string; notifyStaff: boolean }) {
    const { reauthToken } = await post<{ reauthToken: string }>(`/auxiliares/reauth`, { password: b.password }, ownerToken());
    return request<{ ok: true; sessionsClosed: number; reassigned: number; returned: number; deactivated: boolean }>(
      `/auxiliares/staff/${encodeURIComponent(id)}/revoke`,
      { method: "POST", headers: { "x-drd-reauth": reauthToken }, body: JSON.stringify({ confirm: true, reassignTo: b.reassignTo, notifyStaff: b.notifyStaff }) },
      ownerToken()
    );
  },
  sessions: (id: string) => request<{ items: SessionItem[] }>(`/auxiliares/staff/${encodeURIComponent(id)}/sessions`, {}, ownerToken()),
  settings: () => request<{ requireTotp: boolean; ownerIsProfessional: boolean | null }>(`/auxiliares/settings`, {}, ownerToken()),
  saveSettings: (b: { requireTotp: boolean; ownerIsProfessional?: boolean | null }) => request<{ requireTotp: boolean; ownerIsProfessional: boolean | null }>(`/auxiliares/settings`, { method: "PUT", body: JSON.stringify(b) }, ownerToken()),
};

/** User-facing message of an error. */
export function errorText(e: unknown): string {
  return e instanceof Error && e.message ? e.message : "Ocurrió un error. Intenta de nuevo.";
}
/** Client-side hint only; the server enforces the real policy (min 12 + local common list). */
export function passwordHint(pw: string): string | null {
  if (pw.length < 12) return "Mínimo 12 caracteres.";
  if (pw.length > 128) return "Máximo 128 caracteres.";
  return null;
}
/** Reads a file as a data URL. */
export function readFileAsDataUrl(f: File): Promise<string> {
  return new Promise((res, rej) => {
    if (f.size > 5 * 1024 * 1024) return rej(new Error("La foto no puede pasar de 5 MB."));
    if (!["image/jpeg", "image/png", "image/webp"].includes(f.type)) return rej(new Error("Usa una foto JPG, PNG o WebP."));
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(new Error("No se pudo leer la foto."));
    r.readAsDataURL(f);
  });
}
