-- Observability: event log ("Registro" in /admin). Additive only.

-- CreateTable
CREATE TABLE "event_logs" (
    "id" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "doctorId" TEXT,
    "requestId" TEXT,
    "actorId" TEXT,
    "actorRole" TEXT,
    "details" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "event_logs_createdAt_idx" ON "event_logs"("createdAt");

-- CreateIndex
CREATE INDEX "event_logs_level_createdAt_idx" ON "event_logs"("level", "createdAt");

-- CreateIndex
CREATE INDEX "event_logs_type_createdAt_idx" ON "event_logs"("type", "createdAt");

-- CreateIndex
CREATE INDEX "event_logs_doctorId_createdAt_idx" ON "event_logs"("doctorId", "createdAt");

-- CreateIndex
CREATE INDEX "event_logs_requestId_idx" ON "event_logs"("requestId");
