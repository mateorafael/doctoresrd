/**
 * Auxiliares B4 — who may sign (used by can("document.sign")). Signer refs:
 *   "doctor:<id>"  the doctor themself (doctors always sign their own documents);
 *   "signer:<id>"  a FacilitySigner row (admin-verified) of a pharmacy / laboratory:
 *                  membershipId = a staff "firmante" membership, or null = the owner account
 *                  (only when the owner declared ownerIsProfessional).
 * Auxiliares (kind "auxiliar") never resolve to a signer.
 */
import { getStaffRepository } from "../staff/store";
import { getSigningRepository, type SignerRow } from "./store";

/** Who a signer is: the owner professional or a team membership. */
export type SignerPrincipal =
  | { kind: "doctor"; id: string }
  | { kind: "facility"; id: string; role: string }
  | { kind: "staff"; id: string; membershipId: string | null };

/** Map key for an owner entity. */
const ownerKey = (t: string, id: string) => `${t}:${id}`;
/** Audit chain key for an owner (doctor chain or facility chain). */
const chainOf = (t: string, id: string) => (t === "doctor" ? `doctor:${id}` : `facility:${id}`);

/** A verified, live signer row (and, for staff, an active "firmante" membership). */
export async function liveSigner(id: string): Promise<SignerRow | null> {
  const s = await getSigningRepository().getSigner(id);
  if (!s || s.status !== "verificado") return null;
  if (s.membershipId) {
    const m = await getStaffRepository().getMembership(s.membershipId);
    if (!m || m.status !== "activo" || m.kind !== "firmante" || m.ownerType !== s.ownerType || m.ownerId !== s.ownerId) return null;
  } else {
    const st = await getStaffRepository().getSettings(ownerKey(s.ownerType, s.ownerId));
    if (st?.ownerIsProfessional !== true) return null;
  }
  return s;
}

/** The signer ref this principal signs as, or null (cannot sign). */
export async function signerRefOf(p: SignerPrincipal): Promise<{ ref: string; chainKey: string; signer: SignerRow | null } | null> {
  if (p.kind === "doctor") return { ref: `doctor:${p.id}`, chainKey: `doctor:${p.id}`, signer: null };
  const repo = getSigningRepository();
  let rows: SignerRow[];
  if (p.kind === "facility") rows = (await repo.listSigners({ ownerType: p.role, ownerId: p.id, status: "verificado" })).filter((s) => !s.membershipId);
  else {
    if (!p.membershipId) return null;
    rows = await repo.listSigners({ membershipId: p.membershipId, status: "verificado" });
  }
  for (const r of rows) {
    const live = await liveSigner(r.id);
    if (live) return { ref: `signer:${live.id}`, chainKey: chainOf(live.ownerType, live.ownerId), signer: live };
  }
  return null;
}

/** document.sign: only the signer the document is assigned to, within its own entity. */
export async function maySign(p: SignerPrincipal, res: { chainKey?: string; signerRef?: string }): Promise<boolean> {
  if (!res.chainKey || !res.signerRef) return false;
  const me = await signerRefOf(p);
  return !!me && me.ref === res.signerRef && me.chainKey === res.chainKey;
}
