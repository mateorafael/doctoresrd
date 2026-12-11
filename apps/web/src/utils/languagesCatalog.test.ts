import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  LANGUAGE_CATALOG,
  filterLanguageOptions,
  languageLabel,
  languageOptions,
  sanitizeLanguageList,
} from "./languagesCatalog";

describe("web languages catalog mirror", () => {
  it("has no local copy: re-exports packages/shared/src/languagesCatalog.ts", () => {
    const web = readFileSync(new URL("./languagesCatalog.ts", import.meta.url), "utf8");
    assert.match(web, /export \* from "\.\.\/\.\.\/\.\.\/\.\.\/packages\/shared\/src\/languagesCatalog";/);
    assert.ok(!/export (function|const|type|interface) /.test(web), "no duplicated definitions in the web copy");
  });

  it("offers the whole catalog, pinned DR languages first", () => {
    assert.ok(LANGUAGE_CATALOG.length >= 180);
    const es = languageOptions("es");
    assert.deepEqual(
      es.slice(0, 8).map((o) => o.label),
      ["Español", "Inglés", "Francés", "Creole haitiano", "Portugués", "Italiano", "Alemán", "Chino mandarín"]
    );
    const en = languageOptions("en");
    assert.deepEqual(
      en.slice(0, 4).map((o) => o.label),
      ["Spanish", "English", "French", "Haitian Creole"]
    );
  });

  it("typeahead finds languages by partial, accent-free text", () => {
    const es = languageOptions("es");
    assert.equal(filterLanguageOptions(es, "port")[0].code, "pt");
    assert.equal(filterLanguageOptions(es, "aleman")[0].code, "de");
    assert.equal(filterLanguageOptions(es, "senas")[0].code, "ase");
  });

  it("profile helpers turn legacy values into de-duplicated codes + names", () => {
    const codes = sanitizeLanguageList(["Español", "es", "English", "Creole / Kreyòl"]);
    assert.deepEqual(codes, ["es", "en", "ht"]);
    assert.deepEqual(
      codes.map((c) => languageLabel(c, "es")),
      ["Español", "Inglés", "Creole haitiano"]
    );
    assert.deepEqual(
      codes.map((c) => languageLabel(c, "en")),
      ["Spanish", "English", "Haitian Creole"]
    );
  });
});
