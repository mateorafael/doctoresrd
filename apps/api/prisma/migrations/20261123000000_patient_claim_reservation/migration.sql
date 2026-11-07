ALTER TABLE patients ADD COLUMN "dependentHandoffAt" TIMESTAMP(3), ADD COLUMN "claimReservationHash" TEXT, ADD COLUMN "claimReservationCodeHash" TEXT, ADD COLUMN "claimReservationUntil" TIMESTAMP(3);
-- Existing login accounts are already claimed. From now on claimedAt is the sole status authority.
UPDATE patients SET "claimedAt" = "createdAt" WHERE "claimedAt" IS NULL AND length(trim(email)) > 0 AND length("passwordHash") > 0 AND "isDependent" = false;
