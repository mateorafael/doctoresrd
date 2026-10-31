-- Auxiliares B1: hash-chained audit log + generic notifications (behind AUXILIARES_ENABLED).
-- Reversal: see down.sql in this folder (run manually with the migration role).

CREATE TABLE "audit_events" (
    "id" TEXT NOT NULL,
    "chainKey" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "prevHash" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "actor" JSONB NOT NULL,
    "actorUserId" TEXT,
    "membershipId" TEXT,
    "actorDisplay" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "object" TEXT,
    "patientId" TEXT,
    "before" JSONB,
    "after" JSONB,
    "ipHash" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "audit_events_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "audit_events_chainKey_seq_key" ON "audit_events"("chainKey", "seq");
CREATE INDEX "audit_events_chainKey_createdAt_idx" ON "audit_events"("chainKey", "createdAt");
CREATE INDEX "audit_events_chainKey_action_idx" ON "audit_events"("chainKey", "action");
CREATE INDEX "audit_events_chainKey_patientId_idx" ON "audit_events"("chainKey", "patientId");
CREATE INDEX "audit_events_chainKey_actorUserId_idx" ON "audit_events"("chainKey", "actorUserId");

CREATE TABLE "notifications" (
    "id" TEXT NOT NULL,
    "recipientType" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "readAt" TIMESTAMP(3),
    "emailStatus" TEXT NOT NULL DEFAULT 'none',
    "emailAttempts" INTEGER NOT NULL DEFAULT 0,
    "emailNextAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "notifications_recipientType_recipientId_createdAt_idx" ON "notifications"("recipientType", "recipientId", "createdAt");
CREATE INDEX "notifications_emailStatus_emailNextAt_idx" ON "notifications"("emailStatus", "emailNextAt");

-- Mechanism 1: trigger. Nobody (app, owner, migrator in normal use) can UPDATE/DELETE/TRUNCATE.
CREATE OR REPLACE FUNCTION audit_events_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_events is append-only (% rejected)', TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER audit_events_no_update_delete
  BEFORE UPDATE OR DELETE ON "audit_events"
  FOR EACH ROW EXECUTE FUNCTION audit_events_append_only();
CREATE TRIGGER audit_events_no_truncate
  BEFORE TRUNCATE ON "audit_events"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_events_append_only();

-- Mechanism 2: privileges. The runtime role gets only SELECT + INSERT (default
-- privileges would otherwise give it UPDATE/DELETE).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'drd_app') THEN
    REVOKE ALL ON "audit_events" FROM drd_app;
    GRANT SELECT, INSERT ON "audit_events" TO drd_app;
    GRANT SELECT, INSERT, UPDATE ON "notifications" TO drd_app;
    REVOKE DELETE ON "notifications" FROM drd_app;
  END IF;
END $$;
