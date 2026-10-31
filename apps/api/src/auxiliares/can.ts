import type { AuthPayload } from "../middleware/auth";

/**
 * Central authorization (Rule 2): the ONLY place that decides. Deny by default.
 * B1 knows only owner-level permissions over the owner's own entity; B2/B3 add
 * staff memberships and delegable permissions (read from Postgres per request).
 */
export type Actor = { kind: "doctor" | "facility"; id: string; role: AuthPayload["role"] };
export type Resource = { chainKey?: string };
export type Permission = "audit.view" | "audit.export" | "notifications.own";

export function actorFromAuth(auth: AuthPayload | undefined): Actor | null {
  if (!auth) return null;
  if (auth.role === "doctor") return { kind: "doctor", id: auth.sub, role: auth.role };
  if (auth.role === "pharmacy" || auth.role === "laboratory") return { kind: "facility", id: auth.sub, role: auth.role };
  return null;
}

export function ownChainKey(a: Actor): string {
  return `${a.kind}:${a.id}`;
}

export async function can(actor: Actor | null, permission: Permission, resource: Resource = {}): Promise<boolean> {
  if (!actor) return false;
  switch (permission) {
    case "audit.view":
    case "audit.export":
      return resource.chainKey === ownChainKey(actor);
    case "notifications.own":
      return true;
    default:
      return false;
  }
}
