import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  LANGUAGE_CATALOG,
  PINNED_LANGUAGE_CODES,
  MAX_DOCTOR_LANGUAGES,
  doctorSpeaksLanguage,
  filterLanguageOptions,
  findLanguage,
  languageLabel,
  languageOptions,
  normalizeLanguageCode,
  sanitizeLanguageList,
} from "@doctoresrd/shared";
import { doctors, isPubliclyListed } from "../data/fake";

// Matching-only fixture: paid doctors already verified by the administrator.
const listingFixtures = doctors.map((d) => ({ ...d, verificationStatus: "verified" as const, licenseVerifiedUntil: null }));

describe("language catalog", () => {
  const codes = LANGUAGE_CATALOG.map((l) => l.code);

  it("is a full world catalog (all ISO 639-1 codes + DR extras)", () => {
    assert.ok(LANGUAGE_CATALOG.length >= 180, `only ${LANGUAGE_CATALOG.length} languages`);
    assert.equal(codes.filter((c) => c.length === 2).length, 183);
    for (const c of ["es", "en", "fr", "ht", "pt", "it", "de", "zh", "ar", "ja", "ru", "ko", "hi", "nl"]) {
      assert.ok(codes.includes(c), `missing ${c}`);
    }
    for (const c of ["ase", "doq", "yue"]) assert.ok(codes.includes(c), `missing ${c}`);
  });

  it("has unique lowercase codes and non-empty ES/EN names", () => {
    assert.equal(new Set(codes).size, codes.length);
    for (const l of LANGUAGE_CATALOG) {
      assert.match(l.code, /^[a-z]{2,3}$/);
      assert.ok(l.name.trim(), `no EN name for ${l.code}`);
      assert.ok(l.nameEs.trim(), `no ES name for ${l.code}`);
    }
  });

  it("uses the expected DR labels", () => {
    assert.equal(languageLabel("es", "es"), "Español");
    assert.equal(languageLabel("en", "es"), "Inglés");
    assert.equal(languageLabel("ht", "es"), "Creole haitiano");
    assert.equal(languageLabel("ht", "en"), "Haitian Creole");
    assert.equal(languageLabel("zh", "es"), "Chino mandarín");
    assert.equal(languageLabel("de", "en"), "German");
  });

  it("pins the most common DR languages in a fixed order", () => {
    assert.deepEqual([...PINNED_LANGUAGE_CODES], ["es", "en", "fr", "ht", "pt", "it", "de", "zh"]);
    for (const uiLang of ["es", "en"] as const) {
      const opts = languageOptions(uiLang);
      assert.equal(opts.length, LANGUAGE_CATALOG.length);
      assert.deepEqual(
        opts.slice(0, PINNED_LANGUAGE_CODES.length).map((o) => o.code),
        [...PINNED_LANGUAGE_CODES]
      );
      assert.ok(opts.slice(0, 8).every((o) => o.pinned));
      assert.ok(opts.slice(8).every((o) => !o.pinned));
      assert.equal(new Set(opts.map((o) => o.code)).size, opts.length);
    }
  });

  it("sorts the non-pinned rest alphabetically in the UI language", () => {
    for (const uiLang of ["es", "en"] as const) {
      const rest = languageOptions(uiLang).slice(PINNED_LANGUAGE_CODES.length);
      for (let i = 1; i < rest.length; i++) {
        assert.ok(
          rest[i - 1].label.localeCompare(rest[i].label, uiLang, { sensitivity: "base" }) <= 0,
          `${uiLang}: ${rest[i - 1].label} > ${rest[i].label}`
        );
      }
    }
    // Localized: Árabe sorts with A in Spanish, Arabic in English.
    const es = languageOptions("es").map((o) => o.label);
    assert.ok(es.indexOf("Árabe") < es.indexOf("Bengalí"));
    const en = languageOptions("en").map((o) => o.label);
    assert.ok(en.indexOf("Arabic") < en.indexOf("Bengali"));
  });

  it("typeahead filter is accent-insensitive and matches either language", () => {
    const es = languageOptions("es");
    assert.equal(filterLanguageOptions(es, "")[0].code, "es");
    assert.equal(filterLanguageOptions(es, "frances")[0].code, "fr");
    assert.equal(filterLanguageOptions(es, "French")[0].code, "fr");
    assert.equal(filterLanguageOptions(es, "kreyol")[0].code, "ht");
    assert.equal(filterLanguageOptions(es, "jap")[0].code, "ja");
    assert.ok(filterLanguageOptions(es, "chino").some((o) => o.code === "yue"));
    assert.deepEqual(filterLanguageOptions(es, "zzzz"), []);
  });
});

describe("legacy language values", () => {
  it("maps stored names, ISO 639-2/3 codes and regional tags to codes", () => {
    const cases: Array<[string, string]> = [
      ["Español", "es"],
      ["espanol", "es"],
      ["Spanish", "es"],
      ["spa", "es"],
      ["es-DO", "es"],
      ["ENGLISH", "en"],
      ["Inglés", "en"],
      ["en_US", "en"],
      ["Francés", "fr"],
      ["fre", "fr"],
      ["Creole / Kreyòl", "ht"],
      ["Creole/Kreyòl", "ht"],
      ["criollo haitiano", "ht"],
      ["hat", "ht"],
      ["Portugués", "pt"],
      ["pt-BR", "pt"],
      ["Deutsch", "de"],
      ["Mandarín", "zh"],
      ["iw", "he"],
    ];
    for (const [raw, code] of cases) assert.equal(normalizeLanguageCode(raw), code, raw);
    assert.equal(findLanguage("Creole / Kreyòl")?.code, "ht");
  });

  it("keeps unknown legacy tokens (lowercased) instead of dropping them", () => {
    assert.equal(normalizeLanguageCode("  Klingon "), "klingon");
    assert.equal(languageLabel("Klingon", "es"), "Klingon");
  });

  it("sanitizes lists: codes, de-duplicated, blanks dropped, capped", () => {
    assert.deepEqual(sanitizeLanguageList(["es", "Español", "English", "", "  ", "ht", "Kreyòl"]), ["es", "en", "ht"]);
    assert.deepEqual(sanitizeLanguageList("es, English, fr"), ["es", "en", "fr"]);
    assert.deepEqual(sanitizeLanguageList(null), []);
    const many = LANGUAGE_CATALOG.map((l) => l.code);
    assert.equal(sanitizeLanguageList(many).length, MAX_DOCTOR_LANGUAGES);
  });
});

describe("normalizeLanguageCode", () => {
  it("maps aliases and accents to catalog codes", () => {
    assert.equal(normalizeLanguageCode("es"), "es");
    assert.equal(normalizeLanguageCode("Español"), "es");
    assert.equal(normalizeLanguageCode("english"), "en");
    assert.equal(normalizeLanguageCode("Français"), "fr");
    assert.equal(normalizeLanguageCode("Kreyòl"), "ht");
    assert.equal(normalizeLanguageCode("creole"), "ht");
  });
});

describe("doctorSpeaksLanguage", () => {
  it("matches stored codes and filter aliases", () => {
    assert.equal(doctorSpeaksLanguage(["es", "en"], "en"), true);
    assert.equal(doctorSpeaksLanguage(["es", "en"], "English"), true);
    assert.equal(doctorSpeaksLanguage(["es"], "fr"), false);
    assert.equal(doctorSpeaksLanguage(["ht"], "creole"), true);
    assert.equal(doctorSpeaksLanguage([], "es"), false);
  });

  it("matches newly available catalog codes", () => {
    assert.equal(doctorSpeaksLanguage(["es", "pt"], "pt"), true);
    assert.equal(doctorSpeaksLanguage(["es", "zh", "de"], "de"), true);
    assert.equal(doctorSpeaksLanguage(["es", "doq"], "doq"), true);
    assert.equal(doctorSpeaksLanguage(["es", "ja"], "ko"), false);
  });

  it("legacy stored values still match code filters", () => {
    assert.equal(doctorSpeaksLanguage(["Español", "English"], "en"), true);
    assert.equal(doctorSpeaksLanguage(["Creole / Kreyòl"], "ht"), true);
    assert.equal(doctorSpeaksLanguage(["Portugués"], "pt"), true);
    assert.equal(doctorSpeaksLanguage(["es-DO"], "es"), true);
    assert.equal(doctorSpeaksLanguage(["Español"], "fr"), false);
  });
});

describe("GET /doctors language filter (matching logic)", () => {
  function filterByLanguage(language: string) {
    return listingFixtures
      .filter(isPubliclyListed)
      .filter((d) => doctorSpeaksLanguage(d.languages, language));
  }

  it("returns only public doctors who speak English", () => {
    const hits = filterByLanguage("en");
    assert.ok(hits.length >= 1);
    assert.ok(hits.every((d) => doctorSpeaksLanguage(d.languages, "en")));
    assert.ok(hits.some((d) => d.id === "doc-1"));
  });

  it("returns Haitian Creole speakers among public doctors", () => {
    const hits = filterByLanguage("ht");
    assert.ok(hits.some((d) => d.id === "doc-2"));
    assert.ok(hits.every((d) => doctorSpeaksLanguage(d.languages, "ht")));
  });

  it("returns French speakers among public doctors", () => {
    const hits = filterByLanguage("fr");
    assert.ok(hits.some((d) => d.id === "doc-6"));
    assert.ok(hits.every((d) => doctorSpeaksLanguage(d.languages, "fr")));
  });

  it("returns Portuguese speakers among public doctors", () => {
    const hits = filterByLanguage("pt");
    assert.ok(hits.some((d) => d.id === "doc-3"));
    assert.ok(hits.every((d) => doctorSpeaksLanguage(d.languages, "pt")));
    assert.deepEqual(filterByLanguage("ko"), []);
  });

  it("accepts Español alias for Spanish filter", () => {
    const byCode = filterByLanguage("es");
    const byAlias = filterByLanguage("Español");
    assert.deepEqual(
      byCode.map((d) => d.id).sort(),
      byAlias.map((d) => d.id).sort()
    );
    assert.ok(byCode.length >= 1);
  });
});
