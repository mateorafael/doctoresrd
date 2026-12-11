/**
 * World spoken-language catalog for DoctoresRD (doctor profiles + search).
 *
 * Canonical source: packages/shared/src/languagesCatalog.ts
 * Web mirror:       apps/web/src/utils/languagesCatalog.ts (byte-identical copy;
 *                   a web test fails if the two drift apart).
 *
 * Codes are ISO 639-1 (all 183 current two-letter codes) plus a few ISO 639-3
 * codes that matter for patients in the DR (sign languages, Cantonese).
 * Doctors store codes in `doctor.languages[]`; legacy free-text values
 * ("English", "Español", "Creole / Kreyòl", "spa", "es-DO", …) are mapped back
 * to codes by normalizeLanguageCode so old data keeps matching the filter.
 *
 * Pure TypeScript, no imports: keep it that way so the mirror stays trivial.
 */

export type SpokenLanguage = {
  /** Stable code stored on doctor.languages */
  code: string;
  /** English name */
  name: string;
  /** Spanish name */
  nameEs: string;
  /** Extra search terms / legacy spellings (autonyms, ISO 639-2/3 codes, …). */
  aliases?: string[];
};

/** UI language. */
export type LanguageUiLang = "es" | "en";

/** [code, English name, Spanish name, aliases?] */
type Row = [string, string, string, string[]?];

const ROWS: Row[] = [
  ["aa", "Afar", "Afar"],
  ["ab", "Abkhazian", "Abjasio"],
  ["ae", "Avestan", "Avéstico"],
  ["af", "Afrikaans", "Afrikáans"],
  ["ak", "Akan", "Akan"],
  ["am", "Amharic", "Amárico"],
  ["an", "Aragonese", "Aragonés"],
  ["ar", "Arabic", "Árabe", ["ara", "العربية"]],
  ["as", "Assamese", "Asamés"],
  ["av", "Avaric", "Avar"],
  ["ay", "Aymara", "Aimara"],
  ["az", "Azerbaijani", "Azerbaiyano", ["azerí", "azeri"]],
  ["ba", "Bashkir", "Baskir"],
  ["be", "Belarusian", "Bielorruso"],
  ["bg", "Bulgarian", "Búlgaro"],
  ["bi", "Bislama", "Bislama"],
  ["bm", "Bambara", "Bambara"],
  ["bn", "Bengali", "Bengalí", ["bangla"]],
  ["bo", "Tibetan", "Tibetano"],
  ["br", "Breton", "Bretón"],
  ["bs", "Bosnian", "Bosnio"],
  ["ca", "Catalan", "Catalán", ["català", "valenciano"]],
  ["ce", "Chechen", "Checheno"],
  ["ch", "Chamorro", "Chamorro"],
  ["co", "Corsican", "Corso"],
  ["cr", "Cree", "Cree"],
  ["cs", "Czech", "Checo", ["čeština"]],
  ["cu", "Church Slavonic", "Eslavo eclesiástico"],
  ["cv", "Chuvash", "Chuvasio"],
  ["cy", "Welsh", "Galés"],
  ["da", "Danish", "Danés", ["dansk"]],
  ["de", "German", "Alemán", ["deu", "ger", "deutsch"]],
  ["dv", "Divehi", "Divehi", ["maldivo"]],
  ["dz", "Dzongkha", "Dzongkha"],
  ["ee", "Ewe", "Ewe"],
  ["el", "Greek", "Griego", ["ελληνικά"]],
  ["en", "English", "Inglés", ["eng"]],
  ["eo", "Esperanto", "Esperanto"],
  ["es", "Spanish", "Español", ["spa", "castellano", "castilian"]],
  ["et", "Estonian", "Estonio"],
  ["eu", "Basque", "Euskera", ["vasco", "euskara"]],
  ["fa", "Persian", "Persa", ["farsi"]],
  ["ff", "Fula", "Fula", ["fulani", "peul"]],
  ["fi", "Finnish", "Finés", ["finlandés", "suomi"]],
  ["fj", "Fijian", "Fiyiano"],
  ["fo", "Faroese", "Feroés"],
  ["fr", "French", "Francés", ["fra", "fre", "français"]],
  ["fy", "Western Frisian", "Frisón occidental", ["frisian", "frisón"]],
  ["ga", "Irish", "Irlandés", ["gaelic", "gaeilge"]],
  ["gd", "Scottish Gaelic", "Gaélico escocés"],
  ["gl", "Galician", "Gallego", ["galego"]],
  ["gn", "Guarani", "Guaraní"],
  ["gu", "Gujarati", "Guyaratí"],
  ["gv", "Manx", "Manés"],
  ["ha", "Hausa", "Hausa"],
  ["he", "Hebrew", "Hebreo", ["iw", "heb", "עברית"]],
  ["hi", "Hindi", "Hindi", ["hin", "हिन्दी"]],
  ["ho", "Hiri Motu", "Hiri motu"],
  ["hr", "Croatian", "Croata", ["hrvatski"]],
  [
    "ht",
    "Haitian Creole",
    "Creole haitiano",
    [
      "hat",
      "creole",
      "criollo",
      "criollo haitiano",
      "kreyol",
      "kreyòl",
      "kreyòl ayisyen",
      "haitian",
      "haitiano",
      "creole / kreyòl",
      "creole/kreyòl",
      "créole haïtien",
    ],
  ],
  ["hu", "Hungarian", "Húngaro", ["magyar"]],
  ["hy", "Armenian", "Armenio"],
  ["hz", "Herero", "Herero"],
  ["ia", "Interlingua", "Interlingua"],
  ["id", "Indonesian", "Indonesio", ["in", "bahasa indonesia"]],
  ["ie", "Interlingue", "Interlingue"],
  ["ig", "Igbo", "Igbo"],
  ["ii", "Sichuan Yi", "Yi de Sichuán", ["nuosu"]],
  ["ik", "Inupiaq", "Inupiaq"],
  ["io", "Ido", "Ido"],
  ["is", "Icelandic", "Islandés"],
  ["it", "Italian", "Italiano", ["ita"]],
  ["iu", "Inuktitut", "Inuktitut"],
  ["ja", "Japanese", "Japonés", ["jpn", "日本語"]],
  ["jv", "Javanese", "Javanés"],
  ["ka", "Georgian", "Georgiano"],
  ["kg", "Kongo", "Kikongo"],
  ["ki", "Kikuyu", "Kikuyu"],
  ["kj", "Kuanyama", "Kuanyama"],
  ["kk", "Kazakh", "Kazajo"],
  ["kl", "Greenlandic", "Groenlandés", ["kalaallisut"]],
  ["km", "Khmer", "Jemer", ["camboyano"]],
  ["kn", "Kannada", "Canarés", ["kannada"]],
  ["ko", "Korean", "Coreano", ["kor", "한국어"]],
  ["kr", "Kanuri", "Kanuri"],
  ["ks", "Kashmiri", "Cachemir"],
  ["ku", "Kurdish", "Kurdo"],
  ["kv", "Komi", "Komi"],
  ["kw", "Cornish", "Córnico"],
  ["ky", "Kyrgyz", "Kirguís"],
  ["la", "Latin", "Latín"],
  ["lb", "Luxembourgish", "Luxemburgués"],
  ["lg", "Ganda", "Luganda"],
  ["li", "Limburgish", "Limburgués"],
  ["ln", "Lingala", "Lingala"],
  ["lo", "Lao", "Lao"],
  ["lt", "Lithuanian", "Lituano"],
  ["lu", "Luba-Katanga", "Luba-katanga"],
  ["lv", "Latvian", "Letón"],
  ["mg", "Malagasy", "Malgache"],
  ["mh", "Marshallese", "Marshalés"],
  ["mi", "Māori", "Maorí", ["maori"]],
  ["mk", "Macedonian", "Macedonio"],
  ["ml", "Malayalam", "Malayalam"],
  ["mn", "Mongolian", "Mongol"],
  ["mr", "Marathi", "Maratí"],
  ["ms", "Malay", "Malayo", ["bahasa melayu"]],
  ["mt", "Maltese", "Maltés"],
  ["my", "Burmese", "Birmano"],
  ["na", "Nauru", "Nauruano"],
  ["nb", "Norwegian Bokmål", "Noruego bokmål"],
  ["nd", "North Ndebele", "Ndebele del norte"],
  ["ne", "Nepali", "Nepalí"],
  ["ng", "Ndonga", "Ndonga"],
  ["nl", "Dutch", "Neerlandés", ["holandés", "flamenco", "flemish", "nederlands"]],
  ["nn", "Norwegian Nynorsk", "Noruego nynorsk"],
  ["no", "Norwegian", "Noruego", ["norsk"]],
  ["nr", "South Ndebele", "Ndebele del sur"],
  ["nv", "Navajo", "Navajo"],
  ["ny", "Chichewa", "Chichewa", ["nyanja"]],
  ["oc", "Occitan", "Occitano"],
  ["oj", "Ojibwe", "Ojibwa"],
  ["om", "Oromo", "Oromo"],
  ["or", "Odia", "Oriya"],
  ["os", "Ossetian", "Osético"],
  ["pa", "Punjabi", "Panyabí", ["panjabi"]],
  ["pi", "Pali", "Pali"],
  ["pl", "Polish", "Polaco", ["polski"]],
  ["ps", "Pashto", "Pastún"],
  ["pt", "Portuguese", "Portugués", ["por", "português"]],
  ["qu", "Quechua", "Quechua"],
  ["rm", "Romansh", "Romanche"],
  ["rn", "Kirundi", "Kirundi"],
  ["ro", "Romanian", "Rumano", ["mo", "română"]],
  ["ru", "Russian", "Ruso", ["rus", "русский"]],
  ["rw", "Kinyarwanda", "Kinyarwanda"],
  ["sa", "Sanskrit", "Sánscrito"],
  ["sc", "Sardinian", "Sardo"],
  ["sd", "Sindhi", "Sindi"],
  ["se", "Northern Sami", "Sami septentrional"],
  ["sg", "Sango", "Sango"],
  ["si", "Sinhala", "Cingalés"],
  ["sk", "Slovak", "Eslovaco"],
  ["sl", "Slovenian", "Esloveno"],
  ["sm", "Samoan", "Samoano"],
  ["sn", "Shona", "Shona"],
  ["so", "Somali", "Somalí"],
  ["sq", "Albanian", "Albanés"],
  ["sr", "Serbian", "Serbio"],
  ["ss", "Swati", "Suazi"],
  ["st", "Southern Sotho", "Sesoto"],
  ["su", "Sundanese", "Sundanés"],
  ["sv", "Swedish", "Sueco", ["svenska"]],
  ["sw", "Swahili", "Suajili", ["kiswahili"]],
  ["ta", "Tamil", "Tamil"],
  ["te", "Telugu", "Telugu"],
  ["tg", "Tajik", "Tayiko"],
  ["th", "Thai", "Tailandés"],
  ["ti", "Tigrinya", "Tigriña"],
  ["tk", "Turkmen", "Turcomano"],
  ["tl", "Tagalog", "Tagalo", ["filipino", "fil"]],
  ["tn", "Tswana", "Setsuana"],
  ["to", "Tongan", "Tongano"],
  ["tr", "Turkish", "Turco", ["türkçe"]],
  ["ts", "Tsonga", "Tsonga"],
  ["tt", "Tatar", "Tártaro"],
  ["tw", "Twi", "Twi"],
  ["ty", "Tahitian", "Tahitiano"],
  ["ug", "Uyghur", "Uigur"],
  ["uk", "Ukrainian", "Ucraniano", ["українська"]],
  ["ur", "Urdu", "Urdu"],
  ["uz", "Uzbek", "Uzbeko"],
  ["ve", "Venda", "Venda"],
  ["vi", "Vietnamese", "Vietnamita", ["tiếng việt"]],
  ["vo", "Volapük", "Volapük"],
  ["wa", "Walloon", "Valón"],
  ["wo", "Wolof", "Wólof"],
  ["xh", "Xhosa", "Xhosa"],
  ["yi", "Yiddish", "Yidis", ["ji", "ídish"]],
  ["yo", "Yoruba", "Yoruba"],
  ["za", "Zhuang", "Chuang"],
  ["zh", "Mandarin Chinese", "Chino mandarín", ["zho", "chi", "cmn", "chinese", "chino", "mandarin", "mandarín", "中文", "普通话"]],
  ["zu", "Zulu", "Zulú"],
  // ISO 639-3 additions relevant to patients in the DR.
  ["ase", "American Sign Language", "Lengua de señas americana", ["asl"]],
  ["doq", "Dominican Sign Language", "Lengua de señas dominicana", ["lsd", "lesd"]],
  ["yue", "Cantonese", "Chino cantonés", ["cantonés", "廣東話"]],
];

/** Full catalog, ordered by code. */
export const LANGUAGE_CATALOG: SpokenLanguage[] = ROWS.map(([code, name, nameEs, aliases]) =>
  aliases ? { code, name, nameEs, aliases } : { code, name, nameEs }
);

/**
 * Most common languages among doctors/patients in the DR, pinned (in this order)
 * above the alphabetical list in pickers and the search filter.
 */
export const PINNED_LANGUAGE_CODES: readonly string[] = ["es", "en", "fr", "ht", "pt", "it", "de", "zh"];

/** Max languages stored per doctor (defensive cap for API input). */
export const MAX_DOCTOR_LANGUAGES = 30;

const BY_CODE: Map<string, SpokenLanguage> = new Map(LANGUAGE_CATALOG.map((l) => [l.code, l]));

/** Lowercase, strip accents, and collapse separators so "Creole / Kreyòl" ≈ "creole kreyol". */
export function foldLanguageText(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[\s/·,.;:_()'"|-]+/g, " ")
    .trim();
}

const ALIAS_TO_CODE: Map<string, string> = (() => {
  const map = new Map<string, string>();
  const add = (term: string, code: string) => {
    const key = foldLanguageText(term);
    if (key && !map.has(key)) map.set(key, code);
  };
  // Codes first so a code never gets shadowed by another language's alias.
  for (const l of LANGUAGE_CATALOG) add(l.code, l.code);
  for (const l of LANGUAGE_CATALOG) {
    add(l.name, l.code);
    add(l.nameEs, l.code);
    for (const a of l.aliases ?? []) add(a, l.code);
  }
  return map;
})();

/**
 * Normalize a free-text or code token to a catalog code when possible
 * ("Español" → "es", "Kreyòl" → "ht", "es-DO" → "es", "spa" → "es").
 * Unknown tokens are returned trimmed + lowercased (legacy behaviour).
 */
export function normalizeLanguageCode(raw: string): string {
  const key = String(raw ?? "").trim().toLowerCase().normalize("NFC");
  if (!key) return "";
  const hit = ALIAS_TO_CODE.get(foldLanguageText(key));
  if (hit) return hit;
  // BCP 47 style regional tags: es-DO, pt_BR, zh-Hans…
  const region = /^([a-z]{2,3})[-_][a-z0-9]{2,8}$/.exec(key);
  if (region) {
    const base = ALIAS_TO_CODE.get(region[1]);
    if (base) return base;
  }
  return key;
}

/** Catalog entry for a code or any known alias. */
export function findLanguage(codeOrAlias: string): SpokenLanguage | undefined {
  return BY_CODE.get(normalizeLanguageCode(codeOrAlias));
}

/** True when the token maps to a catalog language. */
export function isKnownLanguage(codeOrAlias: string): boolean {
  return findLanguage(codeOrAlias) !== undefined;
}

/** Display name in the UI language; unknown legacy values are shown as stored. */
export function languageLabel(codeOrAlias: string, uiLang: LanguageUiLang): string {
  const l = findLanguage(codeOrAlias);
  if (!l) return String(codeOrAlias ?? "").trim();
  return uiLang === "es" ? l.nameEs : l.name;
}

/**
 * Normalize a doctor's language list: map aliases to codes, drop blanks,
 * de-duplicate (first occurrence wins), cap length. Accepts an array or a
 * comma-separated string (legacy form input).
 */
export function sanitizeLanguageList(input: unknown): string[] {
  const tokens: unknown[] = Array.isArray(input)
    ? input
    : typeof input === "string"
      ? input.split(",")
      : [];
  const out: string[] = [];
  for (const t of tokens) {
    if (t === null || t === undefined) continue;
    const code = normalizeLanguageCode(String(t));
    if (!code || code.length > 60 || out.includes(code)) continue;
    out.push(code);
    if (out.length >= MAX_DOCTOR_LANGUAGES) break;
  }
  return out;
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

/** Language option. */
export type LanguageOption = {
  code: string;
  /** Name in the current UI language */
  label: string;
  pinned: boolean;
  /** Folded haystack: both names, code, aliases */
  search: string;
};

/**
 * Picker/filter options for a UI language: pinned DR languages first (fixed
 * order), then every other language alphabetically by its localized name.
 */
export function languageOptions(uiLang: LanguageUiLang): LanguageOption[] {
  const toOption = (l: SpokenLanguage, pinned: boolean): LanguageOption => ({
    code: l.code,
    label: uiLang === "es" ? l.nameEs : l.name,
    pinned,
    search: foldLanguageText([l.nameEs, l.name, l.code, ...(l.aliases ?? [])].join(" | ")),
  });
  const pinned = PINNED_LANGUAGE_CODES.map((c) => BY_CODE.get(c))
    .filter((l): l is SpokenLanguage => Boolean(l))
    .map((l) => toOption(l, true));
  const rest = LANGUAGE_CATALOG.filter((l) => !PINNED_LANGUAGE_CODES.includes(l.code))
    .map((l) => toOption(l, false))
    .sort((a, b) => a.label.localeCompare(b.label, uiLang, { sensitivity: "base" }));
  return [...pinned, ...rest];
}

/**
 * Typeahead filter (accent-insensitive, matches either language's name, the
 * code, or aliases). Empty query returns the input unchanged. Otherwise
 * word-prefix matches rank before substring matches; order is stable.
 */
export function filterLanguageOptions(options: LanguageOption[], query: string): LanguageOption[] {
  const q = foldLanguageText(query);
  if (!q) return options;
  const prefix: LanguageOption[] = [];
  const inner: LanguageOption[] = [];
  for (const o of options) {
    const label = foldLanguageText(o.label);
    if (label.startsWith(q) || o.code === q) prefix.push(o);
    else if (o.search.split(" ").some((w) => w.startsWith(q)) || o.search.includes(q)) inner.push(o);
  }
  return [...prefix, ...inner];
}
