import type { ProblemReport, ProblemReportInput } from "@doctoresrd/shared";

/**
 * In-memory problem reports ("Reportar problema") for USE_FAKE_DATA mode.
 * Mirrors the Prisma ProblemReport model (problem_reports table) for later.
 */
export type StoredProblemReport = ProblemReport & {
  /** Server-only: hashed client IP (never sent to the SPA). */
  submitterIpHash?: string;
  /** Whether the notification email was accepted by the mail provider. */
  emailSent: boolean;
};

/** Oldest reports are dropped past this cap so the fake store can't grow unbounded. */
export const MAX_STORED_REPORTS = 1000;

export const problemReports: StoredProblemReport[] = [];

let seq = 0;

export function addProblemReport(
  input: ProblemReportInput & {
    userId?: string;
    userRole?: "doctor" | "admin";
    submitterIpHash?: string;
  }
): StoredProblemReport {
  seq += 1;
  const report: StoredProblemReport = {
    id: `rep-${Date.now().toString(36)}-${seq}`,
    ...input,
    resolved: false,
    resolvedAt: null,
    emailSent: false,
    createdAt: new Date().toISOString(),
  };
  problemReports.push(report);
  if (problemReports.length > MAX_STORED_REPORTS) {
    problemReports.splice(0, problemReports.length - MAX_STORED_REPORTS);
  }
  return report;
}

export function getProblemReport(id: string): StoredProblemReport | undefined {
  return problemReports.find((r) => r.id === id);
}

/** Newest first. */
export function listProblemReports(): StoredProblemReport[] {
  return [...problemReports].sort((a, b) =>
    a.createdAt === b.createdAt
      ? problemReports.indexOf(b) - problemReports.indexOf(a)
      : b.createdAt.localeCompare(a.createdAt)
  );
}

export function setProblemReportResolved(
  id: string,
  resolved: boolean
): StoredProblemReport | undefined {
  const report = getProblemReport(id);
  if (!report) return undefined;
  report.resolved = resolved;
  report.resolvedAt = resolved ? new Date().toISOString() : null;
  return report;
}

/** Admin/SPA shape: drops server-only fields. */
export function toAdminProblemReport(report: StoredProblemReport): ProblemReport & { emailSent: boolean } {
  const { submitterIpHash: _ip, ...rest } = report;
  return rest;
}

export function resetProblemReportsForTests(): void {
  problemReports.splice(0, problemReports.length);
}
