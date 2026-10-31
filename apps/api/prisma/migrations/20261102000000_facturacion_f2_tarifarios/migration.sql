-- CreateTable
CREATE TABLE "fact_services" (
    "id" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "code" TEXT,
    "description" TEXT NOT NULL,
    "normalized" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'otro',
    "particularPriceCents" INTEGER,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fact_services_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fact_tariff_versions" (
    "id" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "arsId" TEXT NOT NULL,
    "plan" TEXT NOT NULL DEFAULT '',
    "version" INTEGER NOT NULL,
    "validFrom" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'aplicada',
    "importId" TEXT,
    "createdBy" TEXT NOT NULL,
    "revertedAt" TIMESTAMP(3),
    "revertedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fact_tariff_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fact_tariff_items" (
    "id" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "arsCode" TEXT,
    "priceCents" INTEGER NOT NULL,
    "coverageBp" INTEGER,
    "copayCents" INTEGER,
    "requiresAuth" BOOLEAN,

    CONSTRAINT "fact_tariff_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fact_tariff_imports" (
    "id" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "arsId" TEXT NOT NULL,
    "plan" TEXT NOT NULL DEFAULT '',
    "fileName" TEXT NOT NULL,
    "fileMime" TEXT NOT NULL,
    "fileSha256" TEXT NOT NULL,
    "fileBytes" BYTEA NOT NULL,
    "sheet" TEXT,
    "headerRow" INTEGER,
    "endRow" INTEGER,
    "mapping" JSONB,
    "rows" JSONB,
    "status" TEXT NOT NULL DEFAULT 'borrador',
    "createdBy" TEXT NOT NULL,
    "appliedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fact_tariff_imports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fact_ars_mappings" (
    "entityId" TEXT NOT NULL,
    "arsId" TEXT NOT NULL,
    "mapping" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fact_ars_mappings_pkey" PRIMARY KEY ("entityId","arsId")
);

-- CreateTable
CREATE TABLE "fact_match_memory" (
    "id" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "arsId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "serviceId" TEXT,
    "discarded" BOOLEAN NOT NULL DEFAULT false,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fact_match_memory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fact_header_synonyms" (
    "id" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "synonym" TEXT NOT NULL,

    CONSTRAINT "fact_header_synonyms_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "fact_services_entityId_normalized_idx" ON "fact_services"("entityId", "normalized");

-- CreateIndex
CREATE UNIQUE INDEX "fact_services_entityId_code_key" ON "fact_services"("entityId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "fact_tariff_versions_importId_key" ON "fact_tariff_versions"("importId");

-- CreateIndex
CREATE INDEX "fact_tariff_versions_entityId_arsId_plan_validFrom_idx" ON "fact_tariff_versions"("entityId", "arsId", "plan", "validFrom");

-- CreateIndex
CREATE UNIQUE INDEX "fact_tariff_versions_entityId_arsId_plan_version_key" ON "fact_tariff_versions"("entityId", "arsId", "plan", "version");

-- CreateIndex
CREATE UNIQUE INDEX "fact_tariff_items_versionId_serviceId_key" ON "fact_tariff_items"("versionId", "serviceId");

-- CreateIndex
CREATE INDEX "fact_tariff_imports_entityId_createdAt_idx" ON "fact_tariff_imports"("entityId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "fact_match_memory_entityId_arsId_key_key" ON "fact_match_memory"("entityId", "arsId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "fact_header_synonyms_synonym_key" ON "fact_header_synonyms"("synonym");

-- AddForeignKey
ALTER TABLE "fact_tariff_items" ADD CONSTRAINT "fact_tariff_items_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "fact_tariff_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Default header synonyms (the list given in the spec; normalized: lowercase, no accents/punctuation). Admin-editable.
INSERT INTO "fact_header_synonyms" ("id", "field", "synonym") VALUES
  ('fsyn_codigo', 'codigo', 'codigo'),
  ('fsyn_cod', 'codigo', 'cod'),
  ('fsyn_cups', 'codigo', 'cups'),
  ('fsyn_procedimiento', 'descripcion', 'procedimiento'),
  ('fsyn_descripcion', 'descripcion', 'descripcion'),
  ('fsyn_servicio', 'descripcion', 'servicio'),
  ('fsyn_tarifa', 'tarifa', 'tarifa'),
  ('fsyn_valor', 'tarifa', 'valor'),
  ('fsyn_precio', 'tarifa', 'precio'),
  ('fsyn_cobertura', 'cobertura', 'cobertura'),
  ('fsyn_copago', 'copago', 'copago'),
  ('fsyn_autorizacion', 'autorizacion', 'autorizacion');
