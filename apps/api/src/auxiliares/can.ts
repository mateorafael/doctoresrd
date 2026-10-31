import type { AuthPayload } from "../middleware/auth";
import { getPermission, NON_DELEGABLE } from "./permissions/registry";
import { holds } from "./permissions/service";
import { maySign } from "./signing/signers";

/**
 * Central authorization (Rule 2): the ONLY place that decides. Deny by default.
 * B1 knows only owner-level permissions over the owner's own entity; B2/B3 add
 * staff memberships and delegable permissions (read from Postgres per request).
 */
export type Actor = { kind: "doctor" | "facility"; id: string; role: AuthPayload["role"] };
export type Resource = { chainKey?: string; professionalId?: string; /** document.sign: the document's assigned signer ref */ signerRef?: string };
export type Permission = "audit.view" | "audit.export" | "notifications.own" | "staff.manage" | "document.sign" | (string & {});
/** Staff (auxiliares) can NEVER sign (Rule 1); facilities only after B4 signer verification. */
export type StaffActor = { kind: "staff"; id: string; membershipId: string | null };

export function actorFromAuth(auth: AuthPayload | undefined): Actor | null {
  if (!auth) return null;
  if (auth.role === "doctor") return { kind: "doctor", id: auth.sub, role: auth.role };
  if (auth.role === "pharmacy" || auth.role === "laboratory") return { kind: "facility", id: auth.sub, role: auth.role };
  return null;
}

export function ownChainKey(a: Actor): string {
  return `${a.kind}:${a.id}`;
}

export async function can(actor: Actor | StaffActor | null, permission: Permission, resource: Resource = {}): Promise<boolean> {
  if (!actor) return false;
  if (actor.kind === "staff") {
    // B4: a staff account signs ONLY as an admin-verified signer of a "firmante" membership,
    // and only the document assigned to it. Auxiliares never resolve to a signer.
    if (permission === "document.sign") return maySign(actor, resource);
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
    case "document.sign":
      // Doctors sign their own documents; facility owners only as a verified owner-signer (B4).
      return maySign(actor, resource);
    default:
      return false;
  }
}
