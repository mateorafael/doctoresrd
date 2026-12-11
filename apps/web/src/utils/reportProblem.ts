/** Pure helpers for the "Reportar problema" form (kept DOM-free for tests). */
import { DOCTOR_SUMMARY_KEY } from "../auth/doctorSession";
import type { DictKey } from "../i18n/dict";
import { dict } from "../i18n/dict";
import {
  PROBLEM_REPORT_TYPES,
  validateProblemReport,
  type ProblemReportInput,
  type ProblemReportType,
  type ValidateProblemReportResult,
} from "./problemReports";

/** Problem report form. */
export type ReportDraft = {
  type: ProblemReportType | "";
  description: string;
  contactEmail: string;
  /** Honeypot: hidden from people, bots fill it. */
  website: string;
};

/** Report types offered in the form: no "Pago" while the site is free (QA I-09). */
export function reportTypeOptions(freeMode: boolean): ProblemReportType[] {
  // access_misuse is only sent from the patient access log ("Reportar acceso indebido").
  return PROBLEM_REPORT_TYPES.filter((type) => type !== "access_misuse" && !(freeMode && type === "payment"));
}

/** Empty form. */
export function emptyReportDraft(contactEmail = ""): ReportDraft {
  return { type: "", description: "", contactEmail, website: "" };
}

/** Logged-in doctor's email (from the saved session summary), for prefill. */
export function readLoggedInContactEmail(
  storage: Pick<Storage, "getItem"> | null | undefined
): string {
  try {
    const raw = storage?.getItem(DOCTOR_SUMMARY_KEY);
    if (!raw) return "";
    const email = (JSON.parse(raw) as { email?: unknown }).email;
    return typeof email === "string" ? email : "";
  } catch {
    return "";
  }
}

/** Validates the draft + auto-captured context into the POST /reports body. */
export function buildReportPayload(
  draft: ReportDraft,
  context: { pageUrl?: string; userAgent?: string }
):
  | { ok: true; body: ProblemReportInput & { website?: string } }
  | Extract<ValidateProblemReportResult, { ok: false }> {
  const parsed = validateProblemReport({
    type: draft.type,
    description: draft.description,
    contactEmail: draft.contactEmail,
    pageUrl: context.pageUrl,
    userAgent: context.userAgent,
  });
  if (!parsed.ok) return parsed;
  return {
    ok: true,
    body: { ...parsed.value, ...(draft.website ? { website: draft.website } : {}) },
  };
}

/** Translated message for an API / validation error code, else the fallback. */
export function reportErrorMessage(
  code: string | undefined,
  fallback: string,
  t: (key: DictKey) => string
): string {
  const key = `err${code ?? ""}`;
  return code && key in dict.es ? t(key as DictKey) : fallback;
}
