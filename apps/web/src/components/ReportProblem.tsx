/**
 * "Reportar un problema" dialog.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type Ref,
} from "react";
import { api, ApiError } from "../api/client";
import { getAdminToken } from "../auth/adminSession";
import { getDoctorToken } from "../auth/doctorSession";
import { useI18n } from "../i18n/context";
import { fillTemplate } from "../utils/bookingCancel";
import { FREE_MODE } from "../utils/freeMode";
import {
  PROBLEM_REPORT_TYPE_LABELS,
  REPORT_DESCRIPTION_MAX_LENGTH,
  REPORT_DESCRIPTION_MIN_LENGTH,
  REPORT_EMAIL_MAX_LENGTH,
  REPORT_HONEYPOT_FIELD,
} from "../utils/problemReports";
import {
  buildReportPayload,
  emptyReportDraft,
  readLoggedInContactEmail,
  reportErrorMessage,
  reportTypeOptions,
  type ReportDraft,
} from "../utils/reportProblem";
import { StatusMessage } from "./StatusMessage";
import { useDialogFocus } from "./useDialogFocus";
import { Icon } from "./Icon";

/** Optional prefill (e.g. from the error screen: type page_error + request id). */
type ReportPrefill = Partial<Pick<ReportDraft, "type" | "description">>;

type ReportProblemContextValue = { openReportProblem: (prefill?: ReportPrefill) => void };

const ReportProblemContext = createContext<ReportProblemContextValue | null>(null);

/** Open the report dialog from anywhere under the provider (null outside it). */
export function useReportProblem(): ReportProblemContextValue | null {
  return useContext(ReportProblemContext);
}

/** Hosts the "Reportar problema" dialog; any descendant can open it. */
export function ReportProblemProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<ReportPrefill | null>(null);
  const openReportProblem = useCallback((prefill?: ReportPrefill) => setOpen(prefill ?? {}), []);
  const value = useMemo(() => ({ openReportProblem }), [openReportProblem]);
  return (
    <ReportProblemContext.Provider value={value}>
      {children}
      {open && <ReportProblemDialog prefill={open} onClose={() => setOpen(null)} />}
    </ReportProblemContext.Provider>
  );
}

/** Unobtrusive link-style button that opens the report dialog. */
export function ReportProblemButton({ className }: { className?: string }) {
  const { t } = useI18n();
  const ctx = useContext(ReportProblemContext);
  return (
    <button
      type="button"
      className={["link-button", "report-problem-link", className].filter(Boolean).join(" ")}
      onClick={() => ctx?.openReportProblem()}
      aria-haspopup="dialog"
    >
      <Icon name="flag" /> {t("reportProblem")}
    </button>
  );
}

/** Form view props. */
export type ReportProblemFormViewProps = {
  draft: ReportDraft;
  onChange: (field: keyof ReportDraft, value: string) => void;
  onSubmit: (e: FormEvent) => void;
  onClose: () => void;
  busy: boolean;
  error: string | null;
  success: boolean;
  pageUrl: string;
  /** Focus target for the first field (set by the stateful dialog). */
  firstFieldRef?: Ref<HTMLSelectElement>;
  /** The role="dialog" element (focus trap). */
  dialogRef?: Ref<HTMLDivElement>;
};

/** Presentational dialog (no side effects) — rendered server-side in tests. */
export function ReportProblemFormView({
  draft,
  onChange,
  onSubmit,
  onClose,
  busy,
  error,
  success,
  pageUrl,
  firstFieldRef,
  dialogRef,
}: ReportProblemFormViewProps) {
  const { t, lang } = useI18n();
  const labels = PROBLEM_REPORT_TYPE_LABELS[lang];
  const count = draft.description.trim().length;

  return (
    <div
      className="report-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="report-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="report-problem-title"
      >
        <div className="report-dialog__head">
          <h2 id="report-problem-title">{t("reportTitle")}</h2>
          <button
            type="button"
            className="report-dialog__close"
            onClick={onClose}
            aria-label={t("reportClose")}
          >
            ×
          </button>
        </div>

        {success ? (
          <div className="report-dialog__done">
            <StatusMessage kind="success">{t("reportSuccess")}</StatusMessage>
            <button type="button" className="btn btn-primary" onClick={onClose}>
              {t("reportClose")}
            </button>
          </div>
        ) : (
          <form className="stack-form report-form" onSubmit={onSubmit} noValidate>
            <p className="muted small report-form__intro">{t("reportIntro")}</p>
            <label>
              {t("reportType")}
              <select
                ref={firstFieldRef}
                name="type"
                value={draft.type}
                onChange={(e) => onChange("type", e.target.value)}
                required
              >
                <option value="" disabled>
                  {t("genderSelect")}
                </option>
                {reportTypeOptions(FREE_MODE).map((type) => (
                  <option key={type} value={type}>
                    {labels[type]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t("reportDescription")}
              <textarea
                name="description"
                value={draft.description}
                onChange={(e) => onChange("description", e.target.value)}
                required
                minLength={REPORT_DESCRIPTION_MIN_LENGTH}
                maxLength={REPORT_DESCRIPTION_MAX_LENGTH}
                rows={5}
              />
              <span className="report-form__meta muted small">
                <span>{t("reportDescriptionHint")}</span>
                <span className={count > 0 && count < REPORT_DESCRIPTION_MIN_LENGTH ? "report-form__count--low" : undefined}>
                  {fillTemplate(t("reportCharCount"), {
                    n: String(count),
                    max: String(REPORT_DESCRIPTION_MAX_LENGTH),
                  })}
                </span>
              </span>
            </label>
            <label>
              {t("reportContactEmail")}
              <input
                type="email"
                name="contactEmail"
                inputMode="email"
                autoComplete="email"
                maxLength={REPORT_EMAIL_MAX_LENGTH}
                value={draft.contactEmail}
                onChange={(e) => onChange("contactEmail", e.target.value)}
              />
              <span className="muted small">{t("reportContactHint")}</span>
            </label>
            {/* Honeypot: invisible to people (and screen readers); bots fill it. */}
            <div className="report-hp" aria-hidden="true">
              <label>
                Website
                <input
                  type="text"
                  name={REPORT_HONEYPOT_FIELD}
                  tabIndex={-1}
                  autoComplete="off"
                  value={draft.website}
                  onChange={(e) => onChange("website", e.target.value)}
                />
              </label>
            </div>
            {pageUrl && (
              <p className="muted small report-form__page">
                {t("reportPageLabel")}: {pageUrl}
              </p>
            )}
            {error && <StatusMessage kind="error">{error}</StatusMessage>}
            <div className="report-form__actions">
              <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
                {t("cancel")}
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? t("reportSending") : t("reportSend")}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

/** localStorage, or null when blocked. */
function safeLocalStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Stateful dialog: captures page URL + user agent, submits to POST /reports. */
function ReportProblemDialog({
  onClose,
  prefill,
}: {
  onClose: () => void;
  prefill?: ReportPrefill;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<ReportDraft>(() => ({
    ...emptyReportDraft(readLoggedInContactEmail(safeLocalStorage())),
    ...(prefill ?? {}),
  }));
  const [pageUrl] = useState(() => window.location.href);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const firstFieldRef = useRef<HTMLSelectElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  // Before the effect below focuses the first field, so the opener is remembered.
  useDialogFocus(dialogRef);

  useEffect(() => {
    firstFieldRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose]);

  function onChange(field: keyof ReportDraft, value: string) {
    setDraft((d) => ({ ...d, [field]: value }));
    setError(null);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const built = buildReportPayload(draft, {
      pageUrl,
      userAgent: navigator.userAgent,
    });
    if (!built.ok) {
      setError(reportErrorMessage(built.code, built.error, t));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.submitProblemReport(built.body, getDoctorToken() ?? getAdminToken());
      setSuccess(true);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? reportErrorMessage(err.code, err.message, t)
          : t("errorGeneric")
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <ReportProblemFormView
      draft={draft}
      onChange={onChange}
      onSubmit={onSubmit}
      onClose={onClose}
      busy={busy}
      error={error}
      success={success}
      pageUrl={pageUrl}
      firstFieldRef={firstFieldRef}
      dialogRef={dialogRef}
    />
  );
}
