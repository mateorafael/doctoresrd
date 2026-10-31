-- Auxiliares B6: critical actions "con aprobación del profesional". Additive only.

-- CreateTable
CREATE TABLE "staff_action_requests" (
    "id" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "ownerType" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "permission" TEXT NOT NULL,
    "actionType" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "stateHash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pendiente',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "resolvedAt" TIMESTAMP(3),
    "resolvedByType" TEXT,
    "resolvedById" TEXT,
    "resultCode" TEXT,

    CONSTRAINT "staff_action_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "staff_action_requests_ownerType_ownerId_status_idx" ON "staff_action_requests"("ownerType", "ownerId", "status");
CREATE INDEX "staff_action_requests_membershipId_status_idx" ON "staff_action_requests"("membershipId", "status");
CREATE INDEX "staff_action_requests_status_expiresAt_idx" ON "staff_action_requests"("status", "expiresAt");

-- AddForeignKey
ALTER TABLE "staff_action_requests" ADD CONSTRAINT "staff_action_requests_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "staff_memberships"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- What was requested is frozen: only one resolution (status from 'pendiente'), nothing else changes.
CREATE OR REPLACE FUNCTION drd_action_request_guard() RETURNS trigger AS $$
BEGIN
  IF OLD."status" <> 'pendiente'
    OR (to_jsonb(NEW) - 'status' - 'resolvedAt' - 'resolvedByType' - 'resolvedById' - 'resultCode')
       IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'resolvedAt' - 'resolvedByType' - 'resolvedById' - 'resultCode') THEN
    RAISE EXCEPTION 'staff_action_requests: frozen (only one resolution allowed)';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "staff_action_requests_guard" BEFORE UPDATE ON "staff_action_requests"
  FOR EACH ROW EXECUTE FUNCTION drd_action_request_guard();

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'drd_app') THEN
    -- DELETE only via the membership cascade of the admin full-user purge.
    GRANT SELECT, INSERT, UPDATE, DELETE ON "staff_action_requests" TO drd_app;
  END IF;
END $$;
