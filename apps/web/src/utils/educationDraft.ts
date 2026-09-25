/**
 * Doctor Area "Formación" editor helpers: editable rows ↔ saved entries.
 * Rows keep years as text so the inputs can be empty or half-typed.
 */
import type { DictKey } from "../i18n/dict";
import {
  coerceEducation,
  parseEducationInput,
  EDUCATION_MAX_ENTRIES,
  type EducationEntry,
  type EducationErrorCode,
} from "./education";

export type EducationDraftRow = {
  /** Stable React key (not saved). */
  key: string;
  institution: string;
  title: string;
  startYear: string;
  endYear: string;
};

let rowSeq = 0;

export function newEducationRow(partial: Partial<Omit<EducationDraftRow, "key">> = {}): EducationDraftRow {
  rowSeq += 1;
  return {
    key: `edu-row-${rowSeq}`,
    institution: partial.institution ?? "",
    title: partial.title ?? "",
    startYear: partial.startYear ?? "",
    endYear: partial.endYear ?? "",
  };
}

/** Saved (or legacy string) education → editor rows; always at least one row. */
export function educationToDraftRows(raw: unknown): EducationDraftRow[] {
  const rows = coerceEducation(raw).map((e) =>
    newEducationRow({
      institution: e.institution,
      title: e.title ?? "",
      startYear: e.startYear != null ? String(e.startYear) : "",
      endYear: e.endYear != null ? String(e.endYear) : "",
    })
  );
  return rows.length ? rows : [newEducationRow()];
}

export function isEducationRowEmpty(row: EducationDraftRow): boolean {
  return !row.institution.trim() && !row.title.trim() && !row.startYear.trim() && !row.endYear.trim();
}

export type EducationDraftResult =
  | { ok: true; entries: EducationEntry[] }
  | { ok: false; code: EducationErrorCode; rowIndex?: number };

/** Validate rows the same way the API does; empty rows are ignored. */
export function draftRowsToEducation(rows: EducationDraftRow[], now: Date = new Date()): EducationDraftResult {
  const parsed = parseEducationInput(
    rows.map((r) => ({
      institution: r.institution,
      title: r.title,
      startYear: r.startYear,
      endYear: r.endYear,
    })),
    now
  );
  if (parsed.ok) return { ok: true, entries: parsed.value };
  return { ok: false, code: parsed.code, rowIndex: parsed.index };
}

/** Count rows that will actually be saved. */
export function filledEducationRows(rows: EducationDraftRow[]): number {
  return rows.filter((r) => !isEducationRowEmpty(r)).length;
}

export function canAddEducationRow(rows: EducationDraftRow[]): boolean {
  return rows.length < EDUCATION_MAX_ENTRIES;
}

/** Move row `index` by `delta` (−1 up, +1 down); out-of-range moves are no-ops. */
export function moveEducationRow<T>(rows: T[], index: number, delta: number): T[] {
  const target = index + delta;
  if (index < 0 || index >= rows.length || target < 0 || target >= rows.length) return rows;
  const next = rows.slice();
  const [item] = next.splice(index, 1);
  next.splice(target, 0, item);
  return next;
}

/** "2000 – 2006", "Desde 2008" / "Since 2008", or "2011"; "" when no years. */
export function formatEducationYears(entry: EducationEntry, lang: "es" | "en"): string {
  const { startYear, endYear } = entry;
  if (startYear != null && endYear != null) {
    return startYear === endYear ? String(endYear) : `${startYear} – ${endYear}`;
  }
  if (startYear != null) return lang === "es" ? `Desde ${startYear}` : `Since ${startYear}`;
  if (endYear != null) return String(endYear);
  return "";
}

const ERROR_KEYS: Record<EducationErrorCode, DictKey> = {
  EDUCATION_INVALID: "educationErrInvalid",
  EDUCATION_TOO_MANY: "educationErrTooMany",
  EDUCATION_INSTITUTION_REQUIRED: "educationErrInstitutionRequired",
  EDUCATION_TOO_LONG: "educationErrTooLong",
  EDUCATION_INVALID_YEAR: "educationErrYear",
  EDUCATION_YEAR_ORDER: "educationErrYearOrder",
};

export function isEducationErrorCode(code: unknown): code is EducationErrorCode {
  return typeof code === "string" && code in ERROR_KEYS;
}

/** Localized message for an education validation error ({n} = 1-based row). */
export function educationErrorMessage(
  code: EducationErrorCode,
  rowIndex: number | undefined,
  t: (key: DictKey) => string
): string {
  return t(ERROR_KEYS[code])
    .replace("{n}", rowIndex != null ? String(rowIndex + 1) : "?")
    .replace("{max}", String(EDUCATION_MAX_ENTRIES));
}
