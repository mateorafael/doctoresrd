-- AlterTable: Google Calendar OAuth fields (server-only refresh token)
ALTER TABLE "doctors" ADD COLUMN IF NOT EXISTS "googleCalendarRefreshToken" TEXT;
ALTER TABLE "doctors" ADD COLUMN IF NOT EXISTS "googleCalendarEmail" TEXT;
ALTER TABLE "doctors" ADD COLUMN IF NOT EXISTS "googleCalendarConnectedAt" TIMESTAMP(3);
