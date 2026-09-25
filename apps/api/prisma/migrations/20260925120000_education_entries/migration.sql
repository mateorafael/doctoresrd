-- Formación becomes an ordered list of structured entries:
--   [{ "institution": "...", "title": "...", "startYear": 2000, "endYear": 2006 }, ...]
-- Legacy TEXT[] values ("MD UASD", "Fellowship Mount Sinai", ...) are kept in
-- order, each as the institution of one entry, so nothing is lost.

-- AlterTable: add the JSON column next to the legacy array
ALTER TABLE "doctors" ADD COLUMN "education_entries" JSONB NOT NULL DEFAULT '[]';

-- Migrate legacy text entries (skip blanks, keep order)
UPDATE "doctors" d
SET "education_entries" = COALESCE(
  (
    SELECT jsonb_agg(jsonb_build_object('institution', btrim(t.entry)) ORDER BY t.ord)
    FROM unnest(d."education") WITH ORDINALITY AS t(entry, ord)
    WHERE btrim(t.entry) <> ''
  ),
  '[]'::jsonb
)
WHERE d."education" IS NOT NULL AND cardinality(d."education") > 0;

-- Swap columns
ALTER TABLE "doctors" DROP COLUMN "education";
ALTER TABLE "doctors" RENAME COLUMN "education_entries" TO "education";
