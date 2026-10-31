/** Auxiliares B2 staff repository against real Postgres (TEST_DATABASE_URL only). */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, describe, it } from "node:test";
import { PrismaClient } from "@prisma/client";
import { PrismaStaffRepository } from "../auxiliares/staff/store";

const DB_URL = process.env.TEST_DATABASE_URL;
const id = (p: string) => `${p}-${randomBytes(7).toString("hex")}`;

describe("B2 Postgres staff repository", { skip: !DB_URL && "TEST_DATABASE_URL not set" }, () => {
  const db = new PrismaClient({ datasources: { db: { url: DB_URL } } });
  const repo = new PrismaStaffRepository(db as never);
  after(() => db.$disconnect());

  it("round-trips users, memberships, tokens, sessions, acceptances and settings", async () => {
    const now = new Date();
    const uid = id("stu");
    await repo.createUser({ id: uid, title: "Lic.", firstNames: "Ana", lastNames: "Pérez", cedulaEnc: "enc", cedulaBidx: id("bidx"), email: `${uid}@example.test`, profession: null, passwordHash: null, sessionVersion: 1, totpSecretEnc: null, totpEnabledAt: null, totpLastStep: null, recoveryCodeHashes: [], photoEnc: null, activatedAt: null, lastLoginAt: null, createdAt: now });
    await repo.updateUser(uid, { totpLastStep: 123, recoveryCodeHashes: ["a", "b"] });
    const u = await repo.getUser(uid);
    assert.equal(u?.totpLastStep, 123);
    assert.deepEqual(u?.recoveryCodeHashes, ["a", "b"]);
    const mid = id("stm");
    await repo.createMembership({ id: mid, staffUserId: uid, ownerType: "doctor", ownerId: id("doc"), kind: "auxiliar", status: "invitado", professionalIds: [], template: "sin_permisos", invitedById: "doc-x", invitedAt: now, activatedAt: null, revokedAt: null, lastAccessAt: null });
    await assert.rejects(repo.createMembership({ ...(await repo.getMembership(mid))!, id: id("stm") } as never), "one membership per owner");
    await repo.createToken({ id: id("stt"), purpose: "invite", tokenHash: id("h"), staffUserId: uid, membershipId: mid, newEmail: null, expiresAt: new Date(now.getTime() + 1e6), usedAt: null, invalidatedAt: null, failedAttempts: 0, createdAt: now });
    assert.equal(await repo.countTokensSince(uid, "invite", new Date(now.getTime() - 1000), mid), 1);
    assert.equal(await repo.invalidateTokens(uid, "invite", mid), 1);
    const sid = id("sts");
    await repo.createSession({ id: sid, staffUserId: uid, membershipId: mid, sessionVersion: 1, reauthAt: null, ipHash: "x", userAgent: "ua", createdAt: now, lastSeenAt: now, revokedAt: null, revokedReason: null });
    assert.equal(await repo.revokeSessions(uid, "test"), 1);
    await repo.addAcceptance({ id: id("sla"), staffUserId: uid, document: "privacidad", version: "1", textHash: "t", ipHash: null, userAgent: null, acceptedAt: now });
    assert.equal((await repo.listAcceptances(uid)).length, 1);
    const key = `doctor:${id("doc")}`;
    await repo.upsertSettings({ ownerKey: key, ownerIsProfessional: true, requireTotp: true });
    await repo.upsertSettings({ ownerKey: key, ownerIsProfessional: true, requireTotp: false });
    assert.equal((await repo.getSettings(key))?.requireTotp, false);
  });
});
