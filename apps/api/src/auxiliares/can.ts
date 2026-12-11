/**
 * Single authorization entry point for the Auxiliares/Instituciones modules:
 * can(actor, permission, resource) answers whether a doctor, facility, staff member
 * or institution user may perform an action on a given entity chain.
 */
import type { AuthPayload } from "../middleware/auth";
import { getPermission, NON_DELEGABLE } from "./permissions/registry";
import { holds } from "./permissions/service";
import { maySign, signerRefOf, type SignerPrincipal } from "./signing/signers";
import { instHolds, type InstActor } from "../instituciones/permissions";

/** B6: approvers are exactly the entity's live professional signers (same rule as signing). */
async function mayApprove(p: SignerPrincipal, res: Resource): Promise<boolean> {
  if (!res.chainKey) return false;
  const me = await signerRefOf(p);
  return !!me && me.chainKey === res.chainKey;
}

/**
 * Central authorization (Rule 2): the ONLY place that decides. Deny by default.
 * B1 knows only owner-level permissions over the owner's own entity; B2/B3 add
 * staff memberships and delegable permissions (read from Postgres per request).
 */
export type Actor = { kind: "doctor" | "facility"; id: string; role: AuthPayload["role"] };
type Resource = {
  chainKey?: string;
  professionalId?: string;
  /** document.sign: the document's assigned signer ref */
  signerRef?: string;
  /** B6: staff asks whether it may REQUEST this critical action (grant in "con_aprobacion" mode). */
  viaApproval?: boolean;
  /** B6 action.approve: the staff user who requested the action (never approves it). */
  requesterStaffUserId?: string;
};
type Permission = "audit.view" | "audit.export" | "notifications.own" | "staff.manage" | "document.sign" | "action.approve" | (string & {});
/** Staff (auxiliares) can NEVER sign (Rule 1); facilities only after B4 signer verification. */
export type StaffActor = { kind: "staff"; id: string; membershipId: string | null };

/** Builds an owner Actor from a verified JWT payload (null for patients/admins). */
export function actorFromAuth(auth: AuthPayload | undefined): Actor | null {
  if (!auth) return null;
  if (auth.role === "doctor") return { kind: "doctor", id: auth.sub, role: auth.role };
  if (auth.role === "pharmacy" || auth.role === "laboratory") return { kind: "facility", id: auth.sub, role: auth.role };
  return null;
}

/** The audit/permission chain key that belongs to an owner actor. */
export function ownChainKey(a: Actor): string {
  return `${a.kind}:${a.id}`;
}

/** Decides if the actor holds a permission on the resource (owners hold all on their own chain). */
export async function can(actor: Actor | StaffActor | InstActor | null, permission: Permission, resource: Resource = {}): Promise<boolean> {
  if (!actor) return false;
  // Instituciones: only inst.* permissions over their own institution chain; never clinical, never sign/approve.
  if (actor.kind === "institution") return instHolds(actor, permission, resource.chainKey);
  if (actor.kind === "staff") {
    // B4: a staff account signs ONLY as an admin-verified signer of a "firmante" membership,
    // and only the document assigned to it. Auxiliares never resolve to a signer.
    if (permission === "document.sign") return maySign(actor, resource);
    // B6: only a professional signer of the same entity approves, and never their own request.
    if (permission === "action.approve") return resource.requesterStaffUserId !== actor.id && mayApprove(actor, resource);
    // B3: staff hold ONLY registered, granted, live permissions of an active membership; the
    // NON_DELEGABLE actions and every owner-level permission are denied whatever was granted.
    if (NON_DELEGABLE.has(permission) || !actor.membershipId || !getPermission(permission)) return false;
    return holds(actor.membershipId, permission, resource);
  }
  if (getPermission(permission)) return resource.chainKey === ownChainKey(actor); // owners hold every delegable permission over their own entity
  switch (permission) {
    case "audit.view":
    case "audit.export":
      return resource.chainKey === ownChainKey(actor);
    case "notifications.own":
      return true;
    case "staff.manage":
      return resource.chainKey === ownChainKey(actor);
    case "action.approve":
      // B6: a doctor, or a facility owner who is a verified owner-signer.
      return mayApprove(actor, resource);
    case "document.sign":
      // Doctors sign their own documents; facility owners only as a verified owner-signer (B4).
      return maySign(actor, resource);
    default:
      return false;
  }
}
