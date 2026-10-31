-- CreateTable
CREATE TABLE "inst_affiliations" (
    "id" TEXT NOT NULL,
    "institutionId" TEXT NOT NULL,
    "doctorId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "initiatedBy" TEXT NOT NULL,
    "siteId" TEXT,
    "departmentId" TEXT,
    "days" INTEGER[],
    "startTime" TEXT,
    "endTime" TEXT,
    "office" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "respondedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "endedBy" TEXT,

    CONSTRAINT "inst_affiliations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inst_affiliation_events" (
    "id" TEXT NOT NULL,
    "affiliationId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "actorType" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inst_affiliation_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "inst_affiliations_institutionId_status_idx" ON "inst_affiliations"("institutionId", "status");

-- CreateIndex
CREATE INDEX "inst_affiliations_doctorId_status_idx" ON "inst_affiliations"("doctorId", "status");

-- CreateIndex
CREATE INDEX "inst_affiliation_events_affiliationId_at_idx" ON "inst_affiliation_events"("affiliationId", "at");

-- AddForeignKey
ALTER TABLE "inst_affiliations" ADD CONSTRAINT "inst_affiliations_institutionId_fkey" FOREIGN KEY ("institutionId") REFERENCES "inst_institutions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inst_affiliation_events" ADD CONSTRAINT "inst_affiliation_events_affiliationId_fkey" FOREIGN KEY ("affiliationId") REFERENCES "inst_affiliations"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Una sola afiliación abierta por médico e institución
CREATE UNIQUE INDEX "inst_affiliations_open_uq" ON "inst_affiliations"("institutionId", "doctorId") WHERE "status" IN ('pendiente_medico', 'pendiente_institucion', 'activa');
