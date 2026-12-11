/**
 * Doctor Area profile links: what the doctor types ↔ what we save.
 * Normalization rules live in ./profileUrls (mirror of packages/shared).
 */
import {
  PROFILE_URL_FIELDS,
  normalizeProfileUrlField,
  profileUrlInputText,
  profileUrlKind,
  type ProfileUrlField,
} from "./profileUrls";

/** Link form values. */
export type ProfileUrlDrafts = Record<ProfileUrlField, string>;
/** Link form errors. */
export type ProfileUrlErrors = Partial<Record<ProfileUrlField, boolean>>;

/** Saved profile → input texts ("https://www.miclinica.com" → "www.miclinica.com"). */
export function profileUrlDraftsFrom(doc: Partial<Record<ProfileUrlField, string | undefined | null>> | null | undefined): ProfileUrlDrafts {
  const out = {} as ProfileUrlDrafts;
  for (const field of PROFILE_URL_FIELDS) {
    out[field] = profileUrlInputText(doc?.[field] ?? "", profileUrlKind(field));
  }
  return out;
}

/** On blur: normalized input text, or null when the value is invalid. */
export function blurProfileUrlDraft(field: ProfileUrlField, text: string): string | null {
  const r = normalizeProfileUrlField(field, text);
  if (!r.ok) return null;
  return profileUrlInputText(r.value ?? "", profileUrlKind(field));
}

type ProfileUrlSaveResult =
  | { ok: true; values: Record<ProfileUrlField, string> }
  | { ok: false; errors: ProfileUrlErrors; firstField: ProfileUrlField };

/**
 * On save: full normalized URLs for the API ("" clears a link), or the fields
 * that are invalid.
 */
export function profileUrlDraftsToSave(drafts: ProfileUrlDrafts): ProfileUrlSaveResult {
  const values = {} as Record<ProfileUrlField, string>;
  const errors: ProfileUrlErrors = {};
  let firstField: ProfileUrlField | null = null;
  for (const field of PROFILE_URL_FIELDS) {
    const r = normalizeProfileUrlField(field, drafts[field]);
    if (r.ok) {
      values[field] = r.value ?? "";
    } else {
      errors[field] = true;
      firstField = firstField ?? field;
    }
  }
  return firstField ? { ok: false, errors, firstField } : { ok: true, values };
}

/** i18n key of the Spanish/English error shown under an invalid link field. */
export function profileUrlErrorKey(field: ProfileUrlField): "urlErrInstagram" | "urlErrWebsite" {
  return field === "instagramUrl" ? "urlErrInstagram" : "urlErrWebsite";
}

/** True for a known link field. */
export function isProfileUrlField(value: unknown): value is ProfileUrlField {
  return typeof value === "string" && (PROFILE_URL_FIELDS as readonly string[]).includes(value);
}
