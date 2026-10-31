-- Auxiliares B4 rollback. WARNING: drops signers, documents and signatures.
DROP TABLE IF EXISTS "document_signatures";
DROP TABLE IF EXISTS "signable_documents";
DROP TABLE IF EXISTS "facility_signers";
DROP FUNCTION IF EXISTS drd_signature_guard();
DROP FUNCTION IF EXISTS drd_signable_guard();
ALTER TABLE "staff_entity_settings" DROP COLUMN IF EXISTS "signatureRequired";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261031300000_auxiliares_b4_signing';
