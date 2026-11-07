-- Keep the newest open permission set, closing older duplicates before enforcing uniqueness.
WITH ranked AS (SELECT id, row_number() OVER (PARTITION BY "membershipId", permission ORDER BY "grantedAt" DESC, id DESC) AS n FROM staff_permission_grants WHERE "revokedAt" IS NULL)
UPDATE staff_permission_grants SET "revokedAt" = now(), "revokedByType" = 'system', "revokedById" = 'migration', "revokedReason" = 'replaced' WHERE id IN (SELECT id FROM ranked WHERE n > 1);
CREATE UNIQUE INDEX staff_permission_grants_one_open ON staff_permission_grants ("membershipId", permission) WHERE "revokedAt" IS NULL;
ALTER TABLE inst_claim_grants ADD COLUMN "affiliationId" TEXT;
-- Only provably current consent is attached; never guess an old grant belongs to a new affiliation.
UPDATE inst_claim_grants g SET "affiliationId" = a.id FROM inst_affiliations a
WHERE a."institutionId" = g."institutionId" AND a."doctorId" = g."doctorId" AND a.status = 'activa'
  AND g."revokedAt" IS NULL AND g."grantedAt" >= COALESCE(a."respondedAt", a."createdAt");
UPDATE inst_claim_grants SET "revokedAt" = now(), "revokedBy" = 'system:unbound-affiliation' WHERE "revokedAt" IS NULL AND "affiliationId" IS NULL;
UPDATE inst_affiliations SET "agendaAccess" = 'none' WHERE status <> 'activa' AND "agendaAccess" <> 'none';
