/**
 * EMR phase 2 — the expediente as a color-coded, expandable list (newest first).
 * Click an entry to expand it, click again to collapse. Each entry shows type,
 * date/time and author; expanded: content, type-specific details (receta
 * medications, vaccine dose/lot), attachments and the "Firmado por …" line.
 * Entries are never edited or deleted: corrections are linked entries.
 * Phase 4: a dispensed receta can be corrected too; it then shows "Anulada"
 * (the correction is the valid one) and the pharmacy that dispensed it is alerted.
 */
import { CodedNote } from "./CodeSuggestions";
import { useState } from "react";
import { LAB_RESULTS_CODE_MAX, LAB_RESULTS_NOTE_MAX, LAB_RESULTS_URL_MAX, normalizeLabResultsUrl } from "../utils/emr";
import { ApiError } from "../api/client";
import { emrApi, saveBlob } from "../api/emr";
import { useI18n } from "../i18n/context";
import { StatusMessage } from "./StatusMessage";
import type { Lang } from "../i18n/dict";
import { formatDate, formatDateTime } from "../utils/formatTime";
import { DENTAL_IMAGE_KIND_LABELS, DENTAL_PROCEDURE_LABELS, dentalTeethLabel } from "../utils/dental";
import { LAB_ORDER_URGENCY_LABELS, RECORD_ENTRY_TYPES, isDispensable, isProcessable, isVoidedPrescription, signedByLine, type RecordEntry, type RecordEntryType } from "../utils/emr";
import { Icon } from "./Icon";

/** Label of an entry type. */
export function entryTypeLabel(type: RecordEntryType, lang: Lang): string {
  const meta = RECORD_ENTRY_TYPES[type];
  return lang === "es" ? meta.labelEs : meta.labelEn;
}

type Props = {
  entries: RecordEntry[];
  /** Token used for PDF / attachment downloads (each download is logged by the API). */
  token: string;
  /** Show "Corregir" on entries signed by this account. */
  canAmend?: (entry: RecordEntry) => boolean;
  onAmend?: (entry: RecordEntry) => void;
  /** Initially expanded entry ids (tests / deep links). */
  initiallyOpen?: string[];
  /** Pharmacy (verified + paying): may mark prescriptions dispensed. */
  canFulfill?: boolean;
  /** Called with the updated entry after a successful dispense (reload the record). */
  onFulfilled?: (entry: RecordEntry) => void;
};

/** List of record entries (signed entries are read-only; the signer can add a correction). */
export function RecordEntryList({ entries, token, canAmend, onAmend, initiallyOpen = [], canFulfill = false, onFulfilled }: Props) {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState<Set<string>>(() => new Set(initiallyOpen));
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const byId = new Map(entries.map((e) => [e.id, e]));

  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  async function download(kind: "pdf" | "file", e: RecordEntry, attId?: string, name?: string) {
    setError(null);
    try {
      const { blob, fileName } =
        kind === "pdf" ? await emrApi.prescriptionPdf(token, e.id) : await emrApi.attachment(token, e.id, attId!);
      saveBlob(blob, fileName ?? name ?? "archivo");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
    }
  }

  const [lr, setLr] = useState({ url: "", code: "", note: "" });

  async function dispense(e: RecordEntry) {
    setError(null);
    setNotice(null);
    setBusy(e.id);
    try {
      let results: { resultsUrl?: string; accessCode?: string; note?: string } | undefined;
      if (e.type === "lab_order") {
        const url = lr.url.trim();
        if (url && !normalizeLabResultsUrl(url)) {
          setError(t("loResultsUrlInvalid"));
          return;
        }
        results = { resultsUrl: url, accessCode: lr.code.trim(), note: lr.note.trim() };
      }
      const updated = await emrApi.fulfillPrescription(token, e.id, results);
      setLr({ url: "", code: "", note: "" });
      setConfirming(null);
      setNotice(t(e.type === "lab_order" ? "loProcessedOk" : "rxDispensedOk"));
      onFulfilled?.(updated);
    } catch (err) {
      setConfirming(null);
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
      // Someone else may have dispensed it meanwhile: refresh to show who.
      if (err instanceof ApiError && err.status === 409) onFulfilled?.(e);
    } finally {
      setBusy(null);
    }
  }

  if (entries.length === 0) return <p className="muted">{t("recordEmpty")}</p>;

  return (
    <>
      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      {notice && <StatusMessage kind="success">{notice}</StatusMessage>}
      <ol className="record-list">
        {entries.map((e) => {
          const meta = RECORD_ENTRY_TYPES[e.type];
          const isOpen = open.has(e.id);
          const label = entryTypeLabel(e.type, lang);
          const amendedBy = e.amendedByEntryIds.map((id) => byId.get(id)).filter(Boolean) as RecordEntry[];
          const corrects = e.amendsEntryId ? byId.get(e.amendsEntryId) : undefined;
          const voided = isVoidedPrescription(e);
          const latestCorrection = amendedBy.length > 0 ? amendedBy[amendedBy.length - 1]! : undefined;
          return (
            <li
              key={e.id}
              className={`record-item record-item--${e.type}${isOpen ? " is-open" : ""}${e.amendedByEntryIds.length ? " is-amended" : ""}${voided ? " record-item--voided" : ""}`}
              style={{ borderLeftColor: meta.color }}
              data-entry-id={e.id}
              data-entry-type={e.type}
            >
              <button
                type="button"
                className="record-item__head"
                aria-expanded={isOpen}
                aria-controls={`entry-${e.id}`}
                title={isOpen ? t("entryHide") : t("entryShow")}
                onClick={() => toggle(e.id)}
              >
                <span className="record-item__type" style={{ background: meta.color }}>
                  {label}
                </span>
                <span className="record-item__title">{e.title}</span>
                <span className="record-item__meta">
                  <time dateTime={e.occurredAt}>{formatDateTime(e.occurredAt, lang)}</time>
                  <span>{t("entryBy").replace("{who}", e.signedByName)}</span>
                </span>
                {voided ? (
                  <span className="record-badge record-badge--voided" data-testid="voided-badge">
                    {t("entryVoided")}
                  </span>
                ) : (
                  e.amendedByEntryIds.length > 0 && (
                    <span className="record-badge record-badge--amended">{t("entryAmended")}</span>
                  )
                )}
                {e.amendsEntryId && <span className="record-badge">{t("entryIsCorrection")}</span>}
                {e.fulfilledAt && (
                  <span className="record-badge record-badge--dispensed">{e.type === "lab_order" ? t("loProcessed") : t("rxDispensed")}</span>
                )}
                <span className="record-item__chevron" aria-hidden>
                  {isOpen ? "▾" : "▸"}
                </span>
              </button>
              {isOpen && (
                <div className="record-item__body" id={`entry-${e.id}`}>
                  {voided && (
                    <p className="record-note record-note--voided" role="alert" data-testid="voided-note">
                      <Icon name="alert" />{" "}
                      {t("entryVoidedNote").replace(
                        "{date}",
                        latestCorrection ? formatDateTime(latestCorrection.createdAt, lang) : "—"
                      )}
                    </p>
                  )}
                  {!voided && e.amendedByEntryIds.length > 0 && (
                    <p className="record-note record-note--warn">
                      {amendedBy.length > 0
                        ? t("entryCorrectedBy").replace("{date}", formatDateTime(amendedBy[amendedBy.length - 1]!.createdAt, lang))
                        : t("entryAmended")}
                    </p>
                  )}
                  {e.amendsEntryId && (
                    <p className="record-note">
                      {t("entryCorrects").replace(
                        "{date}",
                        corrects ? formatDateTime(corrects.occurredAt, lang) : e.amendsEntryId
                      )}
                    </p>
                  )}
                  {e.fulfilledAt && (
                    <p className="record-note record-note--dispensed" data-testid="dispensed-line">
                      <Icon name="check" />{" "}
                      {t(e.type === "lab_order" ? "loProcessedBy" : "rxDispensedBy")
                        .replace("{who}", e.fulfilledByName ?? "—")
                        .replace("{date}", formatDateTime(e.fulfilledAt, lang))}
                    </p>
                  )}
                  {e.type === "lab_order" && e.labResults && <LabResultsBlock r={e.labResults} />}
                  {canFulfill && (e.type === "prescription" || e.type === "lab_order") && !e.fulfilledAt && e.amendedByEntryIds.length > 0 && (
                    <p className="record-note record-note--warn">{t(e.type === "lab_order" ? "loCorrectedNoProcess" : "rxCorrectedNoDispense")}</p>
                  )}
                  <EntryDetails entry={e} />
                  {e.attachments.length > 0 && (
                    <div className="record-attachments">
                      <strong>{t("attachments")}:</strong>
                      {e.attachments.map((a) => (
                        <button
                          key={a.id}
                          type="button"
                          className="btn btn-secondary btn-small"
                          onClick={() => void download("file", e, a.id, a.fileName)}
                        >
                          <Icon name="paperclip" /> {a.fileName} ({Math.max(1, Math.round(a.byteSize / 1024))} KB)
                        </button>
                      ))}
                    </div>
                  )}
                  <p className="record-signed"><Icon name="check" /> {t("signedBy").replace("{who}", signedByLine(e))}</p>
                  <div className="record-actions">
                    {(e.type === "prescription" || e.type === "lab_order" || e.type === "dental_note" || e.type === "dental_images") && (
                      <button type="button" className="btn btn-primary btn-small" onClick={() => void download("pdf", e)}>
                        {e.type === "lab_order" ? t("loDownloadPdf") : e.type === "dental_note" ? t("dentalDownloadPdf") : e.type === "dental_images" ? t("dentalImagesDownloadPdf") : t("downloadPdf")}
                      </button>
                    )}
                    {canFulfill && (isDispensable(e) || isProcessable(e)) && confirming !== e.id && (
                      <button
                        type="button"
                        className="btn btn-primary btn-small"
                        onClick={() => {
                          setNotice(null);
                          setConfirming(e.id);
                        }}
                      >
                        {t(e.type === "lab_order" ? "loProcess" : "rxDispense")}
                      </button>
                    )}
                    {onAmend && canAmend?.(e) && (
                      <button type="button" className="btn btn-secondary btn-small" onClick={() => onAmend(e)}>
                        {t("entryAmend")}
                      </button>
                    )}
                  </div>
                  {canFulfill && confirming === e.id && (isDispensable(e) || isProcessable(e)) && (
                    <div className="record-dispense-confirm" role="group" aria-label={t(e.type === "lab_order" ? "loProcess" : "rxDispense")}>
                      {e.type === "lab_order" && (
                        <div className="lab-results-fields" style={{ display: "grid", gap: 8, width: "100%" }}>
                          <label className="field">
                            <span>{t("loResultsUrl")}</span>
                            <input type="url" inputMode="url" placeholder="https://" maxLength={LAB_RESULTS_URL_MAX} value={lr.url} onChange={(ev) => setLr({ ...lr, url: ev.target.value })} />
                            <small className="muted">{t("loResultsUrlHint")}</small>
                          </label>
                          <label className="field">
                            <span>{t("loResultsCode")}</span>
                            <input type="text" autoComplete="off" maxLength={LAB_RESULTS_CODE_MAX} value={lr.code} onChange={(ev) => setLr({ ...lr, code: ev.target.value })} />
                          </label>
                          <label className="field">
                            <span>{t("loResultsNote")}</span>
                            <textarea rows={2} maxLength={LAB_RESULTS_NOTE_MAX} value={lr.note} onChange={(ev) => setLr({ ...lr, note: ev.target.value })} />
                          </label>
                        </div>
                      )}
                      <span>{t(e.type === "lab_order" ? "loProcessConfirm" : "rxDispenseConfirm")}</span>
                      <button type="button" className="btn btn-primary btn-small" disabled={busy === e.id} onClick={() => void dispense(e)}>
                        {busy === e.id ? t("loading") : t(e.type === "lab_order" ? "loProcessYes" : "rxDispenseYes")}
                      </button>
                      <button type="button" className="btn btn-secondary btn-small" disabled={busy === e.id} onClick={() => setConfirming(null)}>
                        {t("entryCancel")}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </>
  );
}

/** Lab results table. */
function LabResultsBlock({ r }: { r: NonNullable<RecordEntry["labResults"]> }) {
  const { t } = useI18n();
  const url = r.url ? normalizeLabResultsUrl(r.url) : null;
  return (
    <div className="record-note" data-testid="lab-results">
      {url && (
        <p>
          <a href={url} target="_blank" rel="noopener noreferrer nofollow" className="btn btn-secondary btn-small">
            {t("loResultsOpen")} ↗
          </a>
        </p>
      )}
      {r.accessCode && (
        <p>
          <strong>{t("loResultsCodeLabel")}:</strong> <code>{r.accessCode}</code>
        </p>
      )}
      {r.note && <p style={{ whiteSpace: "pre-wrap" }}>{r.note}</p>}
    </div>
  );
}

/** Details of one entry. */
function EntryDetails({ entry: e }: { entry: RecordEntry }) {
  const { t, lang } = useI18n();
  const d = e.data;
  return (
    <>
      {d.kind === "prescription" && (
        <div className="record-rx">
          {d.diagnosis && (
            <p>
              <strong>{t("rxDiagnosis")}:</strong> {d.diagnosis}
            </p>
          )}
          <p className="small muted">
            {d.prescriber.specialty ? `${d.prescriber.specialty} · ` : ""}
            {d.prescriber.institutionName} — {d.prescriber.institutionAddress}
            {d.prescriber.phone ? ` · ${d.prescriber.phone}` : ""}
          </p>
          <ol className="record-rx__meds">
            {d.medications.map((m, i) => (
              <li key={i}>
                <strong>
                  {m.name} {m.concentration}
                </strong>{" "}
                — {m.form}
                <div className="small">
                  {t("medDose")}: {m.dose} · {t("medFrequency")}: {m.frequency} · {t("medDuration")}: {m.duration} ·{" "}
                  {t("medQuantity")}: {m.quantity}
                </div>
                {m.instructions && (
                  <div className="small muted">
                    {t("medInstructions")}: {m.instructions}
                  </div>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}
      {d.kind === "lab_order" && (
        <div className="record-rx record-lab-order" data-testid="lab-order-details">
          <p>
            <strong>{t("loReason")}:</strong> {d.reason}
          </p>
          <p>
            <strong>{t("loUrgency")}:</strong>{" "}
            <span className={`lab-urgency lab-urgency--${d.urgency}`}>{LAB_ORDER_URGENCY_LABELS[d.urgency][lang]}</span>
            {d.fasting ? ` · ${t("loFasting")}` : ""}
          </p>
          <p className="small muted">
            {d.prescriber.specialty ? `${d.prescriber.specialty} · ` : ""}
            {d.prescriber.institutionName} — {d.prescriber.institutionAddress}
            {d.prescriber.phone ? ` · ${d.prescriber.phone}` : ""}
          </p>
          <ol className="record-rx__meds">
            {d.tests.map((x, i) => (
              <li key={i}>
                <strong>{x.name}</strong>
              </li>
            ))}
          </ol>
        </div>
      )}
      {d.kind === "dental_note" && (
        <div className="record-dental" data-testid="dental-note-details">
          <p>
            <strong>{t("dentalProcedure")}:</strong> {d.procedure === "otro" ? d.procedureOther : DENTAL_PROCEDURE_LABELS[d.procedure][lang]}
          </p>
          {d.teeth.length > 0 && (
            <p>
              <strong>{t("dentalTeethFdi")}:</strong> <span data-testid="dental-teeth">{dentalTeethLabel(d.teeth)}</span>
            </p>
          )}
          {d.diagnosis && (
            <p>
              <strong>{t("dentalDiagnosis")}:</strong> {d.diagnosis}
            </p>
          )}
          {d.plan && (
            <p>
              <strong>{t("dentalPlan")}:</strong> {d.plan}
            </p>
          )}
          {d.nextVisit && (
            <p>
              <strong>{t("dentalNextVisit")}:</strong> {formatDate(d.nextVisit, lang)}
            </p>
          )}
        </div>
      )}
      {d.kind === "dental_images" && (
        <div className="record-dental" data-testid="dental-images-details">
          <p>
            <strong>{t("dentalImageKind")}:</strong> {DENTAL_IMAGE_KIND_LABELS[d.imageKind][lang]}
          </p>
          {d.teeth.length > 0 && (
            <p>
              <strong>{t("dentalTeethFdi")}:</strong> <span data-testid="dental-teeth">{dentalTeethLabel(d.teeth)}</span>
            </p>
          )}
        </div>
      )}
      {d.kind === "vaccination" && (d.doseLabel || d.lot) && (
        <p>
          {d.doseLabel && (
            <>
              <strong>{t("vacDoseLabel")}:</strong> {d.doseLabel}
            </>
          )}
          {d.doseLabel && d.lot ? " · " : ""}
          {d.lot && (
            <>
              <strong>{t("vacLotLabel")}:</strong> {d.lot}
            </>
          )}
        </p>
      )}
      {e.body && <p className="record-item__text">{e.body}</p>}
      <CodedNote codes={d.codes} />
    </>
  );
}
