/**
 * Doctor "Formación" (education): an ordered list of entries, one per
 * university or hospital, each with the degree / specialty earned there.
 *
 * Canonical source: packages/shared/src/education.ts
 * Web mirror:       apps/web/src/utils/education.ts (byte-identical copy;
 *                   a web test fails if the two drift apart).
 *
 * Legacy data was a plain string list (["MD UASD", "Fellowship Mount Sinai"])
 * edited as "one school per line". Each legacy string becomes an entry whose
 * institution is the full original text, so nothing is lost.
 *
 * Pure TypeScript, no imports: keep it that way so the mirror stays trivial.
 */

export type EducationEntry = {
  /** Universidad u hospital (required). */
  institution: string;
  /** Título o especialidad (optional). */
  title?: string;
  startYear?: number;
  endYear?: number;
};

/** Max education entries. */
export const EDUCATION_MAX_ENTRIES = 15;
/** Max institution length. */
export const EDUCATION_INSTITUTION_MAX_LENGTH = 120;
/** Max title length. */
export const EDUCATION_TITLE_MAX_LENGTH = 120;
/** Earliest year accepted. */
export const EDUCATION_MIN_YEAR = 1900;
/** Latest accepted year (allows an expected graduation year). */
export function educationMaxYear(now: Date = new Date()): number {
  return now.getFullYear() + 10;
}

/** Education validation errors. */
export type EducationErrorCode =
  | "EDUCATION_INVALID"
  | "EDUCATION_TOO_MANY"
  | "EDUCATION_INSTITUTION_REQUIRED"
  | "EDUCATION_TOO_LONG"
  | "EDUCATION_INVALID_YEAR"
  | "EDUCATION_YEAR_ORDER";

/** Education validation result. */
export type ParseEducationResult =
  | { ok: true; value: EducationEntry[] }
  | {
      ok: false;
      code: EducationErrorCode;
      /** 0-based index of the offending entry in the submitted list, when known. */
      index?: number;
    };

/** Trimmed single-line text. */
function cleanText(value: unknown): string {
  if (typeof value !== "string" && typeof value !== "number") return "";
  return String(value).replace(/\s+/g, " ").trim();
}

/** First non-empty text among keys. */
function pickText(obj: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const v = cleanText(obj[key]);
    if (v) return v;
  }
  return "";
}

const INSTITUTION_KEYS = ["institution", "university", "school", "hospital", "name"];
const TITLE_KEYS = ["title", "degree", "specialty"];

/** "" / null / undefined → undefined; digits → number; anything else → NaN. */
function parseYear(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "number") return Number.isInteger(value) ? value : NaN;
  if (typeof value === "string") {
    const s = value.trim();
    if (!s) return undefined;
    return /^\d{4}$/.test(s) ? Number(s) : NaN;
  }
  return NaN;
}

/** Validates one entry. */
function buildEntry(
  institution: string,
  title: string,
  startYear: number | undefined,
  endYear: number | undefined
): EducationEntry {
  const entry: EducationEntry = { institution };
  if (title) entry.title = title;
  if (startYear !== undefined) entry.startYear = startYear;
  if (endYear !== undefined) entry.endYear = endYear;
  return entry;
}

/** Legacy "one school per line" text → one institution per non-empty line. */
function splitLegacyText(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => cleanText(line))
    .filter(Boolean);
}

/**
 * Validate education sent by a client (the profile editor). Accepts the
 * structured list, a legacy string list, or legacy newline text. Rows with no
 * content at all are dropped; a row with any content needs an institution.
 */
export function parseEducationInput(
  raw: unknown,
  now: Date = new Date()
): ParseEducationResult {
  let items: unknown[];
  if (typeof raw === "string") items = splitLegacyText(raw);
  else if (Array.isArray(raw)) items = raw;
  else if (raw === null) items = [];
  else return { ok: false, code: "EDUCATION_INVALID" };

  const maxYear = educationMaxYear(now);
  const out: EducationEntry[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    let institution: string;
    let title = "";
    let startYear: number | undefined;
    let endYear: number | undefined;
    if (typeof item === "string") {
      institution = cleanText(item);
    } else if (item && typeof item === "object" && !Array.isArray(item)) {
      const obj = item as Record<string, unknown>;
      institution = pickText(obj, INSTITUTION_KEYS);
      title = pickText(obj, TITLE_KEYS);
      startYear = parseYear(obj.startYear);
      endYear = parseYear(obj.endYear);
    } else if (item === null || item === undefined) {
      continue;
    } else {
      return { ok: false, code: "EDUCATION_INVALID", index: i };
    }

    const empty =
      !institution && !title && startYear === undefined && endYear === undefined;
    if (empty) continue;
    if (!institution) return { ok: false, code: "EDUCATION_INSTITUTION_REQUIRED", index: i };
    if (
      institution.length > EDUCATION_INSTITUTION_MAX_LENGTH ||
      title.length > EDUCATION_TITLE_MAX_LENGTH
    ) {
      return { ok: false, code: "EDUCATION_TOO_LONG", index: i };
    }
    for (const y of [startYear, endYear]) {
      if (y !== undefined && (!Number.isInteger(y) || y < EDUCATION_MIN_YEAR || y > maxYear)) {
        return { ok: false, code: "EDUCATION_INVALID_YEAR", index: i };
      }
    }
    if (startYear !== undefined && endYear !== undefined && startYear > endYear) {
      return { ok: false, code: "EDUCATION_YEAR_ORDER", index: i };
    }
    out.push(buildEntry(institution, title, startYear, endYear));
    if (out.length > EDUCATION_MAX_ENTRIES) {
      return { ok: false, code: "EDUCATION_TOO_MANY", index: i };
    }
  }
  return { ok: true, value: out };
}

/**
 * Lenient read of stored education (DB JSON, legacy string[], old API
 * responses). Never throws and never drops text: legacy strings become the
 * institution; malformed years are ignored.
 */
export function coerceEducation(raw: unknown): EducationEntry[] {
  let items: unknown[];
  if (typeof raw === "string") items = splitLegacyText(raw);
  else if (Array.isArray(raw)) items = raw;
  else return [];

  const out: EducationEntry[] = [];
  for (const item of items) {
    if (typeof item === "string") {
      const institution = cleanText(item);
      if (institution) out.push({ institution });
      continue;
    }
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    let institution = pickText(obj, INSTITUTION_KEYS);
    let title = pickText(obj, TITLE_KEYS);
    if (!institution && title) {
      institution = title;
      title = "";
    }
    if (!institution) continue;
    const start = parseYear(obj.startYear);
    const end = parseYear(obj.endYear);
    out.push(
      buildEntry(
        institution,
        title,
        start !== undefined && Number.isFinite(start) ? start : undefined,
        end !== undefined && Number.isFinite(end) ? end : undefined
      )
    );
  }
  return out;
}
