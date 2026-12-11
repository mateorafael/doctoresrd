/**
 * In-memory store of "Reportar un problema" reports (persisted by the data backend).
 */
import type { ProblemReport, ProblemReportInput } from "@doctoresrd/shared";
import { seedDemoInMemory } from "../config/dataMode";

/**
 * Problem reports ("Reportar problema"). In memory for USE_FAKE_DATA=true; in
 * database mode this array is a cache of the problem_reports table (data/persistence).
 */
export type StoredProblemReport = ProblemReport & {
  /** Server-only: hashed client IP (never sent to the SPA). */
  submitterIpHash?: string;
  /** Whether the notification email was accepted by the mail provider. */
  emailSent: boolean;
};

/** Oldest reports are dropped past this cap so the fake store can't grow unbounded. */
const MAX_STORED_REPORTS = 1000;

/** All problem reports. */
export const problemReports: StoredProblemReport[] = [];

let seq = 0;

/** Stores a new problem report. */
export function addProblemReport(
  input: ProblemReportInput & {
    userId?: string;
    userRole?: "doctor" | "admin" | "patient" | "pharmacy" | "laboratory";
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
  // Fake mode only: in database mode reports are kept in Postgres (no cap).
  if (seedDemoInMemory && problemReports.length > MAX_STORED_REPORTS) {
    problemReports.splice(0, problemReports.length - MAX_STORED_REPORTS);
  }
  return report;
}

/** Finds a report by id. */
function getProblemReport(id: string): StoredProblemReport | undefined {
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

/** Marks a report resolved (or reopens it). */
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

/** Test hook: clears all reports. */
export function resetProblemReportsForTests(): void {
  problemReports.splice(0, problemReports.length);
}
