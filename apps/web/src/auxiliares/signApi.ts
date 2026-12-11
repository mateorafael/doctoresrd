/** Auxiliares B4 — signing API (owner at /auxiliares, staff at /auxiliares/portal, admin at /admin/auxiliares). */
import { request } from "../api/client";
import { getAdminToken } from "../auth/adminSession";
import { ownerToken } from "./api";

/** Document to sign. */
export type SignDoc = {
  id: string; docType: string; docTypeName?: string; status: "borrador" | "pendiente_firma" | "firmado" | "descartado";
  patientId: string; patientName?: string | null; content: Record<string, unknown>; assignedSigner: string | null;
  createdAt: string; submittedAt: string | null; signedAt: string | null; materializedEntryId: string | null;
  signature?: { signerName: string; credentialLabel: string; credentialNumber: string; signedAt: string; sha256: string; voidedAt: string | null } | null;
  verification?: { valid: boolean } | null;
};
/** Authorized signer. */
export type Signer = { id: string; ref: string; membershipId: string | null; isOwner: boolean; displayName: string; credentialLabel: string; credentialNumber: string; status: string; ownerName?: string | null };
type SignResult = { batchId: string | null; results: { id: string; ok: boolean; error?: string; code?: string }[] };
/** What the user can do in Firmas. */
export type SignContext = { types: { key: string; name: string }[]; canPrepare: boolean; isSigner: boolean; mySignerRef: string | null; signatureRequired: boolean; signers: { ref: string; name: string }[] };

/** Document status labels. */
export const STATUS_LABEL: Record<SignDoc["status"], string> = { borrador: "Borrador", pendiente_firma: "Por firmar", firmado: "Firmado", descartado: "Descartado" };

/** Signing endpoints for owner or staff. */
export function signApi(kind: "owner" | "staff") {
  const base = kind === "owner" ? "/auxiliares" : "/auxiliares/portal";
  const tok = kind === "owner" ? ownerToken() : null;
  let reauth: string | null = null;
  const h = (): RequestInit => (reauth ? { headers: { "x-drd-reauth": reauth } } : {});
  const post = <T,>(p: string, b: unknown = {}) => request<T>(`${base}${p}`, { ...h(), method: "POST", body: JSON.stringify(b) }, tok);
  const enc = encodeURIComponent;
  return {
    async reauth(password: string, code?: string) {
      if (kind === "owner") reauth = (await request<{ reauthToken: string }>("/auxiliares/reauth", { method: "POST", body: JSON.stringify({ password }) }, tok)).reauthToken;
      else await request("/auxiliares/portal/reauth", { method: "POST", body: JSON.stringify({ password, code }) });
    },
    list: (status?: string) => request<{ mySignerRef: string | null; items: SignDoc[] }>(`${base}/documents${status ? `?status=${enc(status)}` : ""}`, {}, tok),
    get: (id: string) => request<SignDoc>(`${base}/documents/${enc(id)}`, {}, tok),
    /** The password goes in the sign request itself (login or an earlier reauth never count). */
    sign: (ids: string[], password: string) => post<SignResult>("/documents/sign", { ids, password }),
    void: (id: string, reason: string) => post<{ ok: true }>(`/documents/${enc(id)}/void`, { reason }),
    giveBack: (id: string) => post<{ ok: true }>(`/documents/${enc(id)}/return`),
    reassign: (id: string, signer: string) => post<SignDoc>(`/documents/${enc(id)}/reassign`, { signer }),
    // staff
    context: () => request<SignContext>("/auxiliares/portal/signing/context"),
    patients: () => request<{ items: { id: string; name: string; cedula: string }[] }>("/auxiliares/portal/signing/patients"),
    openEntries: (pid: string) => request<{ items: { id: string; type: string; title: string; occurredAt: string }[] }>(`/auxiliares/portal/signing/patients/${enc(pid)}/open-entries`),
    create: (b: { docType: string; patientId: string; content: unknown; assignedSigner?: string | null }) => post<SignDoc>("/documents", b),
    update: (id: string, content: unknown) => request<SignDoc>(`${base}/documents/${enc(id)}`, { method: "PUT", body: JSON.stringify({ content }) }, tok),
    submit: (id: string, assignedSigner?: string | null) => post<SignDoc>(`/documents/${enc(id)}/submit`, { assignedSigner }),
    discard: (id: string) => post<{ ok: true }>(`/documents/${enc(id)}/discard`),
    // owner: facility signers
    signers: () => request<{ items: Signer[]; assignable: { ref: string; name: string }[] }>("/auxiliares/signers", {}, tok),
    addSigner: (b: { membershipId?: string; owner?: boolean; displayName?: string; credentialLabel: string; credentialNumber: string }) => post<Signer>("/signers", b),
    deactivateSigner: (id: string) => post<Signer>(`/signers/${enc(id)}/deactivate`),
  };
}

/** Admin signing endpoints. */
export const adminSignApi = {
  list: (status = "pendiente_verificacion") => request<{ items: Signer[] }>(`/admin/auxiliares/signers?status=${encodeURIComponent(status)}`, {}, getAdminToken()),
  review: (id: string, decision: "verify" | "reject") => request<Signer>(`/admin/auxiliares/signers/${encodeURIComponent(id)}/${decision}`, { method: "POST", body: "{}" }, getAdminToken()),
};

/** Short human summary of a document's content (shown only to people allowed to see it). */
export function summary(d: Pick<SignDoc, "docType" | "content">): string {
  const c = d.content ?? {};
  if (d.docType === "receta") return ((c.medications as { name?: string }[] | undefined) ?? []).map((m) => m.name).filter(Boolean).join(", ");
  if (d.docType === "orden_laboratorio") return ((c.tests as { name?: string }[] | undefined) ?? []).map((t) => t.name).filter(Boolean).join(", ");
  return d.docType === "dispensacion" ? "Despacho de receta" : "Procesamiento de orden";
}
