-- AlterTable
ALTER TABLE "fact_encounters" ADD COLUMN     "confirmedAt" TIMESTAMP(3),
ADD COLUMN     "confirmedBy" TEXT;

-- CreateTable
CREATE TABLE "fact_charges" (
    "id" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "encounterId" TEXT NOT NULL,
    "lineId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "serviceId" TEXT,
    "description" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "mode" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "arsId" TEXT,
    "plan" TEXT,
    "tariffVersionId" TEXT,
    "unitCents" INTEGER NOT NULL,
    "tarifaCents" INTEGER NOT NULL,
    "coverageBp" INTEGER NOT NULL,
    "copayCents" INTEGER NOT NULL,
    "cubreArsCents" INTEGER NOT NULL,
    "pacientePagaCents" INTEGER NOT NULL,
    "requiresAuth" BOOLEAN NOT NULL,
    "manualReason" TEXT,
    "confirmedBy" TEXT NOT NULL,
    "confirmedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fact_charges_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "fact_charges_entityId_confirmedAt_idx" ON "fact_charges"("entityId", "confirmedAt");

-- CreateIndex
CREATE INDEX "fact_charges_encounterId_idx" ON "fact_charges"("encounterId");

-- CreateIndex
CREATE UNIQUE INDEX "fact_charges_lineId_key" ON "fact_charges"("lineId");


-- Inmutabilidad: los cargos confirmados no se editan ni se borran (correcciones con nota de crédito).
CREATE OR REPLACE FUNCTION fact_charges_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'fact_charges es inmutable';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER fact_charges_no_update_delete BEFORE UPDATE OR DELETE ON "fact_charges" FOR EACH ROW EXECUTE FUNCTION fact_charges_immutable();
