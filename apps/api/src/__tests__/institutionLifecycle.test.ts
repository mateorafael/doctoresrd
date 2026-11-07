import assert from "node:assert/strict";
import { it, afterEach } from "node:test";
import { MemoryPermissionRepository, PrismaPermissionRepository } from "../auxiliares/permissions/store";
import { transitionAffiliation, grantAffiliationConsent, setInstitutionSuspended } from "../instituciones/lifecycle";
import { setInstDbForTests } from "../instituciones/db";
import { claimAccess } from "../instituciones/billingF5";

afterEach(() => setInstDbForTests(null));
const grant = (id: string) => ({ id, membershipId: "m1", permission: "ver_reportes", professionalIds: [], mode: "directo", expiresAt: null, grantedByType: "owner", grantedById: "d1", grantedAt: new Date(), revokedAt: null, revokedByType: null, revokedById: null, revokedReason: null });
it("simultaneous permission replacements leave exactly one live grant; revocation closes the whole set", async () => {
  const repo = new MemoryPermissionRepository();
  await Promise.all([repo.createGrant(grant("a")), repo.createGrant(grant("b")), repo.createGrant(grant("c"))]);
  assert.equal((await repo.listGrants(["m1"])).filter((g) => !g.revokedAt).length, 1);
  await repo.revokeGrants("m1", "ver_reportes", { revokedAt: new Date(), revokedByType: "owner", revokedById: "d1", revokedReason: "manual" });
  assert.equal((await repo.listGrants(["m1"])).filter((g) => !g.revokedAt).length, 0);
});
it("Postgres permission replacement holds the membership lock across revoke and insert", async () => {
  const steps: string[] = [];
  const tx = { $queryRaw: async () => { steps.push("lock"); }, staffPermissionGrant: { updateMany: async () => { steps.push("revoke"); }, create: async () => { steps.push("create"); throw new Error("insert failed"); } } };
  const repo = new PrismaPermissionRepository({ $transaction: async (fn: (t: unknown) => Promise<void>) => { steps.push("begin"); try { await fn(tx); steps.push("commit"); } catch (e) { steps.push("rollback"); throw e; } } } as never);
  await assert.rejects(repo.createGrant(grant("g")));
  assert.deepEqual(steps, ["begin", "lock", "revoke", "create", "rollback"]);
});
function fixture() {
  const affiliation = { id: "old", institutionId: "i1", doctorId: "d1", status: "activa", agendaAccess: "manage" };
  const grants = [{ id: "g1", institutionId: "i1", doctorId: "d1", instUserId: "u1", affiliationId: "old", revokedAt: null as Date | null }];
  const institution = { id: "i1", status: "aprobada" };
  const session = { revokedAt: null as Date | null };
  const steps: string[] = [];
  const db = {
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(db),
    $queryRaw: async () => { steps.push("lock"); return [{ id: affiliation.id }]; },
    instAffiliation: {
      updateMany: async ({ where, data }: any) => { if (!(where.status.in ?? [where.status]).includes(affiliation.status)) return { count: 0 }; Object.assign(affiliation, data); return { count: 1 }; },
      findUniqueOrThrow: async () => ({ ...affiliation }),
      findFirst: async () => affiliation.status === "activa" ? { ...affiliation } : null,
    },
    instClaimGrant: {
      updateMany: async ({ where, data }: any) => { for (const g of grants) if (!g.revokedAt && (!where.instUserId || where.instUserId === g.instUserId)) Object.assign(g, data); return { count: 1 }; },
      findFirst: async ({ where }: any) => grants.find((g) => !g.revokedAt && g.affiliationId === where.affiliationId) ?? null,
      create: async ({ data }: any) => { grants.push(data); return data; },
    },
    instUser: { findFirst: async () => ({ id: "u1" }), findMany: async () => [{ id: "u1" }] },
    instUserLegal: { findFirst: async () => ({ id: "legal" }) },
    instInstitution: {
      updateMany: async ({ where, data }: any) => { if (institution.status !== where.status) return { count: 0 }; Object.assign(institution, data); return { count: 1 }; },
      findUniqueOrThrow: async () => institution, findUnique: async () => institution,
    },
    instSession: { updateMany: async ({ data }: any) => { Object.assign(session, data); return { count: 1 }; } },
  };
  return { db, affiliation, grants, institution, session, steps };
}
it("ending affiliation revokes agenda and claim consent; a new affiliation does not revive old consent", async () => {
  const f = fixture(); setInstDbForTests(f.db as never);
  await transitionAffiliation("old", ["activa"], { status: "terminada" }, f.db as never);
  assert.equal(f.affiliation.agendaAccess, "none"); assert.ok(f.grants[0].revokedAt);
  f.affiliation.id = "new"; f.affiliation.status = "activa";
  f.grants[0].revokedAt = null; // A historical broken row still cannot attach itself to the new affiliation.
  assert.equal(await claimAccess("u1", "i1", "d1"), false);
  const g = await grantAffiliationConsent({ id: "g2", institutionId: "i1", doctorId: "d1", instUserId: "u1", termsVersion: "1.0", termsHash: "hash" }, f.db as never);
  assert.equal(g.affiliationId, "new"); assert.ok(f.grants[0].revokedAt);
  assert.equal(await claimAccess("u1", "i1", "d1"), true);
});
it("suspension is admin-only and invalidates sessions without resurrecting them on reactivation", async () => {
  const f = fixture();
  await assert.rejects(setInstitutionSuspended("i1", true, { id: "u1", role: "staff" }, f.db as never));
  await setInstitutionSuspended("i1", true, { id: "admin", role: "admin" }, f.db as never);
  assert.equal(f.institution.status, "suspendida"); assert.ok(f.session.revokedAt);
  await assert.rejects(setInstitutionSuspended("i1", true, { id: "admin", role: "admin" }, f.db as never));
  await setInstitutionSuspended("i1", false, { id: "admin", role: "admin" }, f.db as never);
  assert.equal(f.institution.status, "aprobada"); assert.ok(f.session.revokedAt);
});
