/**
 * Nota dental: simple odontogram (FDI numbering, adult + child teeth) to tag affected teeth and surfaces,
 * plus procedure, diagnosis, plan and next visit. Controlled; the parent form builds the request.
 */
import { useI18n } from "../i18n/context";
import {
  DENTAL_LIMITS,
  DENTAL_PROCEDURES,
  DENTAL_PROCEDURE_LABELS,
  DENTAL_SURFACES,
  DENTAL_SURFACE_LABELS,
  FDI_ROWS,
  dentalTeethLabel,
  type DentalProcedure,
  type DentalSurface,
  type DentalTooth,
} from "../utils/dental";

/** Dental note form state. */
export type DentalDraft = {
  teeth: DentalTooth[];
  procedure: DentalProcedure;
  procedureOther: string;
  diagnosis: string;
  plan: string;
  nextVisit: string;
};

/** Empty dental note. */
export const emptyDentalDraft = (): DentalDraft => ({ teeth: [], procedure: "obturacion", procedureOther: "", diagnosis: "", plan: "", nextVisit: "" });

const SURFACE_ABBR: Record<DentalSurface, string> = { M: "M", D: "D", O: "O", V: "V", L: "L" };

/** One row of teeth to select. */
function ToothRow({ teeth, selected, onToggle, label }: { teeth: readonly string[]; selected: DentalTooth[]; onToggle: (t: string) => void; label: string }) {
  return (
    <div className="odonto-row" role="group" aria-label={label}>
      {teeth.map((n) => {
        const on = selected.some((x) => x.tooth === n);
        return (
          <button
            key={n}
            type="button"
            className={`odonto-tooth${on ? " is-on" : ""}`}
            aria-pressed={on}
            aria-label={`${label} ${n}`}
            data-tooth={n}
            onClick={() => onToggle(n)}
          >
            {n}
          </button>
        );
      })}
    </div>
  );
}

/** Dental note fields (teeth, procedure, diagnosis). */
export function DentalNoteFields({ value, onChange, today }: { value: DentalDraft; onChange: (v: DentalDraft) => void; today: string }) {
  const { t, lang } = useI18n();
  const set = (p: Partial<DentalDraft>) => onChange({ ...value, ...p });
  const toggleTooth = (n: string) =>
    set({ teeth: value.teeth.some((x) => x.tooth === n) ? value.teeth.filter((x) => x.tooth !== n) : [...value.teeth, { tooth: n, surfaces: [] }] });
  const toggleSurface = (n: string, s: DentalSurface) =>
    set({
      teeth: value.teeth.map((x) =>
        x.tooth === n ? { ...x, surfaces: x.surfaces.includes(s) ? x.surfaces.filter((y) => y !== s) : [...x.surfaces, s] } : x
      ),
    });
  return (
    <div className="dental-fields" data-testid="dental-fields">
      <fieldset className="odontogram">
        <legend>{t("dentalOdontogram")}</legend>
        <p className="muted small">{t("dentalOdontogramHelp")}</p>
        <div className="odonto-scroll">
          <ToothRow teeth={FDI_ROWS.permanentUpper} selected={value.teeth} onToggle={toggleTooth} label={t("dentalToothLabel")} />
          <ToothRow teeth={FDI_ROWS.permanentLower} selected={value.teeth} onToggle={toggleTooth} label={t("dentalToothLabel")} />
          <p className="muted small odonto-child">{t("dentalChildTeeth")}</p>
          <ToothRow teeth={FDI_ROWS.deciduousUpper} selected={value.teeth} onToggle={toggleTooth} label={t("dentalToothLabel")} />
          <ToothRow teeth={FDI_ROWS.deciduousLower} selected={value.teeth} onToggle={toggleTooth} label={t("dentalToothLabel")} />
        </div>
        {value.teeth.length > 0 && (
          <ul className="odonto-selected" data-testid="odonto-selected">
            {[...value.teeth]
              .sort((a, b) => Number(a.tooth) - Number(b.tooth))
              .map((x) => (
                <li key={x.tooth}>
                  <strong>{t("dentalToothLabel")} {x.tooth}</strong>
                  {DENTAL_SURFACES.map((s) => (
                    <label key={s} className="odonto-surface" title={DENTAL_SURFACE_LABELS[s][lang]}>
                      <input type="checkbox" checked={x.surfaces.includes(s)} onChange={() => toggleSurface(x.tooth, s)} aria-label={`${x.tooth} ${DENTAL_SURFACE_LABELS[s][lang]}`} />
                      {SURFACE_ABBR[s]}
                    </label>
                  ))}
                </li>
              ))}
          </ul>
        )}
        <p className="muted small">{t("dentalSurfacesLegend")}</p>
        {value.teeth.length > 0 && <p className="small" data-testid="odonto-summary">{dentalTeethLabel(value.teeth)}</p>}
      </fieldset>
      <div className="record-form__row">
        <label>
          {t("dentalProcedure")}
          <select value={value.procedure} onChange={(e) => set({ procedure: e.target.value as DentalProcedure })} data-testid="dental-procedure">
            {DENTAL_PROCEDURES.map((p) => (
              <option key={p} value={p}>
                {DENTAL_PROCEDURE_LABELS[p][lang]}
              </option>
            ))}
          </select>
        </label>
        {value.procedure === "otro" && (
          <label>
            {t("dentalProcedureOther")}
            <input required maxLength={DENTAL_LIMITS.procedureOther} value={value.procedureOther} onChange={(e) => set({ procedureOther: e.target.value })} />
          </label>
        )}
      </div>
      <label>
        {t("dentalDiagnosis")}
        <input maxLength={DENTAL_LIMITS.diagnosis} value={value.diagnosis} onChange={(e) => set({ diagnosis: e.target.value })} />
      </label>
      <label>
        {t("dentalPlan")}
        <textarea rows={2} maxLength={DENTAL_LIMITS.plan} value={value.plan} onChange={(e) => set({ plan: e.target.value })} />
      </label>
      <label>
        {t("dentalNextVisit")}
        <input type="date" min={today} max="2100-12-31" value={value.nextVisit} onChange={(e) => set({ nextVisit: e.target.value })} />
      </label>
    </div>
  );
}
