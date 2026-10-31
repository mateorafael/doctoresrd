import type { AuthPayload } from "../middleware/auth";

/**
 * Central authorization (Rule 2): the ONLY place that decides. Deny by default.
 * B1 knows only owner-level permissions over the owner's own entity; B2/B3 add
 * staff memberships and delegable permissions (read from Postgres per request).
 */
export type Actor = { kind: "doctor" | "facility"; id: string; role: AuthPayload["role"] };
export type Resource = { chainKey?: string };
export type Permission = "audit.view" | "audit.export" | "notifications.own" | "staff.manage" | "document.sign";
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
  if (actor.kind === "staff") return false; // B2: staff hold no delegable permissions yet (B3).
  switch (permission) {
    case "audit.view":
    case "audit.export":
      return resource.chainKey === ownChainKey(actor);
    case "notifications.own":
      return true;
    case "staff.manage":
      return resource.chainKey === ownChainKey(actor);
    case "document.sign":
      // Professionals sign their own documents; facilities need a verified signer (B4).
      return actor.kind === "doctor";
    default:
      return false;
  }
}
