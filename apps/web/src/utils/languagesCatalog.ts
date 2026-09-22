/** Mirrors @doctoresrd/shared LANGUAGE_CATALOG for the web bundle. */

export type SpokenLanguage = {
  code: string;
  name: string;
  nameEs: string;
};

/** DR-relevant spoken languages for homepage search. */
export const LANGUAGE_CATALOG: SpokenLanguage[] = [
  { code: "es", name: "Spanish", nameEs: "Español" },
  { code: "en", name: "English", nameEs: "Inglés" },
  { code: "fr", name: "French", nameEs: "Francés" },
  { code: "ht", name: "Haitian Creole", nameEs: "Creole / Kreyòl" },
];
