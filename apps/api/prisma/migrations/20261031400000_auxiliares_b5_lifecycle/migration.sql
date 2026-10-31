-- Auxiliares B5: account deactivation and retention anonymization markers.
ALTER TABLE "staff_users" ADD COLUMN "deactivatedAt" TIMESTAMP(3), ADD COLUMN "anonymizedAt" TIMESTAMP(3);
