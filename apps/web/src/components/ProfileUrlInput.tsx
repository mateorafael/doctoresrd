/**
 * Input for a profile link with validation.
 */
import { useI18n } from "../i18n/context";
import { hasExplicitScheme, profileUrlKind, type ProfileUrlField } from "../utils/profileUrls";
import { blurProfileUrlDraft, profileUrlErrorKey } from "../utils/profileUrlDraft";

type Props = {
  field: ProfileUrlField;
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Show the Spanish/English "invalid link" message under the input. */
  invalid?: boolean;
  onValidityChange?: (invalid: boolean) => void;
  placeholder?: string;
};

const PLACEHOLDERS: Record<ProfileUrlField, string> = {
  websiteUrl: "miclinica.com",
  publicationsUrl: "pubmed.ncbi.nlm.nih.gov/...",
  instagramUrl: "@usuario",
};

/**
 * Doctor profile link input. Website-style fields show a fixed, non-editable
 * "https://" prefix so doctors can just type "miclinica.com"; Instagram takes
 * "@usuario". Values are normalized on blur (and again on save + in the API).
 */
export function ProfileUrlInput({ field, label, value, onChange, invalid = false, onValidityChange, placeholder }: Props) {
  const { t } = useI18n();
  const isInstagram = profileUrlKind(field) === "instagram";
  const showPrefix = !isInstagram && !hasExplicitScheme(value);
  const inputId = `profile-url-${field}`;
  const errorId = `${inputId}-error`;

  function onBlur() {
    const normalized = blurProfileUrlDraft(field, value);
    if (normalized === null) {
      onValidityChange?.(true);
      return;
    }
    if (normalized !== value) onChange(normalized);
    onValidityChange?.(false);
  }

  return (
    <div className={`url-field${invalid ? " has-error" : ""}`}>
      <label htmlFor={inputId}>{label}</label>
      <div className="url-input">
        {showPrefix ? (
          <span className="url-input__prefix" aria-hidden="true">
            https://
          </span>
        ) : null}
        <input
          id={inputId}
          name={field}
          type="text"
          inputMode="url"
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="url"
          spellCheck={false}
          placeholder={placeholder ?? PLACEHOLDERS[field]}
          value={value}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? errorId : undefined}
          onChange={(e) => {
            onChange(e.target.value);
            if (invalid) onValidityChange?.(false);
          }}
          onBlur={onBlur}
        />
      </div>
      {invalid ? (
        <p id={errorId} className="url-field__error" role="alert">
          {t(profileUrlErrorKey(field))}
        </p>
      ) : null}
    </div>
  );
}
