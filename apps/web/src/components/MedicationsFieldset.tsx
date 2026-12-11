/**
 * Medication lines of a prescription (receta), shared by the doctor's record form
 * (AddRecordEntryForm) and the auxiliar's "Preparar documento" form (FirmasPage).
 *
 * Every line has the same fields the API validates in `parseMedications`
 * (apps/api/src/routes/records.ts): all are required except "Indicaciones".
 * Keeping one component guarantees both forms always send the full schema.
 */
import { useI18n } from "../i18n/context";
import type { DictKey } from "../i18n/dict";
import { PRESCRIPTION_MEDICATION_FIELDS, PRESCRIPTION_MEDICATION_REQUIRED, RECORD_LIMITS, type PrescriptionMedication } from "../utils/emr";

/** A blank medication line (copy it with `{ ...EMPTY_MED }` before editing). */
export const EMPTY_MED: PrescriptionMedication = {
  name: "",
  concentration: "",
  form: "",
  dose: "",
  frequency: "",
  duration: "",
  quantity: "",
  instructions: "",
};

/** i18n label of each medication field. */
const MED_LABEL: Record<keyof PrescriptionMedication, DictKey> = {
  name: "medName",
  concentration: "medConcentration",
  form: "medForm",
  dose: "medDose",
  frequency: "medFrequency",
  duration: "medDuration",
  quantity: "medQuantity",
  instructions: "medInstructionsOptional",
};

/** Example values shown as placeholders (a typical Dominican receta line). */
const MED_PLACEHOLDER: Record<keyof PrescriptionMedication, string> = {
  name: "Amoxicilina",
  concentration: "500 mg",
  form: "Cápsula",
  dose: "1 cápsula",
  frequency: "cada 8 horas",
  duration: "7 días",
  quantity: "21 cápsulas",
  instructions: "Tomar con alimentos",
};

/** True when every required field of every line is filled in. */
export function medicationsComplete(meds: readonly PrescriptionMedication[]): boolean {
  return meds.length > 0 && meds.every((m) => PRESCRIPTION_MEDICATION_REQUIRED.every((k) => m[k].trim() !== ""));
}

/**
 * Controlled editor for the medication lines: one grid of inputs per line, plus
 * "add" / "remove" buttons within RECORD_LIMITS.medications.
 */
export function MedicationsFieldset({
  meds,
  onChange,
}: {
  meds: PrescriptionMedication[];
  onChange: (next: PrescriptionMedication[]) => void;
}) {
  const { t } = useI18n();
  /** Updates one field of one line, leaving the other lines untouched. */
  const setMed = (i: number, k: keyof PrescriptionMedication, v: string) =>
    onChange(meds.map((m, j) => (j === i ? { ...m, [k]: v } : m)));

  return (
    <fieldset className="record-meds">
      <legend>{t("rxMedications")}</legend>
      {meds.map((m, i) => (
        // Lines have no stable id and are only appended/removed by the user, so the index is the key.
        <div key={i} className="record-med" data-med-index={i}>
          <div className="record-med__grid">
            {PRESCRIPTION_MEDICATION_FIELDS.map((k) => (
              <label key={k} className={k === "instructions" || k === "name" ? "record-med__wide" : undefined}>
                {t(MED_LABEL[k])}
                <input
                  name={`med-${i}-${k}`}
                  required={PRESCRIPTION_MEDICATION_REQUIRED.includes(k)}
                  maxLength={k === "instructions" ? RECORD_LIMITS.instructions : RECORD_LIMITS.field}
                  placeholder={MED_PLACEHOLDER[k]}
                  value={m[k]}
                  onChange={(e) => setMed(i, k, e.target.value)}
                />
              </label>
            ))}
          </div>
          {meds.length > 1 && (
            <button type="button" className="btn btn-secondary btn-small" onClick={() => onChange(meds.filter((_, j) => j !== i))}>
              {t("rxRemoveMedication")}
            </button>
          )}
        </div>
      ))}
      {meds.length < RECORD_LIMITS.medications && (
        <button type="button" className="btn btn-secondary btn-small" onClick={() => onChange([...meds, { ...EMPTY_MED }])}>
          + {t("rxAddMedication")}
        </button>
      )}
    </fieldset>
  );
}
