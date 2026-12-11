/**
 * EMR phase 3 — allergies, continuous medications and conditions as chips in the
 * patient header, for every role allowed to see the patient (incl. pharmacies).
 * Allergies come first and in red: a pharmacy must see them before dispensing.
 */
import { useI18n } from "../i18n/context";
import type { PatientLookupResult } from "../utils/emr";
import { Icon } from "./Icon";

type Tags = Partial<Pick<PatientLookupResult, "allergies" | "continuousMedications" | "medicalConditions">>;

/** Tags in the patient header. */
export function PatientTags({ patient }: { patient: Tags }) {
  const { t } = useI18n();
  const allergies = patient.allergies ?? [];
  const meds = patient.continuousMedications ?? [];
  const conditions = patient.medicalConditions ?? [];
  return (
    <ul className="patient-tags" aria-label={t("patientTags")}>
      {allergies.length === 0 && (
        <li className="patient-tag patient-tag--none" data-tag="allergy-none">
          {t("noAllergiesRecorded")}
        </li>
      )}
      {allergies.map((a) => (
        <li key={`a-${a}`} className="patient-tag patient-tag--allergy" data-tag="allergy" title={t("tagAllergy")}>
          <Icon name="alert" /> <span className="visually-hidden">{t("tagAllergy")}: </span>
          {a}
        </li>
      ))}
      {meds.map((m) => (
        <li key={`m-${m}`} className="patient-tag patient-tag--medication" data-tag="medication" title={t("tagMedication")}>
          <Icon name="pill" /> <span className="visually-hidden">{t("tagMedication")}: </span>
          {m}
        </li>
      ))}
      {conditions.map((c) => (
        <li key={`c-${c}`} className="patient-tag patient-tag--condition" data-tag="condition" title={t("tagCondition")}>
          <span className="visually-hidden">{t("tagCondition")}: </span>
          {c}
        </li>
      ))}
    </ul>
  );
}
