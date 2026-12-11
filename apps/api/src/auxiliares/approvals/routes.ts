/**
 * Auxiliares B6 — approval queue routes.
 *  - ownerApprovalsRouter (bearer, under /auxiliares): /approvals, /approvals/:id/approve|reject
 *  - staff (portal "ready": drd_staff cookie + CSRF): /approvals (firmantes), /my-action-requests
 * Approve requires the password in the same request (login/earlier reauth never count) and the payloadHash shown.
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import { actorFromAuth, can, ownChainKey, type Actor } from "../can";
import { confirmPasswordNow, ownerReauthFresh } from "../reauth";
import { PermError, REAUTH_MS } from "../permissions/service";
import { chainKeyOf, staffSnapshot } from "../staff/service";
import { ready } from "../staff/portal";
import { signerRefOf } from "../signing/signers";
import "./permissionActions";
import { approveAction, listForEntity, listForRequester, rejectAction, type Approver } from "./service";

/** Wraps an async handler so rejected promises reach Express' error handler. */
const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => {
  fn(req, res).catch((e) => (e instanceof PermError ? res.status(e.status).json({ error: e.message, code: e.code }) : next(e)));
};
/** 403 for anyone who is not a signing professional. */
const forbid = (res: Response) => res.status(403).json({ error: "Solo un profesional firmante puede ver y aprobar estas solicitudes.", code: "FORBIDDEN" });

// ---------- owner ----------
export const ownerApprovalsRouter = Router();
/** Resolves the logged-in professional (doctor/pharmacy/lab owner) as approver, or answers 403. */
async function ownerApprover(req: Request, res: Response): Promise<Approver | null> {
  const a = actorFromAuth(req.auth);
  if (!a || !(await can(a, "action.approve", { chainKey: ownChainKey(a) }))) return void forbid(res), null;
  const { snapshotFor } = await import("../routes");
  const ref = (await signerRefOf(a))?.ref ?? `${a.kind}:${a.id}`;
  return { principal: a, snapshot: snapshotFor(a), ref, reauthFresh: ownerReauthFresh(req, a), req };
}
/** Owner reference ({ type, id }) of a professional actor. */
const ownerOf = (a: Actor) => ({ t: a.kind === "doctor" ? "doctor" : a.role, id: a.id });
/** Professional: pending (or all) action requests from their auxiliares. */
ownerApprovalsRouter.get("/approvals", wrap(async (req, res) => {
  const ap = await ownerApprover(req, res);
  if (!ap) return;
  const o = ownerOf(ap.principal as Actor);
  res.json({ items: await listForEntity(o.t, o.id, req.query.all !== "1") });
}));
/** Professional approves a request; requires a fresh password re-prompt (X-DRD-Reauth). */
ownerApprovalsRouter.post("/approvals/:id/approve", wrap(async (req, res) => {
  const ap = await ownerApprover(req, res);
  if (!ap) return;
  const a = ap.principal as Actor;
  if (!(await confirmPasswordNow(req, res, { kind: "owner", actor: a }, "approve", { chainKey: ownChainKey(a), actor: ap.snapshot }))) return;
  res.json({ ok: true, ...(await approveAction({ ...ap, reauthFresh: true }, req.params.id, req.body?.payloadHash)) });
}));
/** Professional rejects a request (the requester is notified). */
ownerApprovalsRouter.post("/approvals/:id/reject", wrap(async (req, res) => {
  const ap = await ownerApprover(req, res);
  if (ap) res.json({ ok: true, ...(await rejectAction(ap, req.params.id)) });
}));

// ---------- staff portal ----------
const staffRouter = Router();
/** Resolves a staff supervisor (auxiliar with approval rights) as approver, or answers 403. */
async function staffApprover(req: Request, res: Response): Promise<Approver | null> {
  const { user, membership: m, session } = req.staff!;
  const principal = { kind: "staff" as const, id: user.id, membershipId: m!.id };
  if (!(await can(principal, "action.approve", { chainKey: chainKeyOf(m!.ownerType, m!.ownerId) }))) return void forbid(res), null;
  const ref = (await signerRefOf(principal))!.ref;
  const fresh = !!session.reauthAt && Date.now() - new Date(session.reauthAt).getTime() <= REAUTH_MS;
  return { principal, snapshot: staffSnapshot(user, m!), ref, reauthFresh: fresh, req };
}
/** Staff supervisor: requests waiting for their approval. */
staffRouter.get("/approvals", wrap(async (req, res) => {
  const ap = await staffApprover(req, res);
  if (!ap) return;
  const m = req.staff!.membership!;
  const items = (await listForEntity(m.ownerType, m.ownerId, req.query.all !== "1")).map((x) => ({ ...x, mine: x.requesterMembershipId === m.id }));
  res.json({ items });
}));
/** Staff supervisor approves; always re-prompts for the password (a login is not a fresh confirmation). */
staffRouter.post("/approvals/:id/approve", wrap(async (req, res) => {
  const ap = await staffApprover(req, res);
  if (!ap) return;
  const { user, membership: m } = req.staff!;
  if (!(await confirmPasswordNow(req, res, { kind: "staff", userId: user.id, passwordHash: user.passwordHash }, "approve", { chainKey: chainKeyOf(m!.ownerType, m!.ownerId), actor: ap.snapshot }))) return;
  res.json({ ok: true, ...(await approveAction({ ...ap, reauthFresh: true }, req.params.id, req.body?.payloadHash)) });
}));
/** Staff supervisor rejects a request. */
staffRouter.post("/approvals/:id/reject", wrap(async (req, res) => {
  const ap = await staffApprover(req, res);
  if (ap) res.json({ ok: true, ...(await rejectAction(ap, req.params.id)) });
}));
/** Auxiliar: the action requests they sent and their status. */
staffRouter.get("/my-action-requests", wrap(async (req, res) => {
  res.json({ items: await listForRequester(req.staff!.membership!.id) });
}));
ready.use(staffRouter);
