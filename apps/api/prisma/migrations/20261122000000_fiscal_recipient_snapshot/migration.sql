ALTER TABLE fact_fiscal_docs ADD COLUMN "buyerEmail" TEXT;
-- A historical address is unknowable: do not backfill from the current patient profile.
CREATE FUNCTION fiscal_buyer_email_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."issuedAt" IS NOT NULL AND NEW."buyerEmail" IS DISTINCT FROM OLD."buyerEmail" THEN
    RAISE EXCEPTION 'issuance email is immutable';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fiscal_buyer_email_immutable BEFORE UPDATE ON fact_fiscal_docs FOR EACH ROW EXECUTE FUNCTION fiscal_buyer_email_immutable();
