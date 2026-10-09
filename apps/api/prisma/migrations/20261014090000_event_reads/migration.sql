-- Registro: per-admin read state; the red "Registro" badge counts unread errors only.
CREATE TABLE IF NOT EXISTS "event_reads" (
    "viewerId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "readAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_reads_pkey" PRIMARY KEY ("viewerId","eventId")
);

CREATE INDEX IF NOT EXISTS "event_reads_readAt_idx" ON "event_reads"("readAt");
