-- Self-service password reset (all roles): a completed reset bumps the account's
-- session version so every older login token stops working (patients already had it).
ALTER TABLE "doctors" ADD COLUMN "sessionVersion" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "facilities" ADD COLUMN "sessionVersion" INTEGER NOT NULL DEFAULT 0;
