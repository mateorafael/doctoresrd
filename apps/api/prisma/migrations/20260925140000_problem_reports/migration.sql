-- "Reportar problema": every problem report submitted from the site (additive).

-- CreateTable
CREATE TABLE "problem_reports" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "contactEmail" TEXT,
    "pageUrl" TEXT,
    "userAgent" TEXT,
    "userId" TEXT,
    "userRole" TEXT,
    "submitterIpHash" TEXT,
    "emailSent" BOOLEAN NOT NULL DEFAULT false,
    "resolved" BOOLEAN NOT NULL DEFAULT false,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "problem_reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "problem_reports_createdAt_idx" ON "problem_reports"("createdAt");

-- CreateIndex
CREATE INDEX "problem_reports_resolved_createdAt_idx" ON "problem_reports"("resolved", "createdAt");

