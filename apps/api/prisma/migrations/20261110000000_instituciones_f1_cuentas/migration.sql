-- CreateTable
CREATE TABLE "inst_institutions" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "rnc" TEXT NOT NULL,
    "healthPermit" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "responsibleName" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pendiente',
    "reviewedAt" TIMESTAMP(3),
    "reviewedBy" TEXT,
    "termsVersion" TEXT NOT NULL,
    "termsHash" TEXT NOT NULL,
    "privacyVersion" TEXT NOT NULL,
    "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ipHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inst_institutions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inst_sites" (
    "id" TEXT NOT NULL,
    "institutionId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "phone" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inst_sites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inst_departments" (
    "id" TEXT NOT NULL,
    "institutionId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "specialtyIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inst_departments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inst_users" (
    "id" TEXT NOT NULL,
    "institutionId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "passwordHash" TEXT,
    "role" TEXT NOT NULL,
    "permissions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'activo',
    "sessionVersion" INTEGER NOT NULL DEFAULT 0,
    "lastLoginAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inst_users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inst_sessions" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sessionVersion" INTEGER NOT NULL,
    "reauthAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "inst_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "inst_institutions_rnc_key" ON "inst_institutions"("rnc");

-- CreateIndex
CREATE INDEX "inst_institutions_status_idx" ON "inst_institutions"("status");

-- CreateIndex
CREATE INDEX "inst_sites_institutionId_idx" ON "inst_sites"("institutionId");

-- CreateIndex
CREATE INDEX "inst_departments_institutionId_idx" ON "inst_departments"("institutionId");

-- CreateIndex
CREATE UNIQUE INDEX "inst_users_email_key" ON "inst_users"("email");

-- CreateIndex
CREATE INDEX "inst_users_institutionId_idx" ON "inst_users"("institutionId");

-- CreateIndex
CREATE INDEX "inst_sessions_userId_idx" ON "inst_sessions"("userId");

-- AddForeignKey
ALTER TABLE "inst_sites" ADD CONSTRAINT "inst_sites_institutionId_fkey" FOREIGN KEY ("institutionId") REFERENCES "inst_institutions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inst_departments" ADD CONSTRAINT "inst_departments_institutionId_fkey" FOREIGN KEY ("institutionId") REFERENCES "inst_institutions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inst_users" ADD CONSTRAINT "inst_users_institutionId_fkey" FOREIGN KEY ("institutionId") REFERENCES "inst_institutions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

