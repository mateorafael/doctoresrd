/**
 * Medical record of a dependent, viewed by the guardian.
 */
import { useEffect, useState } from "react";
import { ApiError } from "../api/client";
import { emrApi } from "../api/emr";
import { useI18n } from "../i18n/context";
import type { DependentSummary, PatientRecordView } from "../utils/emr";
import { MedicalBioCard } from "./MedicalBioCard";
import { RecordEntryList } from "./MedicalRecord";
import { RecordTypeLegend } from "./RecordTypeLegend";
import { StatusMessage } from "./StatusMessage";

/** Guardian patient: a dependent's expediente, read-only (the API logs every view). */
export function DependentRecordView({ token, dep, onBack }: { token: string; dep: DependentSummary; onBack: () => void }) {
  const { t } = useI18n();
  const [record, setRecord] = useState<PatientRecordView | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setRecord(null);
    setError(null);
    emrApi
      .myDependentRecord(token, dep.id)
      .then(setRecord)
      .catch((err) => setError(err instanceof ApiError ? err.message : t("errorGeneric")));
  }, [token, dep.id, t]);

  return (
    <section className="card" aria-labelledby="dependent-record-title" data-testid="dependent-record">
      <button type="button" className="btn btn-secondary btn-small" onClick={onBack}>
        ← {t("dependentsBackToProfile")}
      </button>
      <h2 id="dependent-record-title" className="section-title">
        {t("dependentsRecordTitle").replace("{name}", dep.name)}
      </h2>
      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      {!record && !error && <StatusMessage kind="loading">{t("loading")}</StatusMessage>}
      {record && (
        <>
          <MedicalBioCard bio={record.patient} />
          <RecordEntryList entries={record.entries} token={token} />
          <RecordTypeLegend />
        </>
      )}
    </section>
  );
}
