/** Spoken-language catalog for DR doctor search (ISO-ish codes). */

export type SpokenLanguage = {
  /** Stable code stored on doctor.languages */
  code: string;
  name: string;
  nameEs: string;
};

/**
 * DR-relevant languages: Spanish (default), English (tourism/diaspora),
 * French (tourism), Haitian Creole (Kreyòl).
 */
export const LANGUAGE_CATALOG: SpokenLanguage[] = [
  { code: "es", name: "Spanish", nameEs: "Español" },
  { code: "en", name: "English", nameEs: "Inglés" },
  { code: "fr", name: "French", nameEs: "Francés" },
  { code: "ht", name: "Haitian Creole", nameEs: "Creole / Kreyòl" },
];

const ALIAS_TO_CODE: Record<string, string> = {
  es: "es",
  spa: "es",
  spanish: "es",
  español: "es",
  espanol: "es",
  en: "en",
  eng: "en",
  english: "en",
  inglés: "en",
  ingles: "en",
  fr: "fr",
  fra: "fr",
  fre: "fr",
  french: "fr",
  français: "fr",
  francais: "fr",
  francés: "fr",
  frances: "fr",
  ht: "ht",
  hat: "ht",
  creole: "ht",
  criollo: "ht",
  kreyol: "ht",
  "kreyòl": "ht",
  "haitian creole": "ht",
  "creole / kreyòl": "ht",
  "creole/kreyòl": "ht",
};

/** Normalize a free-text or code token to a catalog code when possible. */
export function normalizeLanguageCode(raw: string): string {
  const key = raw.trim().toLowerCase().normalize("NFC");
  if (!key) return "";
  return ALIAS_TO_CODE[key] ?? key;
}

/** True if any of the doctor's language tokens match the filter (code or alias). */
export function doctorSpeaksLanguage(
  doctorLanguages: string[] | undefined | null,
  filter: string
): boolean {
  const needle = normalizeLanguageCode(filter);
  if (!needle) return true;
  const list = doctorLanguages ?? [];
  return list.some((lang) => normalizeLanguageCode(String(lang)) === needle);
}
