-- CreateTable
CREATE TABLE "inst_announcements" (
    "id" TEXT NOT NULL,
    "institutionId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inst_announcements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inst_reviews" (
    "id" TEXT NOT NULL,
    "institutionId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "comment" TEXT,
    "status" TEXT NOT NULL DEFAULT 'publicada',
    "ipHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inst_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "inst_announcements_institutionId_createdAt_idx" ON "inst_announcements"("institutionId", "createdAt");

-- CreateIndex
CREATE INDEX "inst_reviews_institutionId_status_idx" ON "inst_reviews"("institutionId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "inst_reviews_institutionId_patientId_key" ON "inst_reviews"("institutionId", "patientId");

