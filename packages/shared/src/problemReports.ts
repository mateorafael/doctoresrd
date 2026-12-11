/**
 * "Reportar problema": problem reports any visitor (patient, doctor, admin)
 * can send from the site. Stored for the admin "Reportes" list and emailed to
 * the site owner.
 *
 * Pure module (no imports) so apps/web can keep a byte-identical mirror in
 * src/utils/problemReports.ts.
 */

export const PROBLEM_REPORT_TYPES = [
  "page_error",
  "appointment",
  "payment",
  "doctor_profile",
  "other",
  "access_misuse",
] as const;

/** Report type. */
export type ProblemReportType = (typeof PROBLEM_REPORT_TYPES)[number];

/** Report type labels. */
export const PROBLEM_REPORT_TYPE_LABELS: Record<
  "es" | "en",
  Record<ProblemReportType, string>
> = {
  es: {
    page_error: "Error en la página",
    appointment: "Problema con una cita",
    payment: "Pago",
    doctor_profile: "Perfil de un médico",
    other: "Otro",
    access_misuse: "Acceso indebido a mi historial",
  },
  en: {
    page_error: "Error on the page",
    appointment: "Problem with an appointment",
    payment: "Payment",
    doctor_profile: "A doctor's profile",
    other: "Other",
    access_misuse: "Improper access to my record",
  },
};

/** Min description length. */
export const REPORT_DESCRIPTION_MIN_LENGTH = 10;
/** Max description length. */
export const REPORT_DESCRIPTION_MAX_LENGTH = 2000;
/** Max email length. */
export const REPORT_EMAIL_MAX_LENGTH = 254;
/** Max page URL length. */
export const REPORT_PAGE_URL_MAX_LENGTH = 2000;
/** Max user agent length. */
export const REPORT_USER_AGENT_MAX_LENGTH = 512;
/** Hidden form field real users never fill in (bots do). */
export const REPORT_HONEYPOT_FIELD = "website";

/** Report input. */
export type ProblemReportInput = {
  type: ProblemReportType;
  description: string;
  contactEmail?: string;
  pageUrl?: string;
  userAgent?: string;
};

/** Stored report. */
export type ProblemReport = ProblemReportInput & {
  id: string;
  /** Logged-in user at submit time (from the Bearer token, never the body). */
  userId?: string;
  userRole?: "doctor" | "admin" | "patient" | "pharmacy" | "laboratory";
  resolved: boolean;
  resolvedAt?: string | null;
  createdAt: string;
};

/** Validation errors. */
export type ProblemReportErrorCode =
  | "INVALID_REPORT_TYPE"
  | "DESCRIPTION_TOO_SHORT"
  | "DESCRIPTION_TOO_LONG"
  | "INVALID_CONTACT_EMAIL";

/** Validation result. */
export type ValidateProblemReportResult =
  | { ok: true; value: ProblemReportInput }
  | { ok: false; code: ProblemReportErrorCode; field: string; error: string };

const REPORT_EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

/** True for a report type. */
export function isProblemReportType(value: unknown): value is ProblemReportType {
  return (
    typeof value === "string" &&
    (PROBLEM_REPORT_TYPES as readonly string[]).includes(value)
  );
}

/** Label of a report type. */
export function problemReportTypeLabel(
  type: string,
  lang: "es" | "en" = "es"
): string {
  return isProblemReportType(type) ? PROBLEM_REPORT_TYPE_LABELS[lang][type] : type;
}

/** Trimmed text up to max, undefined when empty. */
function optionalText(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const v = value.trim().slice(0, max);
  return v || undefined;
}

/** Absolute http(s) URL without credentials or whitespace/control characters. */
export function isHttpPageUrl(raw: string): boolean {
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\s]/.test(raw)) return false;
  try {
    const u = new URL(raw);
    return (u.protocol === "http:" || u.protocol === "https:") && !u.username && !u.password;
  } catch {
    return false;
  }
}

/** Validates + normalizes a report submission (same rules on web and API). */
export function validateProblemReport(raw: unknown): ValidateProblemReportResult {
  const body = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;

  if (!isProblemReportType(body.type)) {
    return {
      ok: false,
      code: "INVALID_REPORT_TYPE",
      field: "type",
      error: "Elige el tipo de problema.",
    };
  }

  const description = typeof body.description === "string" ? body.description.trim() : "";
  if (description.length < REPORT_DESCRIPTION_MIN_LENGTH) {
    return {
      ok: false,
      code: "DESCRIPTION_TOO_SHORT",
      field: "description",
      error: `Describe el problema (mínimo ${REPORT_DESCRIPTION_MIN_LENGTH} caracteres).`,
    };
  }
  if (description.length > REPORT_DESCRIPTION_MAX_LENGTH) {
    return {
      ok: false,
      code: "DESCRIPTION_TOO_LONG",
      field: "description",
      error: `La descripción no puede pasar de ${REPORT_DESCRIPTION_MAX_LENGTH} caracteres.`,
    };
  }

  const rawEmail = typeof body.contactEmail === "string" ? body.contactEmail.trim() : "";
  if (
    rawEmail &&
    (rawEmail.length > REPORT_EMAIL_MAX_LENGTH || !REPORT_EMAIL_RE.test(rawEmail))
  ) {
    return {
      ok: false,
      code: "INVALID_CONTACT_EMAIL",
      field: "contactEmail",
      error: "El email de contacto no es válido (o déjalo vacío).",
    };
  }

  // Only absolute http(s) page URLs are kept: the admin panel renders it as a link,
  // so "javascript:…" or "data:…" values must never be stored.
  const pageUrlText = optionalText(body.pageUrl, REPORT_PAGE_URL_MAX_LENGTH);
  const pageUrl = pageUrlText && isHttpPageUrl(pageUrlText) ? pageUrlText : undefined;
  const userAgent = optionalText(body.userAgent, REPORT_USER_AGENT_MAX_LENGTH);
  return {
    ok: true,
    value: {
      type: body.type,
      description,
      ...(rawEmail ? { contactEmail: rawEmail } : {}),
      ...(pageUrl ? { pageUrl } : {}),
      ...(userAgent ? { userAgent } : {}),
    },
  };
}

/** True when the hidden honeypot field was filled in (treat as a bot). */
export function isProblemReportHoneypotHit(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false;
  const v = (raw as Record<string, unknown>)[REPORT_HONEYPOT_FIELD];
  return typeof v === "string" ? v.trim().length > 0 : v !== undefined && v !== null && v !== "";
}
