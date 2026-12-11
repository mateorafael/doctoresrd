/**
 * Shared shapes for the admin "Eliminar usuario completamente" purge. Every
 * repository that holds user data (records, access log, tag history, events,
 * media) implements one `purge…` method that takes this spec; in database mode
 * they all run on the SAME Prisma transaction client (`tx`), so the purge is
 * one atomic unit.
 */
import type { FacilityKind } from "@doctoresrd/shared";

/** Which user to purge completely (admin "Eliminar usuario"). */
export type PurgeSpec = {
  /** Patients (incl. dependents) being deleted: their whole record goes. */
  patientIds: string[];
  /** Doctors / laboratories being deleted: entries they authored go too. */
  authorIds: string[];
  /** Pharmacies / laboratories being deleted: fulfilment markers are anonymized. */
  facilities: Array<{ id: string; kind: FacilityKind }>;
  /** Every id of the deleted accounts (events / audit redaction). */
  subjectIds: string[];
};

/** How many record rows a purge removed or anonymized. */
export type RecordPurgeCounts = { entries: number; attachments: number; alerts: number; anonymizedFulfilments: number };

/** Neutral facility name kept on other patients' fulfilment records after a facility is purged. */
export const ANON_FACILITY_NAME: Record<FacilityKind, string> = {
  pharmacy: "Farmacia eliminada",
  laboratory: "Laboratorio eliminado",
};

