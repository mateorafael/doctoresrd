-- AlterTable
ALTER TABLE "fact_encounter_lines" ADD COLUMN     "manualCopayCents" INTEGER,
ADD COLUMN     "manualCoverageBp" INTEGER,
ADD COLUMN     "manualPriceCents" INTEGER,
ADD COLUMN     "manualReason" TEXT;

-- AlterTable
ALTER TABLE "fact_encounters" ADD COLUMN     "billAs" TEXT;

