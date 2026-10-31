/** Auxiliares B3 — permissions API (owner at /auxiliares, staff supervisor at /auxiliares/portal/team). */
import { api, request } from "../api/client";
import { ownerToken } from "./api";

export type PermDef = { key: string; name: string; description: string; category: string; risk: "normal" | "sensible" | "critico"; ownerOnlyGrant: boolean };
export type Template = { key: string; name: string; permissions: string[] };
export type Cell = { state: "concedido" | "con_vencimiento" | "pendiente"; expiresAt?: string | null; professionalIds?: string[] };
export type MatrixRow = { membershipId: string; status: string; title: string; name: string; template: string; self: boolean; cells: Record<string, Cell> };
export type Matrix = { permissions: PermDef[]; templates: Template[]; rows: MatrixRow[] };
export type Change = { membershipId: string; permission: string; op: "grant" | "revoke"; expiresAt?: string | null };
export type HistItem = { id: string; permission: string; permissionName: string; expiresAt: string | null; grantedAt: string; grantedByType: string; revokedAt: string | null; revokedReason: string | null; live: boolean };
export type AccessReq = { id: string; membershipId: string; name: string; permission: string; permissionName: string; risk: string; reason: string; createdAt: string };

export const RISK_LABEL: Record<PermDef["risk"], string> = { normal: "Normal", sensible: "Sensible", critico: "Crítico" };
export const needsReauth = (p: PermDef | undefined) => !p || p.risk !== "normal";

/** Apply a cell toggle to a pending change list (last edit wins; toggling back cancels). */
export function toggleChange(list: Change[], row: MatrixRow, permission: string, expiresAt: string | null): Change[] {
  const rest = list.filter((c) => !(c.membershipId === row.membershipId && c.permission === permission));
  const had = Boolean(row.cells[permission] && row.cells[permission]!.state !== "pendiente");
  const pending = list.find((c) => c.membershipId === row.membershipId && c.permission === permission);
  if (pending) return rest;
  return [...rest, had ? { membershipId: row.membershipId, permission, op: "revoke" } : { membershipId: row.membershipId, permission, op: "grant", expiresAt }];
}

export function permApi(kind: "owner" | "staff") {
  const base = kind === "owner" ? "/auxiliares" : "/auxiliares/portal/team";
  const tok = kind === "owner" ? ownerToken() : null;
  let reauth: string | null = null;
  const h = (): RequestInit => (reauth ? { headers: { "x-drd-reauth": reauth } } : {});
  const post = <T,>(p: string, b: unknown) => request<T>(`${base}${p}`, { ...h(), method: "POST", body: JSON.stringify(b) }, tok);
  return {
    async reauth(password: string, code?: string) {
      if (kind === "owner") reauth = (await request<{ reauthToken: string }>("/auxiliares/reauth", { method: "POST", body: JSON.stringify({ password }) }, tok)).reauthToken;
      else await request("/auxiliares/portal/reauth", { method: "POST", body: JSON.stringify({ password, code }) });
    },
    matrix: () => request<Matrix>(`${base}/permissions/matrix`, {}, tok),
    bulk: (changes: Change[]) => post<{ ok: true; applied: number }>("/permissions/bulk", { changes }),
    template: (id: string, template: string) => post<{ ok: true }>(`/staff/${encodeURIComponent(id)}/template`, { template }),
    history: (id: string) => request<{ items: HistItem[] }>(`${base}/staff/${encodeURIComponent(id)}/permissions/history`, {}, tok),
    requests: () => request<{ items: AccessReq[] }>(`${base}/access-requests`, {}, tok),
    resolve: (id: string, decision: "approve" | "reject", expiresAt?: string | null) => post<{ ok: true }>(`/access-requests/${encodeURIComponent(id)}/${decision}`, { expiresAt }),
    csvUrl: `${api.baseUrl}${base}/permissions/matrix.csv`,
  };
}

/** Staff self-service. */
export const myPermsApi = {
  get: () => request<{ permissions: PermDef[]; granted: { permission: string; expiresAt: string | null }[]; requests: { id: string; permission: string; status: string; createdAt: string }[] }>("/auxiliares/portal/permissions"),
  ask: (permission: string, reason: string) => request<{ ok: true }>("/auxiliares/portal/access-requests", { method: "POST", body: JSON.stringify({ permission, reason }) }),
};

/** Download a CSV with the session cookie (and bearer for old sessions). */
export async function downloadCsv(url: string, name: string, token?: string | null): Promise<void> {
  const res = await fetch(url, { credentials: "include", headers: { "X-DRD-CSRF": "1", ...(token && token.split(".").length === 3 ? { Authorization: `Bearer ${token}` } : {}) } });
  if (!res.ok) throw new Error("No se pudo descargar el archivo.");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(await res.blob());
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}
