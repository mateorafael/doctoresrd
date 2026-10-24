-- Speeds up "has this actor already viewed/acted on this patient" lookups.
CREATE INDEX IF NOT EXISTS "access_logs_actorType_actorId_patientId_action_idx" ON "access_logs"("actorType", "actorId", "patientId", "action");
