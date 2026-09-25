-- Doctor-initiated cancellation: keep the booking row (status = cancelled),
-- free the slot, and allow the slot to be booked again.

-- DropIndex
DROP INDEX "bookings_slotId_key";

-- AlterTable
ALTER TABLE "bookings" ADD COLUMN "cancelledAt" TIMESTAMP(3);
ALTER TABLE "bookings" ADD COLUMN "cancellationReason" TEXT;

-- CreateIndex
CREATE INDEX "bookings_slotId_idx" ON "bookings"("slotId");
