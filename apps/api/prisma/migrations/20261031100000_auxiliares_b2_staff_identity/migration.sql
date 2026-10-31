-- CreateTable
CREATE TABLE "staff_users" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "firstNames" TEXT NOT NULL,
    "lastNames" TEXT NOT NULL,
    "cedulaEnc" TEXT NOT NULL,
    "cedulaBidx" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "profession" TEXT,
    "passwordHash" TEXT,
    "sessionVersion" INTEGER NOT NULL DEFAULT 0,
    "totpSecretEnc" TEXT,
    "totpEnabledAt" TIMESTAMP(3),
    "totpLastStep" INTEGER,
    "recoveryCodeHashes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "photoEnc" TEXT,
    "activatedAt" TIMESTAMP(3),
    "lastLoginAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "staff_users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_memberships" (
    "id" TEXT NOT NULL,
    "staffUserId" TEXT NOT NULL,
    "ownerType" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'auxiliar',
    "status" TEXT NOT NULL DEFAULT 'invitado',
    "professionalIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "template" TEXT NOT NULL DEFAULT 'sin_permisos',
    "invitedById" TEXT NOT NULL,
    "invitedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "activatedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "lastAccessAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "staff_memberships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_tokens" (
    "id" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "staffUserId" TEXT NOT NULL,
    "membershipId" TEXT,
    "newEmail" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "invalidatedAt" TIMESTAMP(3),
    "failedAttempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_sessions" (
    "id" TEXT NOT NULL,
    "staffUserId" TEXT NOT NULL,
    "membershipId" TEXT,
    "sessionVersion" INTEGER NOT NULL,
    "reauthAt" TIMESTAMP(3),
    "ipHash" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "revokedReason" TEXT,

    CONSTRAINT "staff_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_legal_acceptances" (
    "id" TEXT NOT NULL,
    "staffUserId" TEXT NOT NULL,
    "document" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "textHash" TEXT NOT NULL,
    "ipHash" TEXT,
    "userAgent" TEXT,
    "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_legal_acceptances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_entity_settings" (
    "ownerKey" TEXT NOT NULL,
    "ownerIsProfessional" BOOLEAN,
    "requireTotp" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "staff_entity_settings_pkey" PRIMARY KEY ("ownerKey")
);

-- CreateIndex
CREATE UNIQUE INDEX "staff_users_cedulaBidx_key" ON "staff_users"("cedulaBidx");

-- CreateIndex
CREATE UNIQUE INDEX "staff_users_email_key" ON "staff_users"("email");

-- CreateIndex
CREATE INDEX "staff_memberships_ownerType_ownerId_idx" ON "staff_memberships"("ownerType", "ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "staff_memberships_staffUserId_ownerType_ownerId_key" ON "staff_memberships"("staffUserId", "ownerType", "ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "staff_tokens_tokenHash_key" ON "staff_tokens"("tokenHash");

-- CreateIndex
CREATE INDEX "staff_tokens_staffUserId_purpose_idx" ON "staff_tokens"("staffUserId", "purpose");

-- CreateIndex
CREATE INDEX "staff_sessions_staffUserId_idx" ON "staff_sessions"("staffUserId");

-- CreateIndex
CREATE INDEX "staff_legal_acceptances_staffUserId_document_idx" ON "staff_legal_acceptances"("staffUserId", "document");

-- AddForeignKey
ALTER TABLE "staff_memberships" ADD CONSTRAINT "staff_memberships_staffUserId_fkey" FOREIGN KEY ("staffUserId") REFERENCES "staff_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- drd_app: legal acceptances are evidence (no UPDATE/DELETE); everything else read/write.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'drd_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "staff_users", "staff_memberships", "staff_tokens", "staff_sessions", "staff_entity_settings" TO drd_app;
    REVOKE ALL ON "staff_legal_acceptances" FROM drd_app;
    GRANT SELECT, INSERT ON "staff_legal_acceptances" TO drd_app;
  END IF;
END $$;
