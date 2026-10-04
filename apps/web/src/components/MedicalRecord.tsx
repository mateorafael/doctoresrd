/**
 * EMR phase 2 — the expediente as a color-coded, expandable list (newest first).
 * Click an entry to expand it, click again to collapse. Each entry shows type,
 * date/time and author; expanded: content, type-specific details (receta
 * medications, vaccine dose/lot), attachments and the "Firmado por …" line.
 * Entries are never edited or deleted: corrections are linked entries.
 */
import { useState } from "react";
import { ApiError } from "../api/client";
import { emrApi, saveBlob } from "../api/emr";
import { useI18n } from "../i18n/context";
import { StatusMessage } from "./StatusMessage";
import type { Lang } from "../i18n/dict";
import { formatDateTime } from "../utils/formatTime";
import { RECORD_ENTRY_TYPES, signedByLine, type RecordEntry, type RecordEntryType } from "../utils/emr";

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
};

export function RecordEntryList({ entries, token, canAmend, onAmend, initiallyOpen = [] }: Props) {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState<Set<string>>(() => new Set(initiallyOpen));
  const [error, setError] = useState<string | null>(null);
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

  if (entries.length === 0) return <p className="muted">{t("recordEmpty")}</p>;

  return (
    <>
      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      <ol className="record-list">
        {entries.map((e) => {
          const meta = RECORD_ENTRY_TYPES[e.type];
          const isOpen = open.has(e.id);
          const label = entryTypeLabel(e.type, lang);
          const amendedBy = e.amendedByEntryIds.map((id) => byId.get(id)).filter(Boolean) as RecordEntry[];
          const corrects = e.amendsEntryId ? byId.get(e.amendsEntryId) : undefined;
          return (
            <li
              key={e.id}
              className={`record-item record-item--${e.type}${isOpen ? " is-open" : ""}${e.amendedByEntryIds.length ? " is-amended" : ""}`}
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
                {e.amendedByEntryIds.length > 0 && (
                  <span className="record-badge record-badge--amended">{t("entryAmended")}</span>
                )}
                {e.amendsEntryId && <span className="record-badge">{t("entryIsCorrection")}</span>}
                <span className="record-item__chevron" aria-hidden>
                  {isOpen ? "▾" : "▸"}
                </span>
              </button>
              {isOpen && (
                <div className="record-item__body" id={`entry-${e.id}`}>
                  {e.amendedByEntryIds.length > 0 && (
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
                          📎 {a.fileName} ({Math.max(1, Math.round(a.byteSize / 1024))} KB)
                        </button>
                      ))}
                    </div>
                  )}
                  <p className="record-signed">✔ {t("signedBy").replace("{who}", signedByLine(e))}</p>
                  <div className="record-actions">
                    {e.type === "prescription" && (
                      <button type="button" className="btn btn-primary btn-small" onClick={() => void download("pdf", e)}>
                        {t("downloadPdf")}
                      </button>
                    )}
                    {onAmend && canAmend?.(e) && (
                      <button type="button" className="btn btn-secondary btn-small" onClick={() => onAmend(e)}>
                        {t("entryAmend")}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </>
  );
}

function EntryDetails({ entry: e }: { entry: RecordEntry }) {
  const { t } = useI18n();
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
    </>
  );
}
