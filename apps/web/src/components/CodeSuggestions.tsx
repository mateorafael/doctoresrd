/**
 * CIE-10 / LOINC / DSM-5 suggestions while a doctor writes a comment (keyword search, NO AI).
 * Nothing is added automatically: the doctor taps a suggestion to confirm it, and the confirmed codes
 * show as a "Nota codificada" block right under the comment. The API resolves and audit-logs them on save.
 */
import { useEffect, useRef, useState } from "react";
import { emrApi } from "../api/emr";
import { useI18n } from "../i18n/context";
import type { CodedItem } from "../utils/emr";

const MIN_CHARS = 4;
const DEBOUNCE_MS = 700;

/** Unique key of a code. */
export const codeKey = (c: { system: string; code: string }) => `${c.system}:${c.code}`;

type ViewProps = {
  suggestions: CodedItem[];
  negated: string[];
  confirmed: CodedItem[];
  loading?: boolean;
  onConfirm: (c: CodedItem) => void;
  onRemove: (c: CodedItem) => void;
};

/** Pure view (also used by the tests): confirmed block first (under the comment), then the suggestions. */
export function CodeSuggestionsView({ suggestions, negated, confirmed, loading, onConfirm, onRemove }: ViewProps) {
  const { t } = useI18n();
  const taken = new Set(confirmed.map(codeKey));
  const open = suggestions.filter((s) => !taken.has(codeKey(s)));
  return (
    <div className="code-suggest">
      {confirmed.length > 0 && (
        <div className="code-note" aria-label={t("codesConfirmedTitle")}>
          <strong className="code-note__title">{t("codesConfirmedTitle")}</strong>
          <ul className="code-note__list">
            {confirmed.map((c) => (
              <li key={codeKey(c)} className="code-note__item">
                <span className="code-chip__system">{c.system}</span> <strong>{c.code}</strong> — {c.display}
                <button type="button" className="link-button small" onClick={() => onRemove(c)} aria-label={`${t("codesRemove")} ${c.code}`}>
                  ×
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {(open.length > 0 || loading || negated.length > 0) && (
        <div className="code-suggest__box">
          <p className="muted small code-suggest__title">
            <strong>{t("codesSuggestedTitle")}</strong> {loading && <span aria-live="polite">{t("codesSearching")}</span>}
          </p>
          {open.length > 0 && (
            <ul className="code-suggest__list">
              {open.map((s) => (
                <li key={codeKey(s)}>
                  <button type="button" className="code-chip" onClick={() => onConfirm(s)} aria-label={`${t("codesAdd")} ${s.system} ${s.code}`}>
                    <span className="code-chip__system">{s.system}</span> <strong>{s.code}</strong> · {s.display}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {negated.length > 0 && (
            <p className="muted small">
              {t("codesNegated")} {negated.join(", ")}
            </p>
          )}
          <p className="muted small">{t("codesSuggestedHint")}</p>
          {open.some((s) => s.system === "CIE-10") && <p className="muted small" data-testid="cie-notice">{t("codesCieNotice")}</p>}
          {open.some((s) => s.system === "LOINC") && <p className="muted small">{t("codesLoincNotice")}</p>}
        </div>
      )}
    </div>
  );
}

type Props = {
  token: string;
  /** The comment being written. */
  text: string;
  confirmed: CodedItem[];
  onChange: (next: CodedItem[]) => void;
};

/** CIE-10/LOINC/DSM-5 suggestions from keywords; the doctor taps to confirm, never auto-added. */
export function CodeSuggestions({ token, text, confirmed, onChange }: Props) {
  const [suggestions, setSuggestions] = useState<CodedItem[]>([]);
  const [negated, setNegated] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    const q = text.trim();
    const mine = ++seq.current;
    if (q.length < MIN_CHARS) {
      setSuggestions([]);
      setNegated([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const timer = setTimeout(() => {
      emrApi
        .suggestCodes(token, q)
        .then((r) => {
          if (mine !== seq.current) return;
          setSuggestions(r.suggestions);
          setNegated(r.negated);
        })
        .catch(() => {
          if (mine === seq.current) setSuggestions([]); // suggestions are optional; the comment still saves
        })
        .finally(() => {
          if (mine === seq.current) setLoading(false);
        });
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text, token]);

  return (
    <CodeSuggestionsView
      suggestions={suggestions}
      negated={negated}
      confirmed={confirmed}
      loading={loading}
      onConfirm={(c) => onChange(confirmed.some((x) => codeKey(x) === codeKey(c)) ? confirmed : [...confirmed, c])}
      onRemove={(c) => onChange(confirmed.filter((x) => codeKey(x) !== codeKey(c)))}
    />
  );
}

/** Read-only "Nota codificada" shown under an entry's comment in the record. */
export function CodedNote({ codes }: { codes: CodedItem[] | undefined }) {
  const { t } = useI18n();
  if (!codes?.length) return null;
  return (
    <div className="code-note" data-testid="coded-note">
      <strong className="code-note__title">{t("codesConfirmedTitle")}</strong>
      <ul className="code-note__list">
        {codes.map((c) => (
          <li key={codeKey(c)} className="code-note__item">
            <span className="code-chip__system">{c.system}</span> <strong>{c.code}</strong> — {c.display}
          </li>
        ))}
      </ul>
    </div>
  );
}
