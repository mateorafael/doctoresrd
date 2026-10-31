-- Auxiliares B3: delegable permissions (grants + access requests). Additive only.

-- CreateTable
CREATE TABLE "staff_permission_grants" (
    "id" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "permission" TEXT NOT NULL,
    "professionalIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "mode" TEXT NOT NULL DEFAULT 'directo',
    "expiresAt" TIMESTAMP(3),
    "grantedByType" TEXT NOT NULL,
    "grantedById" TEXT NOT NULL,
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "revokedByType" TEXT,
    "revokedById" TEXT,
    "revokedReason" TEXT,

    CONSTRAINT "staff_permission_grants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_access_requests" (
    "id" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "permission" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pendiente',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "resolvedByType" TEXT,
    "resolvedById" TEXT,
    "grantId" TEXT,

    CONSTRAINT "staff_access_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "staff_permission_grants_membershipId_idx" ON "staff_permission_grants"("membershipId");

-- CreateIndex
CREATE INDEX "staff_permission_grants_revokedAt_expiresAt_idx" ON "staff_permission_grants"("revokedAt", "expiresAt");

-- CreateIndex
CREATE INDEX "staff_access_requests_membershipId_status_idx" ON "staff_access_requests"("membershipId", "status");

-- AddForeignKey
ALTER TABLE "staff_permission_grants" ADD CONSTRAINT "staff_permission_grants_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "staff_memberships"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_access_requests" ADD CONSTRAINT "staff_access_requests_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "staff_memberships"("id") ON DELETE CASCADE ON UPDATE CASCADE;

