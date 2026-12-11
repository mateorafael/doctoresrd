/**
 * Doctor edits education entries.
 */
import { useEffect, useState } from "react";
import { useI18n } from "../i18n/context";
import { fillTemplate } from "../utils/bookingCancel";
import { EDUCATION_MAX_ENTRIES, EDUCATION_INSTITUTION_MAX_LENGTH, EDUCATION_TITLE_MAX_LENGTH } from "../utils/education";
import {
  canAddEducationRow,
  moveEducationRow,
  newEducationRow,
  type EducationDraftRow,
} from "../utils/educationDraft";

type Props = {
  rows: EducationDraftRow[];
  onChange: (rows: EducationDraftRow[]) => void;
  /** Row index to flag as invalid (from client or API validation). */
  errorRow?: number | null;
};

/** Doctor Area "Formación": one row per university/hospital, + to add, × to remove, ↑/↓ to reorder. */
export function EducationEditor({ rows, onChange, errorRow = null }: Props) {
  const { t } = useI18n();
  const [focusKey, setFocusKey] = useState<string | null>(null);

  useEffect(() => {
    if (!focusKey) return;
    document.getElementById(`${focusKey}-institution`)?.focus();
    setFocusKey(null);
  }, [focusKey]);

  function update(index: number, patch: Partial<EducationDraftRow>) {
    onChange(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  }

  function add() {
    if (!canAddEducationRow(rows)) return;
    const row = newEducationRow();
    onChange([...rows, row]);
    setFocusKey(row.key);
  }

  function remove(index: number) {
    const next = rows.filter((_, i) => i !== index);
    onChange(next.length ? next : [newEducationRow()]);
  }

  const yearInputProps = {
    type: "text",
    inputMode: "numeric" as const,
    pattern: "[0-9]{4}",
    maxLength: 4,
    placeholder: t("educationYearPlaceholder"),
    autoComplete: "off",
  };

  return (
    <fieldset className="edu-editor">
      <legend>{t("formation")}</legend>
      <p className="muted small edu-editor-hint">{t("educationEditorHint")}</p>
      <ol className="edu-rows">
        {rows.map((row, i) => {
          const n = String(i + 1);
          const invalid = errorRow === i;
          return (
            <li key={row.key} className={`edu-row${invalid ? " edu-row--invalid" : ""}`}>
              <div className="edu-row-head">
                <span className="edu-row-num">{fillTemplate(t("educationRowLabel"), { n })}</span>
                <div className="edu-row-actions">
                  <button
                    type="button"
                    className="edu-icon-btn"
                    onClick={() => onChange(moveEducationRow(rows, i, -1))}
                    disabled={i === 0}
                    aria-label={fillTemplate(t("educationMoveUp"), { n })}
                    title={fillTemplate(t("educationMoveUp"), { n })}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="edu-icon-btn"
                    onClick={() => onChange(moveEducationRow(rows, i, 1))}
                    disabled={i === rows.length - 1}
                    aria-label={fillTemplate(t("educationMoveDown"), { n })}
                    title={fillTemplate(t("educationMoveDown"), { n })}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    className="edu-icon-btn edu-icon-btn--remove"
                    onClick={() => remove(i)}
                    aria-label={fillTemplate(t("educationRemove"), { n })}
                    title={fillTemplate(t("educationRemove"), { n })}
                  >
                    ×
                  </button>
                </div>
              </div>
              <label>
                {t("educationInstitution")}
                <input
                  id={`${row.key}-institution`}
                  value={row.institution}
                  maxLength={EDUCATION_INSTITUTION_MAX_LENGTH}
                  placeholder={t("educationInstitutionPlaceholder")}
                  aria-invalid={invalid && !row.institution.trim() ? true : undefined}
                  onChange={(e) => update(i, { institution: e.target.value })}
                />
              </label>
              <label>
                {t("educationTitle")}
                <input
                  value={row.title}
                  maxLength={EDUCATION_TITLE_MAX_LENGTH}
                  placeholder={t("educationTitlePlaceholder")}
                  onChange={(e) => update(i, { title: e.target.value })}
                />
              </label>
              <div className="edu-row-years">
                <label>
                  {t("educationStartYear")}
                  <input
                    {...yearInputProps}
                    value={row.startYear}
                    onChange={(e) => update(i, { startYear: e.target.value.replace(/\D/g, "") })}
                  />
                </label>
                <label>
                  {t("educationEndYear")}
                  <input
                    {...yearInputProps}
                    value={row.endYear}
                    onChange={(e) => update(i, { endYear: e.target.value.replace(/\D/g, "") })}
                  />
                </label>
              </div>
            </li>
          );
        })}
      </ol>
      <div className="edu-editor-footer">
        <button type="button" className="btn btn-secondary edu-add-btn" onClick={add} disabled={!canAddEducationRow(rows)}>
          <span aria-hidden>+</span> {t("educationAdd")}
        </button>
        {!canAddEducationRow(rows) ? (
          <span className="muted small">{fillTemplate(t("educationMaxReached"), { max: String(EDUCATION_MAX_ENTRIES) })}</span>
        ) : null}
      </div>
    </fieldset>
  );
}
