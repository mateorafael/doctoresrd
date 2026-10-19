/**
 * EMR phase 2 — add an entry to a patient's record (doctor: any type; lab: lab
 * results only). The API re-validates everything, stamps the "Firmado por" line
 * from the signer's profile and writes the access log. A correction is the same
 * form with `amending` set (the original entry is kept).
 */
import { useMemo, useState, type ChangeEvent, type FormEvent } from "react";
import { ApiError } from "../api/client";
import { emrApi, fileToBase64, type NewRecordEntryBody } from "../api/emr";
import { useI18n } from "../i18n/context";
import type { DictKey } from "../i18n/dict";
import type { PracticeLocation } from "../types";
import { DENTAL_IMAGE_KINDS, DENTAL_IMAGE_KIND_LABELS, normalizeDentalTeeth, parseFdiList, type DentalImageKind } from "../utils/dental";
import { drWallClockToIso, toDrWallClock } from "../utils/drTime";
import { formatDateTime } from "../utils/formatTime";
import {
  LAB_ORDER_LIMITS,
  LAB_ORDER_URGENCIES,
  LAB_ORDER_URGENCY_LABELS,
  type LabOrderUrgency,
  PRESCRIPTION_MEDICATION_FIELDS,
  PRESCRIPTION_MEDICATION_REQUIRED,
  RECORD_LIMITS,
  type PrescriptionMedication,
  type CodedItem,
  type RecordEntry,
  type RecordEntryType,
  CODEABLE_ENTRY_TYPES,
} from "../utils/emr";
import { entryTypeLabel } from "./MedicalRecord";
import { CodeSuggestions } from "./CodeSuggestions";
import { DentalNoteFields, emptyDentalDraft, type DentalDraft } from "./DentalNoteFields";
import { StatusMessage } from "./StatusMessage";
import { Icon } from "./Icon";

const EMPTY_MED: PrescriptionMedication = {
  name: "",
  concentration: "",
  form: "",
  dose: "",
  frequency: "",
  duration: "",
  quantity: "",
  instructions: "",
};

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

type Props = {
  token: string;
  patientId: string;
  allowedTypes: RecordEntryType[];
  /** Laboratory form (signer name field). */
  isLab?: boolean;
  /** Doctor's consultorios (receta header + "Firmado por … — Centro"). */
  locations?: PracticeLocation[];
  amending?: RecordEntry | null;
  onSaved: (entry: RecordEntry) => void;
  onCancel: () => void;
};

function nowDr(): { date: string; time: string } {
  const w = toDrWallClock(new Date());
  return { date: w.date, time: w.time };
}

export function AddRecordEntryForm({ token, patientId, allowedTypes, isLab, locations = [], amending, onSaved, onCancel }: Props) {
  const { t, lang } = useI18n();
  const [type, setType] = useState<RecordEntryType>(amending?.type ?? allowedTypes[0]!);
  const [title, setTitle] = useState(amending?.type === "prescription" || amending?.type === "lab_order" ? "" : (amending?.title ?? ""));
  const [body, setBody] = useState(amending?.body ?? "");
  const start = useMemo(nowDr, []);
  const [date, setDate] = useState(start.date);
  const [time, setTime] = useState(start.time);
  const [locationId, setLocationId] = useState<string>(locations[0]?.id ?? "other");
  const [instName, setInstName] = useState("");
  const [instAddress, setInstAddress] = useState("");
  const [instPhone, setInstPhone] = useState("");
  const amendRx = amending?.data.kind === "prescription" ? amending.data : null;
  const [diagnosis, setDiagnosis] = useState(amendRx?.diagnosis ?? "");
  const [meds, setMeds] = useState<PrescriptionMedication[]>(amendRx ? amendRx.medications.map((m) => ({ ...m })) : [{ ...EMPTY_MED }]);
  const amendLo = amending?.data.kind === "lab_order" ? amending.data : null;
  const [tests, setTests] = useState<string[]>(amendLo ? amendLo.tests.map((x) => x.name) : [""]);
  const [reason, setReason] = useState(amendLo?.reason ?? "");
  const [urgency, setUrgency] = useState<LabOrderUrgency>(amendLo?.urgency ?? "routine");
  const [fasting, setFasting] = useState(amendLo?.fasting ?? false);
  const amendVac = amending?.data.kind === "vaccination" ? amending.data : null;
  const [doseLabel, setDoseLabel] = useState(amendVac?.doseLabel ?? "");
  const [lot, setLot] = useState(amendVac?.lot ?? "");
  const amendDental = amending?.data.kind === "dental_note" ? amending.data : null;
  const [dental, setDental] = useState<DentalDraft>(
    amendDental
      ? { teeth: amendDental.teeth.map((x) => ({ ...x, surfaces: [...x.surfaces] })), procedure: amendDental.procedure, procedureOther: amendDental.procedureOther ?? "", diagnosis: amendDental.diagnosis ?? "", plan: amendDental.plan ?? "", nextVisit: amendDental.nextVisit ?? "" }
      : emptyDentalDraft()
  );
  const amendImg = amending?.data.kind === "dental_images" ? amending.data : null;
  const [imageKind, setImageKind] = useState<DentalImageKind>(amendImg?.imageKind ?? "periapical");
  const [imgTeeth, setImgTeeth] = useState(amendImg ? amendImg.teeth.map((x) => x.tooth).join(", ") : "");
  const [signer, setSigner] = useState(amending && isLab ? amending.signedByName : "");
  const [files, setFiles] = useState<File[]>([]);
  const [codes, setCodes] = useState<CodedItem[]>(() => {
    const prev = (amending?.data as { codes?: CodedItem[] } | undefined)?.codes;
    return amending && CODEABLE_ENTRY_TYPES.includes(amending.type) && prev ? prev : [];
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isRx = type === "prescription";
  const isOrder = type === "lab_order";
  const isDental = type === "dental_note";
  const isDentalImages = type === "dental_images";
  /** Doctors get code suggestions under the comment of notes and procedures. */
  const canCode = !isLab && CODEABLE_ENTRY_TYPES.includes(type);

  function onFiles(e: ChangeEvent<HTMLInputElement>) {
    const list = Array.from(e.target.files ?? []);
    if (list.length > RECORD_LIMITS.attachments || list.some((f) => f.size > (f.type.startsWith("image/") ? 25 * 1024 * 1024 : RECORD_LIMITS.attachmentBytes))) {
      setError(t("attachmentTooBig"));
      e.target.value = "";
      setFiles([]);
      return;
    }
    setError(null);
    setFiles(list);
  }

  function setMed(i: number, k: keyof PrescriptionMedication, v: string) {
    setMeds((prev) => prev.map((m, j) => (j === i ? { ...m, [k]: v } : m)));
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const req: NewRecordEntryBody = { type, ...(amending ? { amendsEntryId: amending.id } : {}) };
      if (title.trim()) req.title = title.trim();
      if (body.trim()) req.body = body.trim();
      if (!isLab) {
        if (locationId !== "other") req.locationId = locationId;
        else {
          if (instName.trim()) req.institutionName = instName.trim();
          if (instAddress.trim()) req.institutionAddress = instAddress.trim();
          if (instPhone.trim()) req.institutionPhone = instPhone.trim();
        }
      }
      if (isRx) {
        req.medications = meds;
        if (diagnosis.trim()) req.diagnosis = diagnosis.trim();
      } else if (isOrder) {
        req.tests = tests.map((x) => x.trim()).filter(Boolean).map((name) => ({ name }));
        req.reason = reason.trim();
        req.urgency = urgency;
        req.fasting = fasting;
      } else {
        req.occurredAt = drWallClockToIso(date, time);
        if (files.length) {
          req.attachments = await Promise.all(files.map(async (f) => ({ fileName: f.name, dataBase64: await (isDental || isDentalImages ? fileToBase64(f, 2400, 0.9) : fileToBase64(f)) })));
        }
      }
      if (canCode && codes.length) req.codes = codes.map((c) => ({ system: c.system, code: c.code }));
      if (isDentalImages) {
        const parsed = normalizeDentalTeeth(parseFdiList(imgTeeth).map((tooth) => ({ tooth, surfaces: [] })));
        if (!parsed.ok) {
          setError(parsed.message);
          setBusy(false);
          return;
        }
        if (!files.length) {
          setError(t("dentalImagesRequired"));
          setBusy(false);
          return;
        }
        req.imageKind = imageKind;
        req.teeth = parsed.value;
      }
      if (isDental) {
        req.teeth = dental.teeth;
        req.procedure = dental.procedure;
        if (dental.procedure === "otro") req.procedureOther = dental.procedureOther.trim();
        if (dental.diagnosis.trim()) req.diagnosis = dental.diagnosis.trim();
        if (dental.plan.trim()) req.plan = dental.plan.trim();
        if (dental.nextVisit) req.nextVisit = dental.nextVisit;
      }
      if (type === "vaccination") {
        if (doseLabel.trim()) req.doseLabel = doseLabel.trim();
        if (lot.trim()) req.lot = lot.trim();
      }
      if (isLab && signer.trim()) req.signerName = signer.trim();
      onSaved(await emrApi.addRecordEntry(token, patientId, req));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card record-form" onSubmit={onSubmit} aria-label={amending ? t("entryAmend") : t("recordAddEntry")}>
      <h3 className="section-title">{amending ? t("entryAmend") : isLab ? t("recordAddLabResult") : t("recordAddEntry")}</h3>
      {amending && (
        <p className="record-note">{t("entryAmending").replace("{date}", formatDateTime(amending.occurredAt, lang))}</p>
      )}
      {amending?.type === "prescription" && amending.fulfilledAt && (
        <p className="record-note record-note--voided" role="alert" data-testid="amend-dispensed-warning">
          <Icon name="alert" /> {t("amendDispensedWarning").replace("{who}", amending.fulfilledByName ?? "—")}
        </p>
      )}
      {error && <StatusMessage kind="error">{error}</StatusMessage>}

      {allowedTypes.length > 1 && !amending && (
        <label>
          {t("entryType")}
          <select value={type} onChange={(e) => setType(e.target.value as RecordEntryType)}>
            {allowedTypes.map((k) => (
              <option key={k} value={k}>
                {entryTypeLabel(k, lang)}
              </option>
            ))}
          </select>
        </label>
      )}

      {!isRx && !isOrder && (
        <div className="record-form__row">
          <label>
            {t("entryTitle")}
            <input required={!isDental && !isDentalImages} maxLength={RECORD_LIMITS.title} value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="record-form__date">
            {t("entryOccurredAt")}
            <span className="record-form__datetime">
              <input type="date" required value={date} max={start.date} onChange={(e) => setDate(e.target.value)} />
              <input type="time" required value={time} onChange={(e) => setTime(e.target.value)} />
            </span>
          </label>
        </div>
      )}

      {isRx && (
        <>
          <p className="muted small">{t("rxDatedNow")}</p>
          <label>
            {t("rxDiagnosisOptional")}
            <input maxLength={RECORD_LIMITS.diagnosis} value={diagnosis} onChange={(e) => setDiagnosis(e.target.value)} />
          </label>
          <fieldset className="record-meds">
            <legend>{t("rxMedications")}</legend>
            {meds.map((m, i) => (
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
                  <button type="button" className="btn btn-secondary btn-small" onClick={() => setMeds((p) => p.filter((_, j) => j !== i))}>
                    {t("rxRemoveMedication")}
                  </button>
                )}
              </div>
            ))}
            {meds.length < RECORD_LIMITS.medications && (
              <button type="button" className="btn btn-secondary btn-small" onClick={() => setMeds((p) => [...p, { ...EMPTY_MED }])}>
                + {t("rxAddMedication")}
              </button>
            )}
          </fieldset>
        </>
      )}

      {isOrder && (
        <>
          <p className="muted small">{t("loDatedNow")}</p>
          <label>
            {t("loReasonLabel")}
            <input required maxLength={LAB_ORDER_LIMITS.reason} value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <fieldset className="record-meds">
            <legend>{t("loTests")}</legend>
            {tests.map((x, i) => (
              <div key={i} className="record-med" data-test-index={i}>
                <label>
                  {t("loTestName")}
                  <input
                    name={`test-${i}`}
                    required={i === 0}
                    maxLength={LAB_ORDER_LIMITS.test}
                    placeholder={t("loTestPlaceholder")}
                    value={x}
                    onChange={(e) => setTests((p) => p.map((v, j) => (j === i ? e.target.value : v)))}
                  />
                </label>
                {tests.length > 1 && (
                  <button type="button" className="btn btn-secondary btn-small" onClick={() => setTests((p) => p.filter((_, j) => j !== i))}>
                    {t("loRemoveTest")}
                  </button>
                )}
              </div>
            ))}
            {tests.length < LAB_ORDER_LIMITS.tests && (
              <button type="button" className="btn btn-secondary btn-small" onClick={() => setTests((p) => [...p, ""])}>
                + {t("loAddTest")}
              </button>
            )}
          </fieldset>
          <div className="record-form__row">
            <label>
              {t("loUrgencyLabel")}
              <select value={urgency} onChange={(e) => setUrgency(e.target.value as LabOrderUrgency)}>
                {LAB_ORDER_URGENCIES.map((u) => (
                  <option key={u} value={u}>
                    {LAB_ORDER_URGENCY_LABELS[u][lang]}
                  </option>
                ))}
              </select>
            </label>
            <label className="record-form__check">
              <input type="checkbox" checked={fasting} onChange={(e) => setFasting(e.target.checked)} /> {t("loFastingLabel")}
            </label>
          </div>
        </>
      )}

      {isDentalImages && (
        <div className="record-form__row" data-testid="dental-images-fields">
          <label>
            {t("dentalImageKind")}
            <select value={imageKind} onChange={(e) => setImageKind(e.target.value as DentalImageKind)}>
              {DENTAL_IMAGE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {DENTAL_IMAGE_KIND_LABELS[k][lang]}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("dentalImageTeeth")}
            <input value={imgTeeth} onChange={(e) => setImgTeeth(e.target.value)} placeholder="11, 21, 36" inputMode="numeric" maxLength={120} />
            <span className="muted small">{t("dentalImageTeethHelp")}</span>
          </label>
        </div>
      )}

      {isDental && <DentalNoteFields value={dental} onChange={setDental} today={start.date} />}

      {type === "vaccination" && (
        <div className="record-form__row">
          <label>
            {t("vacDose")}
            <input maxLength={RECORD_LIMITS.field} value={doseLabel} onChange={(e) => setDoseLabel(e.target.value)} />
          </label>
          <label>
            {t("vacLot")}
            <input maxLength={RECORD_LIMITS.field} value={lot} onChange={(e) => setLot(e.target.value)} />
          </label>
        </div>
      )}

      <label>
        {isRx ? t("rxExtraInstructions") : isOrder ? t("loNotes") : type === "lab_result" ? t("entryResult") : t("entryBody")}
        <textarea
          rows={isRx ? 2 : 4}
          maxLength={RECORD_LIMITS.body}
          required={type === "note"}
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
      </label>
      {canCode && <CodeSuggestions token={token} text={isDental ? `${dental.diagnosis}. ${body}` : body} confirmed={codes} onChange={setCodes} />}

      {!isRx && !isOrder && (
        <label>
          {t("attachments")}
          <input type="file" multiple required={isDentalImages} accept="application/pdf,image/jpeg,image/png,image/webp" onChange={onFiles} />
          <span className="muted small">{t("attachmentsHint")}</span>
        </label>
      )}

      {isLab ? (
        <label>
          {t("labSigner")}
          <input maxLength={120} value={signer} onChange={(e) => setSigner(e.target.value)} placeholder="Lic. Rosa Almonte, bioanalista" />
        </label>
      ) : (
        <>
          <label>
            {t("rxInstitution")}
            <select value={locationId} onChange={(e) => setLocationId(e.target.value)}>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} — {l.address}
                </option>
              ))}
              <option value="other">{t("rxOtherInstitution")}</option>
            </select>
          </label>
          {locationId === "other" && (
            <div className="record-form__row">
              <label>
                {t("institutionName")}
                <input required={isRx || isOrder} maxLength={160} value={instName} onChange={(e) => setInstName(e.target.value)} />
              </label>
              <label>
                {t("institutionAddress")}
                <input required={isRx || isOrder} maxLength={300} value={instAddress} onChange={(e) => setInstAddress(e.target.value)} />
              </label>
              <label>
                {t("institutionPhone")}
                <input type="tel" maxLength={25} value={instPhone} onChange={(e) => setInstPhone(e.target.value)} />
              </label>
            </div>
          )}
        </>
      )}

      <p className="muted small">{t("entryAppendOnlyNote")}</p>
      <div className="record-actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? t("loading") : t("entrySave")}
        </button>
        <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>
          {t("entryCancel")}
        </button>
      </div>
    </form>
  );
}
