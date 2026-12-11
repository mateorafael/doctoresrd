/**
 * WhatsApp number fields with public/private toggle.
 */
import { useI18n } from "../i18n/context";
import { formatWhatsappDisplay, normalizeWhatsapp } from "../utils/whatsapp";

/** Form state. */
export type WhatsappDraft = { number: string; isPublic: boolean };

/** Editor draft from the saved profile (number shown as "+1 809 555 1234"). */
export function whatsappDraftFrom(d: { whatsappNumber?: string; whatsappPublic?: boolean } | null | undefined): WhatsappDraft {
  return { number: d?.whatsappNumber ? formatWhatsappDisplay(d.whatsappNumber) : "", isPublic: Boolean(d?.whatsappNumber && d?.whatsappPublic) };
}

/** Client-side check mirroring the API: returns an error key or null. */
export function whatsappDraftError(d: WhatsappDraft): "whatsappInvalid" | "whatsappNeedNumber" | null {
  const parsed = normalizeWhatsapp(d.number);
  if (!parsed.ok) return "whatsappInvalid";
  if (d.isPublic && !parsed.value) return "whatsappNeedNumber";
  return null;
}

/** Doctor profile editor: optional WhatsApp number + "show publicly" checkbox. */
export function WhatsappFields({ value, onChange }: { value: WhatsappDraft; onChange: (v: WhatsappDraft) => void }) {
  const { t } = useI18n();
  const parsed = normalizeWhatsapp(value.number);
  const invalid = !parsed.ok;
  return (
    <fieldset className="whatsapp-fields">
      <label>
        {t("whatsappLabel")}
        <input
          id="profile-whatsapp"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          maxLength={32}
          placeholder="+1 809 555 1234"
          value={value.number}
          aria-invalid={invalid}
          aria-describedby="profile-whatsapp-hint"
          onChange={(e) => onChange({ ...value, number: e.target.value })}
        />
      </label>
      <p id="profile-whatsapp-hint" className={invalid ? "error small" : "muted small"} role={invalid ? "alert" : undefined}>
        {invalid ? t("whatsappInvalid") : t("whatsappHint")}
      </p>
      <label className="record-form__check">
        <input type="checkbox" checked={value.isPublic} onChange={(e) => onChange({ ...value, isPublic: e.target.checked })} /> {t("whatsappShowPublic")}
      </label>
      <p className="muted small">{t("whatsappPublicNote")}</p>
    </fieldset>
  );
}
