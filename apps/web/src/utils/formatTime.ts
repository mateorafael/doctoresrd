import type { Lang } from "../i18n/dict";

const HHMM_RE = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/;

/**
 * Appointment slots are stored as ISO UTC where the UTC hour/minute are the
 * intended clinic wall-clock (ScheduleWeekGrid uses setUTCHours). Display must
 * read those UTC components — not the browser's local zone — so the grid row
 * label and "Mis reservas" / booking lists stay in sync.
 *
 * America/Santo_Domingo is AST (UTC−4, no DST). Applying that zone to stored
 * Z timestamps would shift every slot by 4h vs the grid. True DR offset would
 * require rewriting storage; until then UTC wall-clock is the app standard.
 */
export const APPOINTMENT_DISPLAY_TIME_ZONE = "UTC";

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function meridiem(hour24: number, lang: Lang): string {
  const isPm = hour24 >= 12;
  if (lang === "es") return isPm ? "p. m." : "a. m.";
  return isPm ? "PM" : "AM";
}

function format12(hour24: number, minute: number, lang: Lang): string {
  const h12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${h12}:${pad2(minute)} ${meridiem(hour24, lang)}`;
}

/**
 * Display clock times in 12-hour format.
 * Accepts ISO datetimes (e.g. 2026-09-21T14:30:00.000Z) or HH:mm / HH:mm:ss.
 * Spanish: "9:00 a. m." / "2:30 p. m."; English: "9:00 AM" / "2:30 PM".
 * ISO values use UTC wall-clock (matches ScheduleWeekGrid). HH:mm is used as-is.
 * Does not mutate storage/API values — display only.
 */
export function formatTime(isoOrHHMM: string, lang: Lang): string {
  const trimmed = String(isoOrHHMM ?? "").trim();
  if (!trimmed) return "";

  const hhmm = HHMM_RE.exec(trimmed);
  if (hhmm) {
    const hour = Number(hhmm[1]);
    const minute = Number(hhmm[2]);
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      return format12(hour, minute, lang);
    }
  }

  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return trimmed;
  return format12(d.getUTCHours(), d.getUTCMinutes(), lang);
}

/** Date (UTC calendar) + 12-hour UTC wall-clock for appointment / slot datetimes. */
export function formatDateTime(iso: string, lang: Lang): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const locale = lang === "es" ? "es-DO" : "en-US";
  const datePart = d.toLocaleDateString(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: APPOINTMENT_DISPLAY_TIME_ZONE,
  });
  return `${datePart}, ${formatTime(iso, lang)}`;
}

/**
 * Real timestamps (e.g. review createdAt) in America/Santo_Domingo.
 * Not for appointment slots — use formatDateTime for those.
 */
export function formatLocalDateTime(iso: string, lang: Lang): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const locale = lang === "es" ? "es-DO" : "en-US";
  return d.toLocaleString(locale, {
    timeZone: "America/Santo_Domingo",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}
