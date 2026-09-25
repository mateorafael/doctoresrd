-- Doctors no longer enter a standalone city; a consultorio's city part is optional
-- (the address + map coordinates locate it). Additive only: relax NOT NULL, keep data.
ALTER TABLE "practice_locations" ALTER COLUMN "city" DROP NOT NULL;
