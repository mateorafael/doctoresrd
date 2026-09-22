import type { Lang } from "../i18n/dict";

const HHMM_RE = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/;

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
 * Does not mutate or convert storage/API values — display only.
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
  return format12(d.getHours(), d.getMinutes(), lang);
}

/** Date (locale) + 12-hour time for booking / slot datetime displays. */
export function formatDateTime(iso: string, lang: Lang): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const locale = lang === "es" ? "es-DO" : "en-US";
  const datePart = d.toLocaleDateString(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
  return `${datePart}, ${formatTime(iso, lang)}`;
}
