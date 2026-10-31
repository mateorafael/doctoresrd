/** Auxiliares B3 permission repository against real Postgres (TEST_DATABASE_URL only). */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, describe, it } from "node:test";
import { PrismaClient } from "@prisma/client";
import { PrismaStaffRepository } from "../auxiliares/staff/store";
import { PrismaPermissionRepository } from "../auxiliares/permissions/store";

const DB_URL = process.env.TEST_DATABASE_URL;
const id = (p: string) => `${p}-${randomBytes(7).toString("hex")}`;

describe("B3 Postgres permission repository", { skip: !DB_URL && "TEST_DATABASE_URL not set" }, () => {
  const db = new PrismaClient({ datasources: { db: { url: DB_URL } } });
  const staff = new PrismaStaffRepository(db as never);
  const repo = new PrismaPermissionRepository(db as never);
  after(() => db.$disconnect());

  it("round-trips grants (scope, expiry, revoke) and access requests; cascades with membership", async () => {
    const now = new Date();
    const uid = id("stu");
    await staff.createUser({ id: uid, title: "Lic.", firstNames: "Ana", lastNames: "Pérez", cedulaEnc: "enc", cedulaBidx: id("bidx"), email: `${uid}@example.test`, profession: null, passwordHash: null, sessionVersion: 1, totpSecretEnc: null, totpEnabledAt: null, totpLastStep: null, recoveryCodeHashes: [], photoEnc: null, activatedAt: null, lastLoginAt: null, createdAt: now } as never);
    const mid = id("stm");
    await staff.createMembership({ id: mid, staffUserId: uid, ownerType: "doctor", ownerId: id("doc"), kind: "auxiliar", status: "activo", professionalIds: [], template: "sin_permisos", invitedById: "doc-x", invitedAt: now, activatedAt: now, revokedAt: null, lastAccessAt: null });
    const gid = id("spg");
    const past = new Date(now.getTime() - 1000);
    await repo.createGrant({ id: gid, membershipId: mid, permission: "ver_reportes", professionalIds: ["doc-x"], mode: "directo", expiresAt: past, grantedByType: "owner", grantedById: "doc-x", grantedAt: now, revokedAt: null, revokedByType: null, revokedById: null, revokedReason: null } as never);
    const g = (await repo.listGrants([mid]))[0]!;
    assert.deepEqual(g.professionalIds, ["doc-x"]);
    assert.ok((await repo.dueExpired(now, 100)).some((x) => x.id === gid));
    await repo.updateGrant(gid, { revokedAt: now, revokedByType: "system", revokedById: "system", revokedReason: "expired" } as never);
    assert.ok(!(await repo.dueExpired(now, 100)).some((x) => x.id === gid));
    const rid = id("sar");
    await repo.createRequest({ id: rid, membershipId: mid, permission: "ver_reportes", reason: "motivo", status: "pendiente", createdAt: now, resolvedAt: null, resolvedByType: null, resolvedById: null, grantId: null } as never);
    await repo.updateRequest(rid, { status: "aprobada", resolvedAt: now } as never);
    assert.equal((await repo.getRequest(rid))?.status, "aprobada");
    await db.staffUser.delete({ where: { id: uid } });
    assert.equal((await repo.listGrants([mid])).length, 0);
    assert.equal((await repo.listRequests([mid])).length, 0);
  });
});
