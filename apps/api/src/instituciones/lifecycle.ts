/** Durable institutional transitions; permissions cannot outlive their relationship. */
import type { Prisma, PrismaClient } from "@prisma/client";
import { instDb } from "./db";
import { InstError, notFound } from "./common";

/** Changes an affiliation's status only if it is in one of the from states. */
export async function transitionAffiliation(id: string, from: string[], data: Prisma.InstAffiliationUpdateManyMutationInput, db: PrismaClient = instDb()) {
  return db.$transaction(async (tx) => {
    const status = typeof data.status === "string" ? data.status : data.status?.set;
    const ending = status === "terminada" || status === "rechazada";
    const n = await tx.instAffiliation.updateMany({ where: { id, status: { in: from } }, data: { ...data, ...(ending ? { agendaAccess: "none" } : {}) } });
    if (!n.count) throw new InstError(409, "INVALID_STATE", "La afiliación ya no está en ese estado.");
    const row = await tx.instAffiliation.findUniqueOrThrow({ where: { id } });
    if (ending) await tx.instClaimGrant.updateMany({ where: { institutionId: row.institutionId, doctorId: row.doctorId, revokedAt: null },
      data: { revokedAt: new Date(), revokedBy: "system:affiliation-ended" } });
    return row;
  });
}

/** Records the doctor's claim authorization for an affiliation. */
export async function grantAffiliationConsent(data: Prisma.InstClaimGrantUncheckedCreateInput, db: PrismaClient = instDb()) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM inst_affiliations WHERE "institutionId" = ${data.institutionId} AND "doctorId" = ${data.doctorId} AND status = 'activa' FOR UPDATE`;
    const affiliation = await tx.instAffiliation.findFirst({ where: { institutionId: data.institutionId, doctorId: data.doctorId, status: "activa" } });
    if (!affiliation) throw new InstError(409, "INVALID_STATE", "La afiliación ya no está activa.");
    const where = { institutionId: data.institutionId, doctorId: data.doctorId, instUserId: data.instUserId, revokedAt: null };
    const existing = await tx.instClaimGrant.findFirst({ where: { ...where, affiliationId: affiliation.id } });
    if (existing) return existing;
    await tx.instClaimGrant.updateMany({ where, data: { revokedAt: new Date(), revokedBy: "system:affiliation-replaced" } });
    return tx.instClaimGrant.create({ data: { ...data, affiliationId: affiliation.id } });
  });
}

/** Suspends or reactivates an institution (audited). */
export async function setInstitutionSuspended(id: string, suspended: boolean, actor: { id: string; role: string }, db: PrismaClient = instDb()) {
  if (actor.role !== "admin") throw new InstError(403, "FORBIDDEN", "Acceso no autorizado.");
  return db.$transaction(async (tx) => {
    const from = suspended ? "aprobada" : "suspendida";
    const status = suspended ? "suspendida" : "aprobada";
    const n = await tx.instInstitution.updateMany({ where: { id, status: from }, data: { status, reviewedBy: actor.id, reviewedAt: new Date() } });
    if (!n.count) {
      if (!(await tx.instInstitution.findUnique({ where: { id } }))) throw notFound();
      throw new InstError(409, "INVALID_STATE", "La institución ya no está en ese estado.");
    }
    const users = await tx.instUser.findMany({ where: { institutionId: id }, select: { id: true } });
    // Reactivation must not resurrect sessions that predate the suspension.
    await tx.instSession.updateMany({ where: { userId: { in: users.map((u) => u.id) }, revokedAt: null }, data: { revokedAt: new Date() } });
    return tx.instInstitution.findUniqueOrThrow({ where: { id } });
  });
}
