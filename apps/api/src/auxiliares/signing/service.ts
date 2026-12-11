/**
 * Auxiliares B4 — signing service: drafts (auxiliar), submission, signature by the
 * assigned professional (single or batch, one reauth), void (original signer only),
 * reassignment (owner) and verification (recomputed SHA-256 of the canonical content).
 */
import type { Request, Response } from "express";
import { getAccessLog } from "../../data/accessLog";
import type { AccountRole } from "@doctoresrd/shared";
import { addRecordHandler, fulfillRecordHandler } from "../../routes/records";
import { getClientIp, hashClientIp } from "../../services/reviewSecurity";
import { audit, type ActorSnapshot } from "../audit";
import { can, type Actor, type StaffActor } from "../can";
import { canonicalJson, sha256Hex } from "../canonical";
import { notify, registerNotificationType } from "../notifications";
import { newId } from "../staff/crypto";
import { chainKeyOf, ownerKeyOf } from "../staff/service";
import { getStaffRepository } from "../staff/store";
import { liveSigner, signerRefOf } from "./signers";
import { getSigningRepository, type DocRow, type SignatureRow, type SigningRepository } from "./store";
import { getSignable, type Fail } from "./types";

for (const [type, title] of [
  ["signing.pending", "Documento pendiente de tu firma"],
  ["signing.signed", "Documento firmado"],
  ["signing.returned", "Documento devuelto"],
  ["signing.voided", "Firma anulada"],
  ["signing.signers_changed", "Cambio en los firmantes"],
  ["signing.signer_verified", "Firmante verificado"],
] as const)
  registerNotificationType(type, (p) => {
    const text = typeof p.text === "string" ? p.text.slice(0, 300) : title;
    return { title: text, subject: `DoctoresRD: ${title.toLowerCase()}`, text: `${text}\n\nEste es un mensaje automático de DoctoresRD. No respondas a este correo.` };
  });

/** Signing error with HTTP status and code. */
export class SignError extends Error {
  constructor(public status: number, public code: string, msg: string) {
    super(msg);
  }
}
/** Turns a validation failure into a SignError. */
const err = (f: Fail) => new SignError(f.status, f.code, f.error);
const MAX_CONTENT = 20_000;
const MAX_BATCH = 50;

/** The doctor or facility that owns a document. */
export type Owner = { ownerType: string; ownerId: string };
/** Audit chain of a document's owner. */
export const docChain = (d: Owner) => chainKeyOf(d.ownerType, d.ownerId);

/** SHA-256 over the canonical form of everything that is signed. */
function contentDigest(d: Pick<DocRow, "docType" | "schemaVersion" | "ownerType" | "ownerId" | "patientId" | "content">): string {
  return sha256Hex(canonicalJson({ docType: d.docType, schemaVersion: d.schemaVersion, owner: docChain(d), patientId: d.patientId, content: d.content }));
}

/** Whether this entity requires a professional signature on prepared documents (default yes). */
export async function signatureRequired(o: Owner): Promise<boolean> {
  return (await getStaffRepository().getSettings(ownerKeyOf(o.ownerType, o.ownerId)))?.signatureRequired ?? true;
}

/** Signer refs a document of this owner may be assigned to (live, verified). */
export async function assignableSigners(o: Owner): Promise<{ ref: string; name: string; credential: string }[]> {
  if (o.ownerType === "doctor") {
    const { getDoctor } = await import("../../data/fake");
    const d = getDoctor(o.ownerId);
    return [{ ref: `doctor:${o.ownerId}`, name: d?.name ?? "Médico", credential: d?.exequaturNumber ? `Exequátur ${d.exequaturNumber}` : "Exequátur" }];
  }
  const out = [];
  for (const s of await getSigningRepository().listSigners({ ownerType: o.ownerType, ownerId: o.ownerId, status: "verificado" })) {
    if (await liveSigner(s.id)) out.push({ ref: `signer:${s.id}`, name: s.displayName, credential: `${s.credentialLabel} ${s.credentialNumber}` });
  }
  return out;
}

/** Checks the patient exists and the owner has already consulted them. */
async function checkPatient(o: Owner, patientId: unknown): Promise<string> {
  const id = typeof patientId === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(patientId) ? patientId : null;
  if (!id || !(await getAccessLog().hasLookedUp(o.ownerType as AccountRole, o.ownerId, id))) throw new SignError(404, "PATIENT_NOT_FOUND", "No encontramos ese paciente.");
  return id;
}

/** Validates document type and content for the owner. */
async function validated(o: Owner, docType: unknown, patientId: string, raw: unknown) {
  const t = getSignable(docType);
  if (!t || !t.ownerTypes.includes(o.ownerType)) throw new SignError(400, "INVALID_TYPE", "Tipo de documento no válido.");
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new SignError(400, "VALIDATION_ERROR", "Contenido inválido.");
  const c = await t.validate(raw as Record<string, unknown>, { patientId, ...o });
  if ("status" in c && "code" in c && typeof c.status === "number") throw err(c as Fail);
  if (canonicalJson(c).length > MAX_CONTENT) throw new SignError(400, "VALIDATION_ERROR", "El documento es demasiado largo.");
  return { t, content: c as Record<string, unknown> };
}

/** Checks an assignee reference is an active, verified signer of this entity. */
async function checkAssignee(o: Owner, ref: unknown): Promise<string> {
  const list = await assignableSigners(o);
  if (ref === undefined || ref === null || ref === "") {
    if (list.length === 1) return list[0]!.ref;
    throw new SignError(400, list.length ? "SIGNER_REQUIRED" : "NO_SIGNER", list.length ? "Elige quién firmará el documento." : "Tu entidad aún no tiene un firmante verificado.");
  }
  if (typeof ref !== "string" || !list.some((s) => s.ref === ref)) throw new SignError(400, "INVALID_SIGNER", "Ese firmante no está disponible.");
  return ref;
}

/** Who prepared a document (staff or owner) and their audit snapshot. */
export type Preparer = { type: "staff" | "owner"; id: string; membershipId: string | null; snapshot: ActorSnapshot; req?: Request };
/** Writes a document audit event. */
const auditDoc = (p: { snapshot: ActorSnapshot; req?: Request }, d: DocRow, action: string, after: Record<string, unknown> = {}) =>
  audit.log({ chainKey: docChain(d), actor: p.snapshot, action, object: `document:${d.id}`, patientId: d.patientId, after: { docType: d.docType, ...after }, req: p.req });

/** Notifies a signer (or the owner) about a document. */
async function tell(ref: string | null, d: DocRow, type: string, text: string) {
  if (!ref) return;
  if (ref.startsWith("doctor:")) return void notify({ recipientType: "doctor", recipientId: ref.slice(7), type, payload: { text }, email: true });
  const s = await getSigningRepository().getSigner(ref.slice(7));
  if (!s) return;
  if (s.membershipId) await notify({ recipientType: "staff", recipientId: s.membershipId, type, payload: { text }, email: true });
  else await notify({ recipientType: d.ownerType as "pharmacy" | "laboratory", recipientId: d.ownerId, type, payload: { text }, email: true });
}
/** Notifies the document's preparer. */
const tellPreparer = (d: DocRow, type: string, text: string) =>
  d.preparedMembershipId ? notify({ recipientType: "staff", recipientId: d.preparedMembershipId, type, payload: { text } }) : Promise.resolve();

// ---------- drafts ----------
export async function createDraft(o: Owner, by: Preparer, body: Record<string, unknown>): Promise<DocRow> {
  if (!(await signatureRequired(o))) throw new SignError(409, "SIGNING_DISABLED", "Tu supervisor desactivó la preparación de documentos para firma.");
  const patientId = await checkPatient(o, body.patientId);
  const { t, content } = await validated(o, body.docType, patientId, body.content);
  const assignedSigner = body.assignedSigner ? await checkAssignee(o, body.assignedSigner) : null;
  const now = new Date();
  const d: DocRow = {
    id: newId("sd"), docType: t.key, schemaVersion: t.schemaVersion, ...o, patientId, status: "borrador", content, assignedSigner,
    preparedByType: by.type, preparedById: by.id, preparedMembershipId: by.membershipId, createdAt: now, updatedAt: now, submittedAt: null, signedAt: null, materializedEntryId: null,
  };
  await getSigningRepository().createDoc(d);
  await auditDoc(by, d, "document.draft_created");
  return d;
}

/** Updates a draft's content (only drafts can change). */
export async function updateDraft(d: DocRow, by: Preparer, body: Record<string, unknown>): Promise<DocRow> {
  if (d.status !== "borrador") throw new SignError(409, "NOT_DRAFT", "Solo se puede editar un borrador.");
  const { content } = await validated(d, d.docType, d.patientId, body.content);
  if (!(await getSigningRepository().updateDoc(d.id, "borrador", { content }))) throw new SignError(409, "NOT_DRAFT", "Solo se puede editar un borrador.");
  await auditDoc(by, d, "document.draft_updated");
  return (await getSigningRepository().getDoc(d.id))!;
}

/** Moves a draft to "pendiente_firma" and notifies the signer. */
export async function submitDraft(d: DocRow, by: Preparer, assignedSigner: unknown): Promise<DocRow> {
  if (d.status !== "borrador") throw new SignError(409, "NOT_DRAFT", "Este documento ya fue enviado.");
  if (!(await signatureRequired(d))) throw new SignError(409, "SIGNING_DISABLED", "Tu supervisor desactivó la preparación de documentos para firma.");
  const ref = await checkAssignee(d, assignedSigner ?? d.assignedSigner);
  // Re-validate against current data (e.g. the order may have been processed meanwhile).
  await validated(d, d.docType, d.patientId, d.content);
  if (!(await getSigningRepository().updateDoc(d.id, "borrador", { status: "pendiente_firma", assignedSigner: ref, submittedAt: new Date() }))) throw new SignError(409, "NOT_DRAFT", "Este documento ya fue enviado.");
  const next = (await getSigningRepository().getDoc(d.id))!;
  await auditDoc(by, next, "document.submitted", { signerRef: ref });
  await tell(ref, next, "signing.pending", `Tienes un documento pendiente de firma (${getSignable(d.docType)?.name ?? "documento"}).`);
  return next;
}

/** Discards a draft (kept in the audit log). */
export async function discardDraft(d: DocRow, by: Preparer): Promise<void> {
  if (d.status !== "borrador" || !(await getSigningRepository().updateDoc(d.id, "borrador", { status: "descartado" }))) throw new SignError(409, "NOT_DRAFT", "Solo se puede descartar un borrador.");
  await auditDoc(by, d, "document.discarded");
}

/** Signer or owner sends a pending document back to draft (no free text: nothing clinical in audit). */
export async function returnToDraft(d: DocRow, by: Preparer): Promise<void> {
  if (!(await getSigningRepository().updateDoc(d.id, "pendiente_firma", { status: "borrador" }))) throw new SignError(409, "NOT_PENDING", "El documento no está pendiente de firma.");
  await auditDoc(by, d, "document.returned");
  await tellPreparer(d, "signing.returned", "Un documento que preparaste fue devuelto para corrección.");
}

/** Assigns a pending document to another signer. */
export async function reassign(d: DocRow, by: Preparer, ref: unknown): Promise<DocRow> {
  if (d.status !== "pendiente_firma" && d.status !== "borrador") throw new SignError(409, "NOT_PENDING", "Solo se reasignan documentos sin firmar.");
  const next = await checkAssignee(d, ref);
  if (!(await getSigningRepository().updateDoc(d.id, d.status, { assignedSigner: next }))) throw new SignError(409, "CONFLICT", "El documento cambió. Recarga e intenta de nuevo.");
  await auditDoc(by, d, "document.reassigned", { fromSigner: d.assignedSigner, toSigner: next });
  if (d.status === "pendiente_firma") await tell(next, d, "signing.pending", "Se te asignó un documento pendiente de firma.");
  return (await getSigningRepository().getDoc(d.id))!;
}

// ---------- signing ----------
export type SignerCtx = { actor: Actor | StaffActor; snapshot: ActorSnapshot; req: Request; reauthFresh: boolean };

type Captured = { status: number; body: Record<string, unknown> };
/** Fake Express response that captures the status/body of a reused EMR route handler. */
function captureRes(): { res: Response; out: Captured } {
  const out: Captured = { status: 200, body: {} };
  const res = {
    statusCode: 200,
    status(c: number) { out.status = c; return res; },
    json(b: unknown) { out.body = (b ?? {}) as Record<string, unknown>; return res; },
    setHeader() { return res; },
    set() { return res; },
  };
  return { res: res as unknown as Response, out };
}

/** Runs the professional's own handler (same validation, access log and alerts) as the owner. */
async function materialize(d: DocRow, req: Request): Promise<Captured> {
  const t = getSignable(d.docType)!;
  const r = Object.create(req) as Request;
  Object.defineProperty(r, "auth", { value: { sub: d.ownerId, role: d.ownerType }, writable: true });
  const { res, out } = captureRes();
  if (t.target.kind === "record") {
    Object.defineProperty(r, "params", { value: { id: d.patientId } });
    Object.defineProperty(r, "body", { value: { ...d.content, type: t.target.entryType, ...(d.materializedEntryId ? { amendsEntryId: d.materializedEntryId } : {}) } });
    await addRecordHandler(r, res);
  } else {
    const c = d.content as Record<string, unknown>;
    Object.defineProperty(r, "params", { value: { entryId: c.entryId } });
    Object.defineProperty(r, "body", { value: { resultsUrl: c.resultsUrl ?? "", accessCode: c.accessCode ?? "", note: c.note ?? "" } });
    await fulfillRecordHandler(r, res);
  }
  return out;
}

type SignOutcome = { id: string; ok: boolean; code?: string; error?: string; sha256?: string; entryId?: string };

/** Signs a batch of documents; each one succeeds or fails on its own. */
export async function signDocuments(ctx: SignerCtx, ids: unknown): Promise<{ batchId: string | null; results: SignOutcome[] }> {
  if (!Array.isArray(ids) || !ids.length || ids.length > MAX_BATCH || ids.some((x) => typeof x !== "string")) throw new SignError(400, "VALIDATION_ERROR", `Elige entre 1 y ${MAX_BATCH} documentos.`);
  if (!ctx.reauthFresh) throw new SignError(401, "REAUTH_REQUIRED", "Confirma tu identidad para firmar.");
  const me = await signerRefOf(ctx.actor);
  if (!me) throw new SignError(403, "FORBIDDEN", "No puedes firmar documentos.");
  const unique = [...new Set(ids as string[])];
  const batchId = unique.length > 1 ? newId("sb") : null;
  const results: SignOutcome[] = [];
  for (const id of unique) results.push(await signOne(ctx, me, id, batchId));
  return { batchId, results };
}

/** Signs one document (writes the EMR entry exactly as if the signer created it). */
async function signOne(ctx: SignerCtx, me: NonNullable<Awaited<ReturnType<typeof signerRefOf>>>, id: string, batchId: string | null): Promise<SignOutcome> {
  const repo = getSigningRepository();
  let signed: { d: DocRow; sig: SignatureRow } | null = null;
  let outcome: SignOutcome;
  try {
    outcome = await repo.withDocumentTransaction(id, (tx) => signOneAtomic(ctx, me, id, batchId, tx, (d, sig) => { signed = { d, sig }; }));
  } catch (e) {
    return { id, ok: false, code: e instanceof SignError ? e.code : "SIGN_WRITE_FAILED", error: e instanceof SignError ? e.message : "No pudimos guardar la firma. Intenta de nuevo." };
  }
  // Notifications and success audit happen only after the transaction commits.
  if (outcome.ok && signed) {
    const { d, sig } = signed as { d: DocRow; sig: SignatureRow };
    await audit.log({ chainKey: docChain(d), actor: ctx.snapshot, action: "document.signed", object: `document:${d.id}`, patientId: d.patientId, after: { docType: d.docType, sha256: sig.sha256, batchId, entryId: outcome.entryId, signatureId: sig.id }, req: ctx.req });
    await tellPreparer(d, "signing.signed", `Se firmó un documento que preparaste (${getSignable(d.docType)?.name ?? "documento"}).`);
  }
  return outcome;
}

/** Signs one document atomically: the EMR entry and the signature row commit together. */
async function signOneAtomic(ctx: SignerCtx, me: NonNullable<Awaited<ReturnType<typeof signerRefOf>>>, id: string, batchId: string | null, repo: SigningRepository, committed: (d: DocRow, sig: SignatureRow) => void): Promise<SignOutcome> {
  const d = await repo.getDoc(id.slice(0, 80));
  if (!d || docChain(d) !== me.chainKey) return { id, ok: false, code: "NOT_FOUND", error: "No encontrado." };
  if (d.status !== "pendiente_firma") return { id, ok: false, code: "NOT_PENDING", error: "El documento no está pendiente de firma." };
  if (!(await can(ctx.actor, "document.sign", { chainKey: docChain(d), signerRef: d.assignedSigner ?? "" }))) return { id, ok: false, code: "FORBIDDEN", error: "Este documento está asignado a otro firmante." };
  const sha256 = contentDigest(d);
  const signedAt = new Date();
  let out: Captured;
  try {
    out = await materialize(d, ctx.req);
  } catch {
    out = { status: 500, body: { code: "MATERIALIZE_FAILED", error: "No pudimos registrar el documento. Intenta de nuevo." } };
  }
  if (out.status >= 300 || typeof out.body.id !== "string") {
    throw new SignError(out.status, String(out.body.code ?? "MATERIALIZE_FAILED"), String(out.body.error ?? "No se pudo firmar."));
  }
  const entryId = out.body.id as string;
  const s = me.signer;
  let name = s?.displayName ?? ctx.snapshot.name ?? "Profesional";
  const label = s?.credentialLabel ?? "Exequátur";
  let number = s?.credentialNumber ?? "";
  if (!s) {
    const { getDoctor } = await import("../../data/fake");
    const doc = getDoctor(d.ownerId);
    name = doc?.name ?? name;
    number = doc?.exequaturNumber ?? "";
  }
  const sig: SignatureRow = {
    id: newId("sg"), documentId: d.id, docType: d.docType, schemaVersion: d.schemaVersion, signerRef: me.ref, signerName: name, credentialLabel: label, credentialNumber: number,
    sha256, signedContent: d.content, signedAt, ipHash: hashClientIp(getClientIp(ctx.req)), batchId, voidedAt: null, voidReason: null, voidedByRef: null,
  };
  await repo.createSignature(sig);
  if (!(await repo.updateDoc(d.id, "pendiente_firma", { status: "firmado", signedAt, materializedEntryId: entryId })))
    throw new SignError(409, "NOT_PENDING", "El documento cambió. Recarga e intenta de nuevo.");
  committed(d, sig);
  return { id, ok: true, sha256, entryId };
}

/** Original signer only; the reason stays in the signature row, never in the audit. */
export async function voidSignature(ctx: SignerCtx, d: DocRow, reason: unknown): Promise<void> {
  if (!ctx.reauthFresh) throw new SignError(401, "REAUTH_REQUIRED", "Confirma tu identidad para anular la firma.");
  const r = typeof reason === "string" ? reason.trim().slice(0, 500) : "";
  if (r.length < 3) throw new SignError(400, "REASON_REQUIRED", "Escribe el motivo de la anulación.");
  if (d.status !== "firmado") throw new SignError(409, "NOT_SIGNED", "El documento no está firmado.");
  const t = getSignable(d.docType)!;
  if (!t.voidable) throw new SignError(409, "FULFILLMENT_FINAL", "Esta acción ya quedó registrada en el historial del paciente y no se puede anular.");
  const repo = getSigningRepository();
  const active = (await repo.listSignatures(d.id)).filter((s) => !s.voidedAt).pop();
  const me = await signerRefOf(ctx.actor);
  if (!active || !me || me.ref !== active.signerRef) throw new SignError(403, "FORBIDDEN", "Solo quien firmó puede anular la firma.");
  await repo.withDocumentTransaction(d.id, async (tx) => {
    const current = (await tx.listSignatures(d.id)).filter((s) => !s.voidedAt).pop();
    if (current?.id !== active.id || !(await tx.updateDoc(d.id, "firmado", { status: "borrador", signedAt: null })))
      throw new SignError(409, "NOT_SIGNED", "El documento no está firmado.");
    if (!(await tx.voidSignature(active.id, { voidedAt: new Date(), voidReason: r, voidedByRef: me.ref })))
      throw new SignError(409, "NOT_SIGNED", "La firma ya fue anulada.");
    // Preserve the append-only clinical record and its link: a later signature
    // creates the existing corrective amendment, never deletes clinical history.
  });
  await audit.log({ chainKey: docChain(d), actor: ctx.snapshot, action: "document.signature_voided", object: `document:${d.id}`, patientId: d.patientId, after: { docType: d.docType, signatureId: active.id }, req: ctx.req });
  await tellPreparer(d, "signing.voided", "Se anuló la firma de un documento que preparaste. Puedes corregirlo y enviarlo de nuevo.");
}

/** Recomputes every signature's digest; the active one must also match the current content. */
export async function verifyDocument(d: DocRow) {
  const sigs = await getSigningRepository().listSignatures(d.id);
  const current = contentDigest(d);
  const items = sigs.map((s) => {
    const ok = contentDigest({ ...d, docType: s.docType, schemaVersion: s.schemaVersion, content: s.signedContent }) === s.sha256;
    return { id: s.id, signerName: s.signerName, credential: `${s.credentialLabel} ${s.credentialNumber}`.trim(), sha256: s.sha256, signedAt: s.signedAt, batchId: s.batchId, voidedAt: s.voidedAt, voidReason: s.voidReason, ok };
  });
  const active = items.filter((s) => !s.voidedAt).pop() ?? null;
  return { valid: d.status === "firmado" ? !!active && active.ok && active.sha256 === current : null, currentSha256: current, signatures: items };
}

/** Document as returned to the UI. */
export function docView(d: DocRow, opts: { patientName?: string | null } = {}) {
  return {
    id: d.id, docType: d.docType, docTypeName: getSignable(d.docType)?.name ?? d.docType, schemaVersion: d.schemaVersion, status: d.status, patientId: d.patientId,
    ...(opts.patientName !== undefined ? { patientName: opts.patientName } : {}),
    content: d.content, assignedSigner: d.assignedSigner, preparedByType: d.preparedByType, createdAt: d.createdAt, updatedAt: d.updatedAt, submittedAt: d.submittedAt, signedAt: d.signedAt, materializedEntryId: d.materializedEntryId,
  };
}
