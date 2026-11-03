-- Padrón RNC de la DGII (DGII_RNC.zip) para validar RNC/cédula.
CREATE TABLE "dgii_rnc" (
  "rnc" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "commercialName" TEXT,
  "activity" TEXT,
  "status" TEXT,
  "regime" TEXT,
  "seenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "dgii_rnc_pkey" PRIMARY KEY ("rnc")
);
