/**
 * Auxiliares B4 — signing routes.
 *  - ownerSigningRouter: mounted in /auxiliares (professional bearer): documents, sign, void, reassign, signers.
 *  - staffSigningRouter: mounted in the staff portal "ready" router (drd_staff cookie + CSRF).
 *  - adminSignersRouter: /admin/auxiliares/signers (admin bearer): verify facility signers.
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import { getFacility, getPatient } from "../../data/accountStore";
import { getAccessLog } from "../../data/accessLog";
import type { AccountRole } from "@doctoresrd/shared";
import { getRecordStore } from "../../data/recordStore";
import { audit, buildActorSnapshot } from "../audit";
import { actorFromAuth, can, ownChainKey, type Actor } from "../can";
import { maskCedula3 } from "../mask";
import { notify } from "../notifications";
import { confirmPasswordNow, ownerReauthFresh } from "../reauth";
import { REAUTH_MS } from "../permissions/service";
import { newId } from "../staff/crypto";
import { chainKeyOf, cleanText, fullName, ownerKeyOf, staffSnapshot } from "../staff/service";
import { getStaffRepository } from "../staff/store";
import { ready } from "../staff/portal";
import {
  assignableSigners, createDraft, discardDraft, docChain, docView, reassign, returnToDraft, signDocuments, SignError, submitDraft, updateDraft, verifyDocument, voidSignature,
  type Owner, type Preparer, type SignerCtx,
} from "./service";
import { signerRefOf } from "./signers";
import { getSigningRepository, type DocRow, type DocStatus, type SignerRow } from "./store";
import { listSignables } from "./types";

/** Wraps an async handler so rejections reach Express' error handler. */
const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => {
  fn(req, res).catch((e) => (e instanceof SignError ? res.status(e.status).json({ error: e.message, code: e.code }) : next(e)));
};
/** 403 with a Spanish message. */
const forbid = (res: Response, error = "No tienes permiso para esta acción.") => res.status(403).json({ error, code: "FORBIDDEN" });
const STATUSES: DocStatus[] = ["borrador", "pendiente_firma", "firmado", "descartado"];
/** Validates a status filter from the query string. */
const statusOf = (v: unknown) => (STATUSES.includes(v as DocStatus) ? (v as DocStatus) : undefined);
/** Current signing repository. */
const repo = () => getSigningRepository();
/** Public view of a facility signer (reference used to assign documents). */
const signerView = (s: SignerRow) => ({ id: s.id, ref: `signer:${s.id}`, membershipId: s.membershipId, isOwner: !s.membershipId, displayName: s.displayName, credentialLabel: s.credentialLabel, credentialNumber: s.credentialNumber, status: s.status, createdAt: s.createdAt, verifiedAt: s.verifiedAt });
/** Patient name for display (null when unknown). */
const patientName = (id: string) => getPatient(id)?.name ?? null;

/** Loads a document that belongs to the owner (404 otherwise). */
async function docOf(o: Owner, id: string): Promise<DocRow> {
  const d = await repo().getDoc(String(id).slice(0, 80));
  if (!d || d.ownerType !== o.ownerType || d.ownerId !== o.ownerId) throw new SignError(404, "NOT_FOUND", "No encontrado.");
  return d;
}

// =================== owner (bearer) ===================
export const ownerSigningRouter = Router();
type OwnerCtx = { actor: Actor; o: Owner; snapshot: ReturnType<typeof buildActorSnapshot> };
/** Owner context (actor, owner entity, chain) or a 403 response. */
async function ownerCtx(req: Request, res: Response): Promise<OwnerCtx | null> {
  const a = actorFromAuth(req.auth);
  if (!a || !(await can(a, "staff.manage", { chainKey: ownChainKey(a) }))) return void forbid(res), null;
  const { snapshotFor } = await import("../routes");
  return { actor: a, o: { ownerType: a.kind === "doctor" ? "doctor" : a.role, ownerId: a.id }, snapshot: snapshotFor(a) };
}
/** The owner acting as document preparer. */
const ownerPreparer = (c: OwnerCtx, req: Request): Preparer => ({ type: "owner", id: c.actor.id, membershipId: null, snapshot: c.snapshot, req });

/** Owner: documents of their entity, optionally filtered by status. */
ownerSigningRouter.get("/documents", wrap(async (req, res) => {
  const c = await ownerCtx(req, res);
  if (!c) return;
  const rows = await repo().listDocs({ ...c.o, status: statusOf(req.query.status) });
  const me = await signerRefOf(c.actor);
  res.setHeader("Cache-Control", "no-store");
  res.json({ mySignerRef: me?.ref ?? null, items: rows.map((d) => docView(d, { patientName: patientName(d.patientId) })) });
}));
/** Owner: one document. */
ownerSigningRouter.get("/documents/:id", wrap(async (req, res) => {
  const c = await ownerCtx(req, res);
  if (!c) return;
  const d = await docOf(c.o, req.params.id);
  res.setHeader("Cache-Control", "no-store");
  res.json({ ...docView(d, { patientName: patientName(d.patientId) }), verification: await verifyDocument(d) });
}));
/** Owner signs one or many documents with a single password confirmation. */
ownerSigningRouter.post("/documents/sign", wrap(async (req, res) => {
  const c = await ownerCtx(req, res);
  if (!c) return;
  if (!(await confirmPasswordNow(req, res, { kind: "owner", actor: c.actor }, "sign", { chainKey: ownChainKey(c.actor), actor: c.snapshot }))) return;
  const ctx: SignerCtx = { actor: c.actor, snapshot: c.snapshot, req, reauthFresh: true };
  res.json(await signDocuments(ctx, req.body?.ids));
}));
/** Owner voids a signature (not allowed once a receta was dispensed or an order processed). */
ownerSigningRouter.post("/documents/:id/void", wrap(async (req, res) => {
  const c = await ownerCtx(req, res);
  if (!c) return;
  await voidSignature({ actor: c.actor, snapshot: c.snapshot, req, reauthFresh: ownerReauthFresh(req, c.actor) }, await docOf(c.o, req.params.id), req.body?.reason);
  res.json({ ok: true });
}));
/** Owner returns a document to draft. */
ownerSigningRouter.post("/documents/:id/return", wrap(async (req, res) => {
  const c = await ownerCtx(req, res);
  if (!c) return;
  await returnToDraft(await docOf(c.o, req.params.id), ownerPreparer(c, req));
  res.json({ ok: true });
}));
/** Owner reassigns a pending document to another signer. */
ownerSigningRouter.post("/documents/:id/reassign", wrap(async (req, res) => {
  const c = await ownerCtx(req, res);
  if (!c) return;
  res.json(docView(await reassign(await docOf(c.o, req.params.id), ownerPreparer(c, req), req.body?.signer)));
}));

// ---- facility signers (owner; changes need reauth and notify the other signers) ----
async function tellSigners(o: Owner, exceptId: string | null, text: string) {
  for (const s of await repo().listSigners({ ...o, status: "verificado" })) {
    if (s.id === exceptId) continue;
    if (s.membershipId) await notify({ recipientType: "staff", recipientId: s.membershipId, type: "signing.signers_changed", payload: { text }, email: true });
  }
}
/** Pharmacy/lab owner: registered signers. */
ownerSigningRouter.get("/signers", wrap(async (req, res) => {
  const c = await ownerCtx(req, res);
  if (!c) return;
  if (c.o.ownerType === "doctor") return res.json({ items: [], assignable: await assignableSigners(c.o) });
  res.json({ items: (await repo().listSigners(c.o)).map(signerView), assignable: await assignableSigners(c.o) });
}));
/** Pharmacy/lab owner adds a signer (needs X-DRD-Reauth; DoctoresRD verifies the credential). */
ownerSigningRouter.post("/signers", wrap(async (req, res) => {
  const c = await ownerCtx(req, res);
  if (!c) return;
  if (c.o.ownerType === "doctor") return forbid(res, "Los médicos firman sus propios documentos.");
  if (!ownerReauthFresh(req, c.actor)) return res.status(401).json({ error: "Confirma tu contraseña para cambiar los firmantes.", code: "REAUTH_REQUIRED" });
  const b = req.body ?? {};
  const label = cleanText(b.credentialLabel, 60);
  const number = cleanText(b.credentialNumber, 40);
  if (!label || !number) return res.status(400).json({ error: "Indica el tipo y el número de la credencial profesional.", code: "VALIDATION_ERROR" });
  let membershipId: string | null = null;
  let displayName: string | null;
  let declareOwnerProfessional = false;
  const existing = await repo().listSigners(c.o);
  if (b.owner === true) {
    // Registering the owner as a signer (password just confirmed, admin still verifies the credential)
    // IS the owner's declaration of being a professional: no separate hidden setting to flip first.
    declareOwnerProfessional = true;
    displayName = cleanText(b.displayName, 120);
    if (!displayName) return res.status(400).json({ error: "Escribe el nombre del profesional.", code: "VALIDATION_ERROR" });
    if (existing.some((s) => !s.membershipId && s.status !== "inactivo" && s.status !== "rechazado")) return res.status(409).json({ error: "El propietario ya está registrado como firmante.", code: "ALREADY_SIGNER" });
  } else {
    const m = typeof b.membershipId === "string" ? await getStaffRepository().getMembership(b.membershipId.slice(0, 80)) : null;
    if (!m || m.ownerType !== c.o.ownerType || m.ownerId !== c.o.ownerId || m.status === "revocado") return res.status(404).json({ error: "No encontrado.", code: "NOT_FOUND" });
    if (existing.some((s) => s.membershipId === m.id && s.status !== "inactivo" && s.status !== "rechazado")) return res.status(409).json({ error: "Esa persona ya está registrada como firmante.", code: "ALREADY_SIGNER" });
    const u = await getStaffRepository().getUser(m.staffUserId);
    displayName = u ? `${u.title && u.title !== "otro" ? `${u.title} ` : ""}${fullName(u)}` : null;
    membershipId = m.id;
    await getStaffRepository().updateMembership(m.id, { kind: "firmante" });
  }
  const s: SignerRow = {
    id: newId("fs"), ...c.o, membershipId, displayName: displayName ?? "Profesional", credentialLabel: label, credentialNumber: number, status: "pendiente_verificacion",
    createdAt: new Date(), createdByType: "owner", createdById: c.actor.id, verifiedAt: null, verifiedById: null, deactivatedAt: null,
  };
  let declared = false;
  if (declareOwnerProfessional) {
    const key = ownerKeyOf(c.o.ownerType, c.o.ownerId);
    const prev = await getStaffRepository().getSettings(key);
    if (prev?.ownerIsProfessional !== true) {
      await getStaffRepository().upsertSettings({ ownerKey: key, requireTotp: Boolean(prev?.requireTotp), ownerIsProfessional: true, signatureRequired: prev?.signatureRequired ?? true });
      await audit.log({ chainKey: ownChainKey(c.actor), actor: c.snapshot, action: "staff.settings_changed", object: `settings:${c.o.ownerType}`, after: { ownerIsProfessional: true, via: "signers.add" }, req });
      declared = true;
    }
  }
  await repo().createSigner(s);
  await audit.log({ chainKey: ownChainKey(c.actor), actor: c.snapshot, action: "signers.added", object: `signer:${s.id}`, after: { membershipId, isOwner: !membershipId, status: s.status, declaredProfessional: declared }, req });
  await tellSigners(c.o, null, "Se agregó un firmante a tu entidad (pendiente de verificación por DoctoresRD).");
  res.status(201).json(signerView(s));
}));
/** Owner deactivates a signer. */
ownerSigningRouter.post("/signers/:id/deactivate", wrap(async (req, res) => {
  const c = await ownerCtx(req, res);
  if (!c) return;
  if (!ownerReauthFresh(req, c.actor)) return res.status(401).json({ error: "Confirma tu contraseña para cambiar los firmantes.", code: "REAUTH_REQUIRED" });
  const s = await repo().getSigner(String(req.params.id).slice(0, 80));
  if (!s || s.ownerType !== c.o.ownerType || s.ownerId !== c.o.ownerId) return res.status(404).json({ error: "No encontrado.", code: "NOT_FOUND" });
  if (s.status === "inactivo") return res.json(signerView(s));
  await repo().updateSigner(s.id, { status: "inactivo", deactivatedAt: new Date() });
  if (s.membershipId) await getStaffRepository().updateMembership(s.membershipId, { kind: "auxiliar" });
  const pending = (await repo().listDocs({ ...c.o, status: "pendiente_firma", assignedSigner: `signer:${s.id}` })).length;
  await audit.log({ chainKey: ownChainKey(c.actor), actor: c.snapshot, action: "signers.deactivated", object: `signer:${s.id}`, after: { pendingToReassign: pending }, req });
  await tellSigners(c.o, s.id, "Se desactivó un firmante de tu entidad.");
  if (s.membershipId) await notify({ recipientType: "staff", recipientId: s.membershipId, type: "signing.signers_changed", payload: { text: "Ya no figuras como firmante de esta entidad." }, email: true });
  res.json({ ...signerView({ ...s, status: "inactivo" }), pendingToReassign: pending });
}));

// =================== staff (cookie) ===================
const staffSigningRouter = Router();
/** Staff actor for the logged-in auxiliar. */
const sActor = (req: Request) => ({ kind: "staff" as const, id: req.staff!.user.id, membershipId: req.staff!.membership!.id });
/** Entity the auxiliar is working for. */
const sOwner = (req: Request): Owner => ({ ownerType: req.staff!.membership!.ownerType, ownerId: req.staff!.membership!.ownerId });
/** Audit chain of that entity. */
const sChain = (req: Request) => chainKeyOf(req.staff!.membership!.ownerType, req.staff!.membership!.ownerId);
/** The auxiliar acting as document preparer. */
const sPreparer = (req: Request): Preparer => ({ type: "staff", id: req.staff!.user.id, membershipId: req.staff!.membership!.id, snapshot: staffSnapshot(req.staff!.user, req.staff!.membership), req });
/** Whether the auxiliar holds a permission on their entity. */
const sHolds = (req: Request, perm: string) => can(sActor(req), perm, { chainKey: sChain(req) });
/** True when the auxiliar confirmed their password within the reauth window. */
const staffReauthFresh = (req: Request) => {
  const at = req.staff!.session.reauthAt;
  return !!at && Date.now() - new Date(at).getTime() <= REAUTH_MS;
};
/** A staff member sees a document they prepared (with preparar_documentos) or one assigned to them as signer. */
async function staffDoc(req: Request): Promise<{ d: DocRow; mine: boolean; assigned: boolean }> {
  const d = await docOf(sOwner(req), req.params.id);
  const me = await signerRefOf(sActor(req));
  const assigned = !!me && d.assignedSigner === me.ref;
  const mine = d.preparedMembershipId === req.staff!.membership!.id && (await sHolds(req, "preparar_documentos"));
  if (!mine && !assigned) throw new SignError(404, "NOT_FOUND", "No encontrado.");
  return { d, mine, assigned };
}
/** Auxiliares see patient names only with the demographics permission (or as signers). */
const showName = async (req: Request) => (await sHolds(req, "ver_datos_demograficos_paciente")) || !!(await signerRefOf(sActor(req)));

/** Auxiliar: what they can prepare/sign here (types, signers, flags). */
staffSigningRouter.get("/signing/context", wrap(async (req, res) => {
  const me = await signerRefOf(sActor(req));
  const { signatureRequired } = await import("./service");
  res.json({
    types: listSignables(sOwner(req).ownerType).map((t) => ({ key: t.key, name: t.name })),
    canPrepare: await sHolds(req, "preparar_documentos"),
    isSigner: !!me,
    mySignerRef: me?.ref ?? null,
    signatureRequired: await signatureRequired(sOwner(req)),
    signers: (await assignableSigners(sOwner(req))).map((s) => ({ ref: s.ref, name: s.name })),
  });
}));
/** Patients the owner already looked up (no new cédula lookups by staff). */
staffSigningRouter.get("/signing/patients", wrap(async (req, res) => {
  if (!(await sHolds(req, "ver_datos_demograficos_paciente")) && !(await signerRefOf(sActor(req)))) return forbid(res);
  const o = sOwner(req);
  const rows = await getAccessLog().lookupHistory(o.ownerType as AccountRole, o.ownerId, 100);
  res.setHeader("Cache-Control", "no-store");
  res.json({ items: rows.map((r) => { const p = getPatient(r.patientId); return p ? { id: p.id, name: p.name, cedula: maskCedula3(p.cedula ?? null) } : null; }).filter(Boolean) });
}));
/** Facilities: the patient's open recetas / órdenes (needs ver_historial_clinico or being a signer). */
staffSigningRouter.get("/signing/patients/:id/open-entries", wrap(async (req, res) => {
  if (!(await sHolds(req, "ver_historial_clinico")) && !(await signerRefOf(sActor(req)))) return forbid(res);
  const o = sOwner(req);
  const type = o.ownerType === "pharmacy" ? "prescription" : o.ownerType === "laboratory" ? "lab_order" : null;
  const pid = String(req.params.id).slice(0, 100);
  if (!type || !(await getAccessLog().hasLookedUp(o.ownerType as AccountRole, o.ownerId, pid))) return res.status(404).json({ error: "No encontrado.", code: "NOT_FOUND" });
  const rows = (await getRecordStore().listForPatient(pid, [type])).filter((e) => !e.fulfilledAt && !(e.amendedByEntryIds?.length));
  res.setHeader("Cache-Control", "no-store");
  res.json({ items: rows.map((e) => ({ id: e.id, type: e.type, title: e.title, occurredAt: e.occurredAt })) });
}));
/** Auxiliar: documents they can see. */
staffSigningRouter.get("/documents", wrap(async (req, res) => {
  const me = await signerRefOf(sActor(req));
  const prep = await sHolds(req, "preparar_documentos");
  const status = statusOf(req.query.status);
  const mine = prep ? await repo().listDocs({ ...sOwner(req), status, preparedMembershipId: req.staff!.membership!.id }) : [];
  const assigned = me ? await repo().listDocs({ ...sOwner(req), status, assignedSigner: me.ref }) : [];
  const seen = new Set<string>();
  const names = await showName(req);
  const items = [...assigned, ...mine].filter((d) => !seen.has(d.id) && seen.add(d.id)).map((d) => docView(d, { patientName: names ? patientName(d.patientId) : null }));
  res.setHeader("Cache-Control", "no-store");
  res.json({ mySignerRef: me?.ref ?? null, items });
}));
/** Auxiliar: one document. */
staffSigningRouter.get("/documents/:id", wrap(async (req, res) => {
  const { d } = await staffDoc(req);
  res.setHeader("Cache-Control", "no-store");
  res.json({ ...docView(d, { patientName: (await showName(req)) ? patientName(d.patientId) : null }), verification: await verifyDocument(d) });
}));
/** Auxiliar creates a draft (receta, lab order, dispensing, lab fulfilment). */
staffSigningRouter.post("/documents", wrap(async (req, res) => {
  if (!(await sHolds(req, "preparar_documentos"))) return forbid(res, "No tienes permiso para preparar documentos.");
  res.status(201).json(docView(await createDraft(sOwner(req), sPreparer(req), req.body ?? {})));
}));
/** Auxiliar edits their draft. */
staffSigningRouter.put("/documents/:id", wrap(async (req, res) => {
  const { d, mine } = await staffDoc(req);
  if (!mine) return forbid(res);
  res.json(docView(await updateDraft(d, sPreparer(req), req.body ?? {})));
}));
/** Auxiliar sends a draft to a signer. */
staffSigningRouter.post("/documents/:id/submit", wrap(async (req, res) => {
  const { d, mine } = await staffDoc(req);
  if (!mine) return forbid(res);
  res.json(docView(await submitDraft(d, sPreparer(req), req.body?.assignedSigner)));
}));
/** Auxiliar discards a draft. */
staffSigningRouter.post("/documents/:id/discard", wrap(async (req, res) => {
  const { d, mine } = await staffDoc(req);
  if (!mine) return forbid(res);
  await discardDraft(d, sPreparer(req));
  res.json({ ok: true });
}));
/** Signer returns a pending document to its preparer. */
staffSigningRouter.post("/documents/:id/return", wrap(async (req, res) => {
  const { d, assigned } = await staffDoc(req);
  if (!assigned) return forbid(res);
  await returnToDraft(d, sPreparer(req));
  res.json({ ok: true });
}));
/** Signer context for a staff member who is a verified facility signer. */
const staffSignerCtx = (req: Request): SignerCtx => ({ actor: sActor(req), snapshot: staffSnapshot(req.staff!.user, req.staff!.membership), req, reauthFresh: staffReauthFresh(req) });
/** Staff signer signs documents (password re-prompt every time). */
staffSigningRouter.post("/documents/sign", wrap(async (req, res) => {
  const u = req.staff!.user;
  if (!(await confirmPasswordNow(req, res, { kind: "staff", userId: u.id, passwordHash: u.passwordHash }, "sign", { chainKey: sChain(req), actor: staffSnapshot(u, req.staff!.membership) }))) return;
  res.json(await signDocuments({ ...staffSignerCtx(req), reauthFresh: true }, req.body?.ids));
}));
/** Staff signer voids their own signature. */
staffSigningRouter.post("/documents/:id/void", wrap(async (req, res) => {
  const d = await docOf(sOwner(req), req.params.id);
  await voidSignature(staffSignerCtx(req), d, req.body?.reason);
  res.json({ ok: true });
}));
ready.use(staffSigningRouter);

// =================== admin ===================
export const adminSignersRouter = Router();
/** Auxiliar: signers of their entity. */
adminSignersRouter.get("/signers", wrap(async (req, res) => {
  const status = ["pendiente_verificacion", "verificado", "rechazado", "inactivo"].includes(String(req.query.status)) ? (String(req.query.status) as SignerRow["status"]) : "pendiente_verificacion";
  const rows = await repo().listSigners({ status });
  res.setHeader("Cache-Control", "no-store");
  res.json({ items: rows.map((s) => ({ ...signerView(s), ownerType: s.ownerType, ownerId: s.ownerId, ownerName: getFacility(s.ownerId)?.name ?? null })) });
}));
for (const [path, status, action] of [["verify", "verificado", "signers.verified"], ["reject", "rechazado", "signers.rejected"]] as const) {
  adminSignersRouter.post(`/signers/:id/${path}`, wrap(async (req, res) => {
    const s = await repo().getSigner(String(req.params.id).slice(0, 80));
    if (!s) return res.status(404).json({ error: "No encontrado.", code: "NOT_FOUND" });
    if (s.status !== "pendiente_verificacion") return res.status(409).json({ error: "Este firmante ya fue revisado.", code: "ALREADY_REVIEWED" });
    await repo().updateSigner(s.id, { status, verifiedAt: new Date(), verifiedById: req.auth!.sub });
    const actor = buildActorSnapshot({ userId: req.auth!.sub, role: "admin", name: "Administración DoctoresRD" });
    await audit.log({ chainKey: docChain(s), actor, action, object: `signer:${s.id}`, after: { status }, req });
    const text = status === "verificado" ? `DoctoresRD verificó a ${s.displayName} como firmante.` : `DoctoresRD no pudo verificar a ${s.displayName} como firmante. Revisa la credencial registrada.`;
    await notify({ recipientType: s.ownerType as "pharmacy" | "laboratory", recipientId: s.ownerId, type: "signing.signer_verified", payload: { text }, email: true });
    if (s.membershipId) await notify({ recipientType: "staff", recipientId: s.membershipId, type: "signing.signer_verified", payload: { text }, email: true });
    res.json({ ...signerView({ ...s, status }) });
  }));
}
