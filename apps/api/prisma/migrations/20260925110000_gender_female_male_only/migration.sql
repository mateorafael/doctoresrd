-- Gender is only female or male. Drop the "other" enum value; existing
-- 'other' rows become NULL (not specified) instead of failing the migration.

-- AlterTable: gender becomes optional
ALTER TABLE "doctors" ALTER COLUMN "gender" DROP NOT NULL;

-- Map legacy 'other' values to unset
UPDATE "doctors" SET "gender" = NULL WHERE "gender" = 'other';

-- AlterEnum: recreate "Gender" without 'other'
ALTER TYPE "Gender" RENAME TO "Gender_old";
CREATE TYPE "Gender" AS ENUM ('female', 'male');
ALTER TABLE "doctors" ALTER COLUMN "gender" TYPE "Gender" USING ("gender"::text::"Gender");
DROP TYPE "Gender_old";
