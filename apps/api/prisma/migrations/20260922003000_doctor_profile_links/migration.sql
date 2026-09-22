-- AlterTable
ALTER TABLE "doctors" ADD COLUMN IF NOT EXISTS "websiteUrl" TEXT;
ALTER TABLE "doctors" ADD COLUMN IF NOT EXISTS "publicationsUrl" TEXT;
ALTER TABLE "doctors" ADD COLUMN IF NOT EXISTS "instagramUrl" TEXT;
