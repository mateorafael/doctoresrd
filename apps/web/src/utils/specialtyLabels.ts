/**
 * Specialty labels by language.
 */
import type { DoctorSummary, Specialty } from "../types";

type DoctorSpecialtyFields = Pick<
  DoctorSummary,
  | "specialtyId"
  | "specialtyName"
  | "specialtyNameEs"
  | "subspecialtyId"
  | "subspecialtyName"
  | "subspecialtyNameEs"
>;

/** Catalog entry of a specialty. */
function catalogSpecialty(
  specialties: Specialty[] | undefined,
  specialtyId: string
): Specialty | undefined {
  return specialties?.find((s) => s.id === specialtyId);
}

/** Localized specialty label; prefers API *Es fields, then catalog, then English. */
function doctorSpecialtyLabel(
  doctor: DoctorSpecialtyFields,
  lang: string,
  specialties?: Specialty[]
): string {
  if (lang === "es") {
    const fromCatalog = catalogSpecialty(specialties, doctor.specialtyId)?.nameEs;
    return doctor.specialtyNameEs ?? fromCatalog ?? doctor.specialtyName;
  }
  const fromCatalog = catalogSpecialty(specialties, doctor.specialtyId)?.name;
  return fromCatalog ?? doctor.specialtyName;
}

/** Localized subspecialty label, or undefined when none. */
function doctorSubspecialtyLabel(
  doctor: DoctorSpecialtyFields,
  lang: string,
  specialties?: Specialty[]
): string | undefined {
  if (!doctor.subspecialtyId && !doctor.subspecialtyName && !doctor.subspecialtyNameEs) {
    return undefined;
  }
  const catalogSub = catalogSpecialty(specialties, doctor.specialtyId)?.subspecialties.find(
    (s) => s.id === doctor.subspecialtyId
  );
  if (lang === "es") {
    return (
      doctor.subspecialtyNameEs ??
      catalogSub?.nameEs ??
      doctor.subspecialtyName ??
      catalogSub?.name
    );
  }
  return catalogSub?.name ?? doctor.subspecialtyName;
}

/** "Specialty · Subspecialty" (or specialty alone). */
export function doctorSpecialtyLine(
  doctor: DoctorSpecialtyFields,
  lang: string,
  specialties?: Specialty[]
): string {
  const specialty = doctorSpecialtyLabel(doctor, lang, specialties);
  const sub = doctorSubspecialtyLabel(doctor, lang, specialties);
  return sub ? `${specialty} · ${sub}` : specialty;
}
