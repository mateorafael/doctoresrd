/**
 * Dominican Republic time helpers — the ONE time convention of DoctoresRD.
 *
 *   - Instants (slot / booking start + end, createdAt, …) are stored and sent
 *     over the API as real UTC ISO strings ("2026-10-05T13:00:00.000Z").
 *   - Everything a person sees or picks — week-grid rows, weekly hours, block
 *     "from / to" hours, "Mis reservas", emails, admin — is wall-clock time in
 *     America/Santo_Domingo, whatever the browser's or server's own time zone.
 *
 * So a doctor marking 9:00 a. m. on 2026-10-05 creates the instant
 * 2026-10-05T13:00:00.000Z, and every view formats it back as 9:00 a. m.
 *
 * The Dominican Republic is UTC-4 all year (AST, no daylight saving time), so
 * a fixed offset is exact and does not depend on the runtime's time-zone data.
 * Never use Date#getHours / setHours / toLocale* without a timeZone for
 * appointment times: those follow the process / browser zone.
 */

export const DR_TIME_ZONE = "America/Santo_Domingo" as const;
/** Minutes to add to UTC to get Dominican wall-clock time (UTC-4, no DST). */
export const DR_UTC_OFFSET_MINUTES = -240;

const OFFSET_MS = DR_UTC_OFFSET_MINUTES * 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const HHMM_RE = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/;

/** Language for formatting. */
export type DrLang = "es" | "en";

/** A moment as read on a clock in Santo Domingo. */
export type DrWallClock = {
  year: number;
  /** 1–12 */
  month: number;
  /** 1–31 */
  day: number;
  /** 0–23 */
  hour: number;
  /** 0–59 */
  minute: number;
  /** 0 = Sunday … 6 = Saturday (same as Date#getDay). */
  dayOfWeek: number;
  /** "YYYY-MM-DD" (Dominican calendar date). */
  date: string;
  /** "HH:mm" (24 h). */
  time: string;
};

/** Date, ISO string or ms. */
export type InstantInput = Date | string | number;

/** Two-digit padding. */
function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** Instant to ms. */
function instantMs(x: InstantInput): number {
  if (x instanceof Date) return x.getTime();
  if (typeof x === "number") return x;
  return new Date(String(x ?? "").trim()).getTime();
}

/** True when `x` parses to a real instant. */
export function isValidInstant(x: unknown): x is InstantInput {
  if (!(x instanceof Date) && typeof x !== "string" && typeof x !== "number") return false;
  return Number.isFinite(instantMs(x));
}

/** Parse "YYYY-MM-DD" to { year, month, day }; null when not a real date. */
export function parseDateKey(key: string): { year: number; month: number; day: number } | null {
  const m = DATE_KEY_RE.exec(String(key ?? "").trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

/** Parse "HH:mm" (00:00–24:00) to minutes after midnight; NaN when invalid. */
export function parseHm(hm: string): number {
  const m = HHMM_RE.exec(String(hm ?? "").trim());
  if (!m) return NaN;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 24 || min > 59 || (h === 24 && min > 0)) return NaN;
  return h * 60 + min;
}

/** Wall-clock reading in Santo Domingo of an instant (UTC ISO, Date or ms). */
export function toDrWallClock(instant: InstantInput): DrWallClock {
  const ms = instantMs(instant);
  if (!Number.isFinite(ms)) throw new RangeError(`Invalid instant: ${String(instant)}`);
  const s = new Date(ms + OFFSET_MS);
  const year = s.getUTCFullYear();
  const month = s.getUTCMonth() + 1;
  const day = s.getUTCDate();
  const hour = s.getUTCHours();
  const minute = s.getUTCMinutes();
  return {
    year,
    month,
    day,
    hour,
    minute,
    dayOfWeek: s.getUTCDay(),
    date: `${year}-${pad2(month)}-${pad2(day)}`,
    time: `${pad2(hour)}:${pad2(minute)}`,
  };
}

/**
 * The UTC instant of a Dominican wall-clock time.
 * `fromDrWallClock("2026-10-05", 9)` / `fromDrWallClock("2026-10-05", "09:00")`
 * → 2026-10-05T13:00:00.000Z. Hours past 24 roll into the next day.
 */
export function fromDrWallClock(date: string, time: number | string = 0, minute = 0): Date {
  const d = parseDateKey(date);
  if (!d) throw new RangeError(`Invalid date (YYYY-MM-DD): ${date}`);
  let mins: number;
  if (typeof time === "string") {
    mins = parseHm(time);
    if (Number.isNaN(mins)) throw new RangeError(`Invalid time (HH:mm): ${time}`);
  } else {
    mins = time * 60 + minute;
  }
  return new Date(Date.UTC(d.year, d.month - 1, d.day) + mins * 60_000 - OFFSET_MS);
}

/** ISO string of a Dominican wall-clock time (see fromDrWallClock). */
export function drWallClockToIso(date: string, time: number | string = 0, minute = 0): string {
  return fromDrWallClock(date, time, minute).toISOString();
}

/** Dominican calendar date ("YYYY-MM-DD") of an instant. */
export function drDateKey(instant: InstantInput): string {
  return toDrWallClock(instant).date;
}

/** Today's date in the Dominican Republic. */
export function drTodayKey(now: InstantInput = new Date()): string {
  return drDateKey(now);
}

/** "YYYY-MM-DD" + n days (pure calendar arithmetic). */
export function addDaysToDateKey(key: string, days: number): string {
  const d = parseDateKey(key);
  if (!d) throw new RangeError(`Invalid date (YYYY-MM-DD): ${key}`);
  const t = new Date(Date.UTC(d.year, d.month - 1, d.day) + days * DAY_MS);
  return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`;
}

/** Weekday of a calendar date: 0 = Sunday … 6 = Saturday. */
export function dateKeyDayOfWeek(key: string): number {
  const d = parseDateKey(key);
  if (!d) return NaN;
  return new Date(Date.UTC(d.year, d.month - 1, d.day)).getUTCDay();
}

/** Monday ("YYYY-MM-DD") of the Dominican week containing an instant or date. */
export function drWeekStartMonday(at: InstantInput = new Date()): string {
  const key = typeof at === "string" && parseDateKey(at) ? at : drDateKey(at);
  const dow = dateKeyDayOfWeek(key);
  return addDaysToDateKey(key, dow === 0 ? -6 : 1 - dow);
}

/** Instant of 00:00 in Santo Domingo on a calendar date. */
export function drDayStart(date: string): Date {
  return fromDrWallClock(date, 0, 0);
}

/**
 * Accepts a Dominican calendar date "YYYY-MM-DD" (preferred) or an ISO string
 * whose first 10 characters are that date (older clients sent the grid's week
 * start as "YYYY-MM-DDT00:00:00.000Z"). Returns the date key or null.
 */
export function dateKeyFromInput(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const key = raw.trim().slice(0, 10);
  return parseDateKey(key) ? key : null;
}

/** Replaces narrow no-break spaces from Intl. */
function plainSpaces(s: string): string {
  return s.replace(/[\u00a0\u202f]/g, " ");
}

/** 12-hour time text. */
function format12(hour24: number, minute: number, lang: DrLang): string {
  const h = ((hour24 % 24) + 24) % 24;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const pm = h >= 12;
  const suffix = lang === "es" ? (pm ? "p. m." : "a. m.") : pm ? "PM" : "AM";
  return `${h12}:${pad2(minute)} ${suffix}`;
}

/**
 * 12-hour clock in Dominican time: "9:00 a. m." / "9:00 AM".
 * ISO instants are converted to Santo Domingo; "HH:mm" values are already
 * Dominican wall-clock (week-grid rows, weekly hours, block hours) and are
 * formatted as-is ("24:00" = midnight). Invalid input is returned unchanged.
 */
export function formatDrTime(isoOrHm: InstantInput, lang: DrLang = "es"): string {
  if (typeof isoOrHm === "string") {
    const trimmed = isoOrHm.trim();
    if (!trimmed) return "";
    const hm = HHMM_RE.exec(trimmed);
    if (hm) {
      const mins = parseHm(trimmed);
      if (!Number.isNaN(mins)) return format12(Math.floor(mins / 60), mins % 60, lang);
      return trimmed;
    }
  }
  if (!isValidInstant(isoOrHm)) return String(isoOrHm ?? "");
  const w = toDrWallClock(isoOrHm);
  return format12(w.hour, w.minute, lang);
}

/** Date display styles. */
export type DrDateStyle =
  /** "5 oct 2026" / "Oct 5, 2026" (no "de", no trailing period) */
  | "medium"
  /** "lun, 5 oct 2026" / "Mon, Oct 5, 2026" */
  | "weekday"
  /** "lunes, 5 de octubre de 2026" / "Monday, October 5, 2026" */
  | "long";

const DATE_STYLE_OPTIONS: Record<DrDateStyle, Intl.DateTimeFormatOptions> = {
  medium: { year: "numeric", month: "short", day: "numeric" },
  weekday: { weekday: "short", year: "numeric", month: "short", day: "numeric" },
  long: { weekday: "long", year: "numeric", month: "long", day: "numeric" },
};

/**
 * Dominican calendar date of an instant, or of a "YYYY-MM-DD" date key
 * (formatted as-is, no shifting).
 */
export function formatDrDate(
  isoOrDateKey: InstantInput,
  lang: DrLang = "es",
  style: DrDateStyle = "medium"
): string {
  let key: string | null = null;
  if (typeof isoOrDateKey === "string" && parseDateKey(isoOrDateKey.trim())) {
    key = isoOrDateKey.trim();
  } else if (isValidInstant(isoOrDateKey)) {
    key = drDateKey(isoOrDateKey);
  }
  if (!key) return String(isoOrDateKey ?? "");
  const d = parseDateKey(key)!;
  // Noon UTC of that calendar date, formatted in UTC: no zone can shift the day.
  const noon = new Date(Date.UTC(d.year, d.month - 1, d.day, 12));
  const fmt = new Intl.DateTimeFormat(lang === "es" ? "es-DO" : "en-US", {
    ...DATE_STYLE_OPTIONS[style],
    timeZone: "UTC",
  });
  if (style === "medium") {
    // Compact, same shape everywhere: "26 sept 2026" / "Sep 26, 2026".
    const parts = fmt.formatToParts(noon);
    const month = (parts.find((p) => p.type === "month")?.value ?? "").replace(/\.$/, "");
    return lang === "es" ? `${d.day} ${month} ${d.year}` : `${month} ${d.day}, ${d.year}`;
  }
  return plainSpaces(fmt.format(noon));
}

/** Date + 12-hour time in Dominican time: "5 oct 2026, 9:00 a. m.". */
export function formatDrDateTime(
  iso: InstantInput,
  lang: DrLang = "es",
  style: DrDateStyle = "medium"
): string {
  if (!isValidInstant(iso)) return String(iso ?? "");
  return `${formatDrDate(iso, lang, style)}, ${formatDrTime(iso, lang)}`;
}
