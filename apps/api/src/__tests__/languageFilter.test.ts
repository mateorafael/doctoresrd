import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  LANGUAGE_CATALOG,
  doctorSpeaksLanguage,
  normalizeLanguageCode,
} from "@doctoresrd/shared";
import { doctors, isPubliclyListed } from "../data/fake";

describe("language catalog", () => {
  it("includes DR-relevant codes es, en, fr, ht", () => {
    const codes = LANGUAGE_CATALOG.map((l) => l.code);
    assert.deepEqual(codes, ["es", "en", "fr", "ht"]);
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
});

describe("GET /doctors language filter (matching logic)", () => {
  function filterByLanguage(language: string) {
    return doctors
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
