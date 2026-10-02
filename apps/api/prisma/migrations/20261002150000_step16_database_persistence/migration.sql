-- Step 16: every store moves to Postgres (USE_FAKE_DATA=false).
--  * bookings keep their own doctor/location/time (slot or consultorio may be deleted later);
--    the bookings→slots and reviews→bookings foreign keys are dropped (history must survive).
--  * slots get doctorId; doctors get billing-private plan state, cached counters,
--    login IP hashes and the fake-calendar flag; consultorios/hours get a sort order.
--  * new tables: stripe_processed_keys, password_reset_tokens, media_assets (photos as bytea).
-- Existing rows (if any) are backfilled before the new columns become NOT NULL.

-- AlterEnum
ALTER TYPE "BookingStatus" ADD VALUE 'pending';

-- DropForeignKey
ALTER TABLE "bookings" DROP CONSTRAINT "bookings_slotId_fkey";

-- DropForeignKey
ALTER TABLE "reviews" DROP CONSTRAINT "reviews_bookingId_fkey";

-- DropIndex
DROP INDEX "payment_events_stripeEventId_key";

-- DropIndex
DROP INDEX "reviews_bookingId_key";

-- AlterTable
ALTER TABLE "bookings" ADD COLUMN     "doctorId" TEXT,
ADD COLUMN     "end" TIMESTAMP(3),
ADD COLUMN     "googleEventFake" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "googleEventId" TEXT,
ADD COLUMN     "locationId" TEXT,
ADD COLUMN     "start" TIMESTAMP(3);

UPDATE "bookings" b SET "doctorId" = l."doctorId", "locationId" = s."locationId", "start" = s."start", "end" = s."end"
FROM "slots" s JOIN "practice_locations" l ON l."id" = s."locationId"
WHERE s."id" = b."slotId";
-- Bookings whose slot can't be resolved can't be shown to anyone: drop them.
DELETE FROM "bookings" WHERE "doctorId" IS NULL;

ALTER TABLE "bookings" ALTER COLUMN "doctorId" SET NOT NULL,
ALTER COLUMN "locationId" SET NOT NULL,
ALTER COLUMN "start" SET NOT NULL,
ALTER COLUMN "end" SET NOT NULL;

-- AlterTable
ALTER TABLE "doctors" ADD COLUMN     "endedStripeSubscriptionId" TEXT,
ADD COLUMN     "googleCalendarFake" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "hasSubscriptionRecord" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "lastSubscriptionEventAt" DOUBLE PRECISION,
ADD COLUMN     "loginIpHashes" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "paymentFailedAt" TIMESTAMP(3),
ADD COLUMN     "ratingsAvg" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN     "ratingsCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "scheduleFullness" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN     "subscriptionCancelRequestedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "practice_locations" ADD COLUMN     "sortOrder" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "slots" ADD COLUMN     "doctorId" TEXT;
UPDATE "slots" s SET "doctorId" = l."doctorId" FROM "practice_locations" l WHERE l."id" = s."locationId";
ALTER TABLE "slots" ALTER COLUMN "doctorId" SET NOT NULL;

-- AlterTable
ALTER TABLE "weekly_hours" ADD COLUMN     "sortOrder" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "stripe_processed_keys" (
    "key" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stripe_processed_keys_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "password_reset_tokens" (
    "token" TEXT NOT NULL,
    "doctorId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_reset_tokens_pkey" PRIMARY KEY ("token")
);

-- CreateTable
CREATE TABLE "media_assets" (
    "id" TEXT NOT NULL,
    "doctorId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_assets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "password_reset_tokens_doctorId_idx" ON "password_reset_tokens"("doctorId");

-- CreateIndex
CREATE INDEX "media_assets_doctorId_kind_idx" ON "media_assets"("doctorId", "kind");

-- CreateIndex
CREATE INDEX "bookings_doctorId_start_idx" ON "bookings"("doctorId", "start");

-- CreateIndex
CREATE INDEX "payment_events_stripeEventId_idx" ON "payment_events"("stripeEventId");

-- CreateIndex
CREATE INDEX "reviews_bookingId_idx" ON "reviews"("bookingId");

-- CreateIndex
CREATE INDEX "slots_doctorId_start_idx" ON "slots"("doctorId", "start");

-- AddForeignKey
ALTER TABLE "slots" ADD CONSTRAINT "slots_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "doctors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "doctors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "doctors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "doctors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Reviews are tags + text (stars removed in item 23): the column defaults to 0,
-- which the original 1..5 check rejected. 0 = no stars.
ALTER TABLE "reviews" DROP CONSTRAINT IF EXISTS "reviews_stars_check";
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_stars_check" CHECK ("stars" >= 0 AND "stars" <= 5);
