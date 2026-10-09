-- Admin "oculto" flag: hide a doctor from the public (search, profile, booking,
-- reviews) without deactivating the account. Additive, default false.
ALTER TABLE "doctors" ADD COLUMN "hiddenFromPublic" BOOLEAN NOT NULL DEFAULT false;
