/** Visible change history of the patient header tags (who added / removed what, when). */
import { useI18n } from "../i18n/context";
import type { DictKey } from "../i18n/dict";
import { formatDateTime } from "../utils/formatTime";
import type { PatientTagCategory, PatientTagChange } from "../utils/emr";

const CAT: Record<PatientTagCategory, DictKey> = {
  allergy: "tagCatAllergy",
  medication: "tagCatMedication",
  condition: "tagCatCondition",
};

/** Log of tag changes. */
export function PatientTagHistory({ changes }: { changes: PatientTagChange[] }) {
  const { t, lang } = useI18n();
  return (
    <details className="card tag-history" data-testid="tag-history">
      <summary>
        <strong>{t("tagsHistory")}</strong> <span className="muted small">({changes.length})</span>
      </summary>
      {changes.length === 0 ? (
        <p className="muted small">{t("tagsHistoryEmpty")}</p>
      ) : (
        <ol className="tag-history__list">
          {changes.map((c) => (
            <li key={c.id} className={`tag-history__item tag-history__item--${c.action}`} data-action={c.action}>
              <span>
                {c.action === "add" ? "＋ " : "− "}
                {t(c.action === "add" ? "tagsHistoryAdded" : "tagsHistoryRemoved")
                  .replace("{who}", c.doctorName)
                  .replace("{category}", t(CAT[c.category]))
                  .replace("{tag}", c.tag)}
              </span>{" "}
              <time className="muted small" dateTime={c.createdAt}>
                {formatDateTime(c.createdAt, lang)}
              </time>
            </li>
          ))}
        </ol>
      )}
    </details>
  );
}
