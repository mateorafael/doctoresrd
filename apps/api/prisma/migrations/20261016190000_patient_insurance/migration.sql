-- Seguro médico del paciente: hasta 2 pólizas (principal, secundario) en un arreglo JSON.
ALTER TABLE "patients" ADD COLUMN "insurances" JSONB NOT NULL DEFAULT '[]';
