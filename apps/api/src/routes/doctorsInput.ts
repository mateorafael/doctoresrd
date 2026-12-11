/** Split out of doctors.ts (pure refactor, no behavior change). Input caps, parsers and error messages shared by the doctor routes. */
import { type ProfileUrlField, doctorLocationLabel, EDUCATION_MAX_ENTRIES, EDUCATION_INSTITUTION_MAX_LENGTH, type EducationErrorCode, isValidInstant, toDrWallClock } from "@doctoresrd/shared";
import { SLOT_LENGTH_MINUTES } from "../services/constants";
import { safeHttpUrl } from "@doctoresrd/shared";

/** Input caps (security hardening: no unbounded strings/arrays from clients). */
export const PROFILE_NAME_MAX = 120;
/** Max bio length. */
export const PROFILE_BIO_MAX = 4000;
/** Max locations per doctor. */
export const MAX_LOCATIONS_PER_DOCTOR = 20;
const MAX_HOURS_ROWS = 200;
/** Max weekly start times (every 15 minutes, 7 days). */
export const MAX_ENABLED_STARTS = 7 * 24 * 4;
/** Max days of slots generated ahead. */
export const MAX_GENERATE_DAYS = 120;
const HM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Weekly hours rows from a client: bounded, day 0–6, "HH:MM" times. Null = invalid. */
export function parseHoursInput(raw: unknown[]): import("@doctoresrd/shared").WeeklyHours[] | null {
  if (raw.length > MAX_HOURS_ROWS) return null;
  const out: import("@doctoresrd/shared").WeeklyHours[] = [];
  for (const item of raw) {
    const h = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    const dayOfWeek = Number(h.dayOfWeek) || 0;
    const openTime = String(h.openTime ?? "09:00");
    const closeTime = String(h.closeTime ?? "17:00");
    const locationId = String(h.locationId ?? "").slice(0, 100);
    if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) return null;
    if (!HM_RE.test(openTime) || !HM_RE.test(closeTime)) return null;
    out.push({ locationId, dayOfWeek, openTime, closeTime });
  }
  return out;
}

/** Photo/cover URL from a client: blank clears it; otherwise an absolute http(s) URL. */
export function parseImageUrl(raw: string): { ok: true; value: string | undefined } | { ok: false } {
  const v = raw.trim();
  if (!v) return { ok: true, value: undefined };
  const safe = safeHttpUrl(v);
  return safe ? { ok: true, value: v } : { ok: false };
}

/** Profile + place label derived from its consultorios (no doctor-level city). */
export function withLocationLabel<T extends { locations: Parameters<typeof doctorLocationLabel>[0] }>(
  doc: T
): T & { locationLabel?: string } {
  return { ...doc, locationLabel: doctorLocationLabel(doc.locations) };
}

/** Optional city part of a consultorio address; blank → undefined. */
export function optionalLocationCity(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const v = raw.trim();
  return v || undefined;
}

/** Spanish message for an education validation error. */
export function educationErrorMessage(code: EducationErrorCode, index?: number): string {
  const row = index !== undefined ? ` (fila ${index + 1})` : "";
  switch (code) {
    case "EDUCATION_TOO_MANY":
      return `Formación: máximo ${EDUCATION_MAX_ENTRIES} instituciones`;
    case "EDUCATION_INSTITUTION_REQUIRED":
      return `Formación: escribe el nombre de la universidad u hospital${row}`;
    case "EDUCATION_TOO_LONG":
      return `Formación: máximo ${EDUCATION_INSTITUTION_MAX_LENGTH} caracteres por campo${row}`;
    case "EDUCATION_INVALID_YEAR":
      return `Formación: año inválido${row}`;
    case "EDUCATION_YEAR_ORDER":
      return `Formación: el año de inicio no puede ser posterior al año de fin${row}`;
    default:
      return "Formación inválida";
  }
}

/** Spanish message for an invalid profile link. */
export function profileUrlErrorMessage(field: ProfileUrlField): string {
  switch (field) {
    case "instagramUrl":
      return "Instagram inválido: escribe tu usuario (@usuario) o el enlace instagram.com/usuario, sin espacios";
    case "publicationsUrl":
      return "Enlace de publicaciones inválido: escribe una dirección como pubmed.ncbi.nlm.nih.gov/..., sin espacios";
    default:
      return "Sitio web inválido: escribe una dirección como miclinica.com, sin espacios";
  }
}

/** Collapse enabled slot starts into WeeklyHours rows (Dominican wall clock). */
export function deriveWeeklyHoursFromStarts(
  locationId: string,
  enabledStarts: string[]
): import("@doctoresrd/shared").WeeklyHours[] {
  const byDay = new Map<number, number[]>();
  for (const iso of enabledStarts) {
    if (!isValidInstant(iso)) continue;
    const w = toDrWallClock(iso);
    const mins = w.hour * 60 + w.minute;
    const dow = w.dayOfWeek;
    const list = byDay.get(dow) ?? [];
    list.push(mins);
    byDay.set(dow, list);
  }
  const pad = (n: number) => (n < 10 ? `0${n}` : String(n));
  const toHm = (mins: number) => `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`;
  const length = SLOT_LENGTH_MINUTES;
  const hours: import("@doctoresrd/shared").WeeklyHours[] = [];
  for (const [dow, minsList] of byDay) {
    const sorted = [...new Set(minsList)].sort((a, b) => a - b);
    if (!sorted.length) continue;
    let rangeStart = sorted[0]!;
    let prev = sorted[0]!;
    for (let i = 1; i < sorted.length; i++) {
      const m = sorted[i]!;
      if (m === prev + length) {
        prev = m;
        continue;
      }
      hours.push({
        locationId,
        dayOfWeek: dow,
        openTime: toHm(rangeStart),
        closeTime: toHm(prev + length),
      });
      rangeStart = m;
      prev = m;
    }
    hours.push({
      locationId,
      dayOfWeek: dow,
      openTime: toHm(rangeStart),
      closeTime: toHm(prev + length),
    });
  }
  return hours;
}
