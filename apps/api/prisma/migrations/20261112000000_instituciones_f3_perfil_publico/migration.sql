ALTER TABLE "inst_institutions" ADD COLUMN "description" TEXT, ADD COLUMN "hours" JSONB, ADD COLUMN "photos" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[], ADD COLUMN "services" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[], ADD COLUMN "insurers" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "inst_sites" ADD COLUMN "lat" DOUBLE PRECISION, ADD COLUMN "lng" DOUBLE PRECISION;
CREATE INDEX "inst_institutions_status_city_idx" ON "inst_institutions" ("status", "city");
