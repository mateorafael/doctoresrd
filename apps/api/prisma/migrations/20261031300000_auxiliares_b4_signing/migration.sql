-- Auxiliares B4: signing (facility signers, signable documents, signatures). Additive only.

ALTER TABLE "staff_entity_settings" ADD COLUMN "signatureRequired" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "facility_signers" (
    "id" TEXT NOT NULL,
    "ownerType" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "membershipId" TEXT,
    "displayName" TEXT NOT NULL,
    "credentialLabel" TEXT NOT NULL,
    "credentialNumber" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pendiente_verificacion',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdByType" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "verifiedAt" TIMESTAMP(3),
    "verifiedById" TEXT,
    "deactivatedAt" TIMESTAMP(3),

    CONSTRAINT "facility_signers_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "signable_documents" (
    "id" TEXT NOT NULL,
    "docType" TEXT NOT NULL,
    "schemaVersion" INTEGER NOT NULL,
    "ownerType" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'borrador',
    "content" JSONB NOT NULL,
    "assignedSigner" TEXT,
    "preparedByType" TEXT NOT NULL,
    "preparedById" TEXT NOT NULL,
    "preparedMembershipId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "submittedAt" TIMESTAMP(3),
    "signedAt" TIMESTAMP(3),
    "materializedEntryId" TEXT,

    CONSTRAINT "signable_documents_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "document_signatures" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "docType" TEXT NOT NULL,
    "schemaVersion" INTEGER NOT NULL,
    "signerRef" TEXT NOT NULL,
    "signerName" TEXT NOT NULL,
    "credentialLabel" TEXT NOT NULL,
    "credentialNumber" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "signedContent" JSONB NOT NULL,
    "signedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ipHash" TEXT,
    "batchId" TEXT,
    "voidedAt" TIMESTAMP(3),
    "voidReason" TEXT,
    "voidedByRef" TEXT,

    CONSTRAINT "document_signatures_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "facility_signers_ownerType_ownerId_idx" ON "facility_signers"("ownerType", "ownerId");
CREATE INDEX "signable_documents_ownerType_ownerId_status_idx" ON "signable_documents"("ownerType", "ownerId", "status");
CREATE INDEX "document_signatures_documentId_idx" ON "document_signatures"("documentId");

-- Signed content is frozen; documents are never deleted.
CREATE OR REPLACE FUNCTION drd_signable_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Only the admin full-user purge (transaction-local flag, same as the other append-only tables).
    IF current_setting('app.user_purge', true) = 'on' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'signable_documents: delete not allowed';
  END IF;
  IF OLD."status" = 'firmado' AND (
       NEW."content" IS DISTINCT FROM OLD."content" OR NEW."docType" IS DISTINCT FROM OLD."docType"
    OR NEW."schemaVersion" IS DISTINCT FROM OLD."schemaVersion" OR NEW."patientId" IS DISTINCT FROM OLD."patientId"
    OR NEW."ownerType" IS DISTINCT FROM OLD."ownerType" OR NEW."ownerId" IS DISTINCT FROM OLD."ownerId"
    OR NEW."status" NOT IN ('firmado', 'borrador')) THEN
    RAISE EXCEPTION 'signable_documents: signed content is immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "signable_documents_guard" BEFORE UPDATE OR DELETE ON "signable_documents"
  FOR EACH ROW EXECUTE FUNCTION drd_signable_guard();

-- Signatures are append-only: one void update (voidedAt from NULL), nothing else.
CREATE OR REPLACE FUNCTION drd_signature_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_setting('app.user_purge', true) = 'on' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'document_signatures: delete not allowed';
  END IF;
  IF OLD."voidedAt" IS NOT NULL OR NEW."voidedAt" IS NULL
    OR (to_jsonb(NEW) - 'voidedAt' - 'voidReason' - 'voidedByRef') IS DISTINCT FROM (to_jsonb(OLD) - 'voidedAt' - 'voidReason' - 'voidedByRef') THEN
    RAISE EXCEPTION 'document_signatures: append-only (only one void allowed)';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "document_signatures_guard" BEFORE UPDATE OR DELETE ON "document_signatures"
  FOR EACH ROW EXECUTE FUNCTION drd_signature_guard();

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'drd_app') THEN
    -- DELETE only for the admin full-user purge (documents/signatures: trigger-gated).
    GRANT SELECT, INSERT, UPDATE, DELETE ON "facility_signers", "signable_documents", "document_signatures" TO drd_app;
  END IF;
END $$;
