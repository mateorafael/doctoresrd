ALTER TABLE "inst_users" ADD COLUMN "inviteTokenHash" TEXT, ADD COLUMN "inviteExpiresAt" TIMESTAMP(3), ADD COLUMN "invitedBy" TEXT;
CREATE UNIQUE INDEX "inst_users_inviteTokenHash_key" ON "inst_users"("inviteTokenHash");
CREATE TABLE "inst_user_legal" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "document" TEXT NOT NULL,
  "version" TEXT NOT NULL,
  "textHash" TEXT NOT NULL,
  "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "inst_user_legal_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "inst_user_legal_userId_document_version_textHash_key" ON "inst_user_legal"("userId", "document", "version", "textHash");
ALTER TABLE "inst_user_legal" ADD CONSTRAINT "inst_user_legal_userId_fkey" FOREIGN KEY ("userId") REFERENCES "inst_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
