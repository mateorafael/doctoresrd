/**
 * Doctors only (verified + paying — the API re-checks): add / remove the patient
 * header tags (allergies, continuous medications, conditions). Type a tag, pick
 * the category, "Agregar"; remove with the ×; "Guardar etiquetas" sends each
 * change (one logged API call per add / remove, kept in the tag history).
 */
import { useState, type FormEvent } from "react";
import { ApiError } from "../api/client";
import { emrApi } from "../api/emr";
import { useI18n } from "../i18n/context";
import type { DictKey } from "../i18n/dict";
import {
  PATIENT_TAG_CATEGORIES,
  normalizePatientTag,
  sameTag,
  type PatientLookupResult,
  type PatientTagCategory,
} from "../utils/emr";
import { StatusMessage } from "./StatusMessage";

const TAG_CATEGORY_LABEL: Record<PatientTagCategory, DictKey> = {
  allergy: "tagAllergy",
  medication: "tagMedication",
  condition: "tagCondition",
};

type Tags = Pick<PatientLookupResult, "allergies" | "continuousMedications" | "medicalConditions">;
type TagDraft = Record<PatientTagCategory, string[]>;
type TagOp = { action: "add" | "remove"; category: PatientTagCategory; tag: string };

/** Form state from current tags. */
export function draftFrom(p: Tags): TagDraft {
  return {
    allergy: [...(p.allergies ?? [])],
    medication: [...(p.continuousMedications ?? [])],
    condition: [...(p.medicalConditions ?? [])],
  };
}

/** Removals first, then additions (so "remove X, add x" is a rename). */
export function diffTags(before: TagDraft, after: TagDraft): TagOp[] {
  const ops: TagOp[] = [];
  for (const category of PATIENT_TAG_CATEGORIES) {
    for (const tag of before[category]) {
      if (!after[category].some((x) => x === tag)) ops.push({ action: "remove", category, tag });
    }
  }
  for (const category of PATIENT_TAG_CATEGORIES) {
    for (const tag of after[category]) {
      if (!before[category].some((x) => x === tag)) ops.push({ action: "add", category, tag });
    }
  }
  return ops;
}

type Props = {
  token: string;
  patientId: string;
  patient: Tags;
  /** Latest patient after the saves (tags + "Actualizado por"). */
  onSaved: (p: PatientLookupResult) => void;
  onClose: () => void;
};

/** "Editar etiquetas": only doctors add or remove allergy, medication and condition tags. */
export function PatientTagEditor({ token, patientId, patient, onSaved, onClose }: Props) {
  const { t } = useI18n();
  const [initial] = useState<TagDraft>(() => draftFrom(patient));
  const [draft, setDraft] = useState<TagDraft>(() => draftFrom(patient));
  const [text, setText] = useState("");
  const [category, setCategory] = useState<PatientTagCategory>("allergy");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function onAdd(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const tag = normalizePatientTag(text);
    if (!tag) {
      setError(t("bioListHint"));
      return;
    }
    if (draft[category].some((x) => sameTag(x, tag))) {
      setError(t("tagsDuplicate"));
      return;
    }
    setDraft((d) => ({ ...d, [category]: [...d[category], tag] }));
    setText("");
  }

  function remove(cat: PatientTagCategory, tag: string) {
    setDraft((d) => ({ ...d, [cat]: d[cat].filter((x) => x !== tag) }));
  }

  async function save() {
    const ops = diffTags(initial, draft);
    if (ops.length === 0) {
      setError(t("tagsNoChanges"));
      return;
    }
    setBusy(true);
    setError(null);
    let latest: PatientLookupResult | null = null;
    try {
      for (const op of ops) {
        const fn = op.action === "add" ? emrApi.addPatientTag : emrApi.removePatientTag;
        latest = (await fn(token, patientId, op.category, op.tag)).patient;
      }
      onSaved(latest!);
      onClose();
    } catch (err) {
      // Earlier changes are saved (and logged); show what's there now.
      if (latest) onSaved(latest);
      setError(t("tagsPartialError").replace("{error}", err instanceof ApiError ? err.message : t("errorGeneric")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card tag-editor" aria-label={t("tagsEditTitle")} data-testid="tag-editor">
      <h3 className="section-title">{t("tagsEditTitle")}</h3>
      <p className="muted small">{t("tagsEditHelp")}</p>
      <form className="tag-editor__add" onSubmit={onAdd} aria-label={t("tagsAdd")}>
        <label>
          {t("tagsNew")}
          <input value={text} maxLength={80} onChange={(e) => setText(e.target.value)} placeholder="Penicilina" />
        </label>
        <label>
          {t("tagsCategory")}
          <select value={category} onChange={(e) => setCategory(e.target.value as PatientTagCategory)}>
            {PATIENT_TAG_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {t(TAG_CATEGORY_LABEL[c])}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="btn btn-secondary">
          {t("tagsAdd")}
        </button>
      </form>
      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      {PATIENT_TAG_CATEGORIES.map((c) => (
        <div key={c} className="tag-editor__group" data-category={c}>
          <strong>{t(TAG_CATEGORY_LABEL[c])}</strong>
          {draft[c].length === 0 ? (
            <span className="muted small"> {t("tagsNone")}</span>
          ) : (
            <ul className="patient-tags">
              {draft[c].map((tag) => (
                <li key={tag} className={`patient-tag patient-tag--${c}`} data-tag={c}>
                  {tag}
                  <button
                    type="button"
                    className="patient-tag__remove"
                    aria-label={t("tagsRemove").replace("{tag}", tag)}
                    title={t("tagsRemove").replace("{tag}", tag)}
                    onClick={() => remove(c, tag)}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
      <div className="record-actions">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void save()}>
          {busy ? t("loading") : t("tagsSave")}
        </button>
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>
          {t("entryCancel")}
        </button>
      </div>
    </section>
  );
}
