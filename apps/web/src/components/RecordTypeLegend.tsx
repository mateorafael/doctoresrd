/**
 * Color legend of record entry types.
 */
import { useI18n } from "../i18n/context";
import { RECORD_ENTRY_TYPES, type RecordEntryType } from "../utils/emr";

/** Color key of the (phase 2) record entry types, shown with the empty history. */
export function RecordTypeLegend() {
  const { t, lang } = useI18n();
  return (
    <div className="record-legend" aria-label={t("recordLegend")}>
      {(Object.keys(RECORD_ENTRY_TYPES) as RecordEntryType[]).map((k) => (
        <span key={k} className="record-legend__item" style={{ borderLeftColor: RECORD_ENTRY_TYPES[k].color }}>
          {lang === "es" ? RECORD_ENTRY_TYPES[k].labelEs : RECORD_ENTRY_TYPES[k].labelEn}
        </span>
      ))}
    </div>
  );
}
