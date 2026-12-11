/**
 * Education list on the public profile.
 */
import { coerceEducation } from "../utils/education";
import { formatEducationYears } from "../utils/educationDraft";
import { Icon } from "./Icon";

type Props = {
  /** doctor.education (structured entries; legacy strings are tolerated). */
  education: unknown;
  lang: "es" | "en";
};

/** Public profile "Formación": institution bold, title below, years if present. */
export function EducationList({ education, lang }: Props) {
  const entries = coerceEducation(education);
  if (entries.length === 0) return null;
  return (
    <ul className="li-edu-list">
      {entries.map((entry, i) => {
        const years = formatEducationYears(entry, lang);
        return (
          <li key={`${i}-${entry.institution}`}>
            <span className="li-edu-icon" aria-hidden>
              <Icon name="graduation" />
            </span>
            <div className="li-edu-text">
              <strong className="li-edu-institution">{entry.institution}</strong>
              {entry.title ? <span className="li-edu-title">{entry.title}</span> : null}
              {years ? <span className="li-edu-years muted small">{years}</span> : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
