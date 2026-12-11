import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../i18n/context";
import { ProfileUrlInput } from "./ProfileUrlInput";
import { ProfileLinks } from "./ProfileLinks";
import {
  blurProfileUrlDraft,
  isProfileUrlField,
  profileUrlDraftsFrom,
  profileUrlDraftsToSave,
} from "../utils/profileUrlDraft";

function render(el: ReturnType<typeof createElement>): string {
  return renderToStaticMarkup(createElement(I18nProvider, null, el)).replace(/&quot;/g, '"').replace(/&amp;/g, "&");
}

const noop = () => {};

describe("web profileUrls mirror", () => {
  it("has no local copy: re-exports packages/shared/src/profileUrls.ts", () => {
    const web = readFileSync(new URL("../utils/profileUrls.ts", import.meta.url), "utf8");
    assert.match(web, /export \* from "\.\.\/\.\.\/\.\.\/\.\.\/packages\/shared\/src\/profileUrls";/);
    assert.ok(!/export (function|const|type|interface) /.test(web), "no duplicated definitions in the web copy");
  });
});

describe("profile link drafts", () => {
  it("shows saved URLs without https:// and Instagram as @usuario", () => {
    assert.deepEqual(
      profileUrlDraftsFrom({
        websiteUrl: "https://www.miclinica.com",
        publicationsUrl: "http://pubmed.ncbi.nlm.nih.gov/?term=x",
        instagramUrl: "https://www.instagram.com/drmaria",
      }),
      { websiteUrl: "www.miclinica.com", publicationsUrl: "http://pubmed.ncbi.nlm.nih.gov/?term=x", instagramUrl: "@drmaria" }
    );
    assert.deepEqual(profileUrlDraftsFrom(null), { websiteUrl: "", publicationsUrl: "", instagramUrl: "" });
  });

  it("normalizes on blur", () => {
    assert.equal(blurProfileUrlDraft("websiteUrl", "miclinica.com"), "www.miclinica.com");
    assert.equal(blurProfileUrlDraft("websiteUrl", "https://miclinica.com.do/"), "www.miclinica.com.do");
    assert.equal(blurProfileUrlDraft("websiteUrl", "http://miclinica.com"), "http://www.miclinica.com");
    assert.equal(blurProfileUrlDraft("websiteUrl", "blog.miclinica.com"), "blog.miclinica.com");
    assert.equal(blurProfileUrlDraft("instagramUrl", "drmaria"), "@drmaria");
    assert.equal(blurProfileUrlDraft("instagramUrl", "instagram.com/drmaria"), "@drmaria");
    assert.equal(blurProfileUrlDraft("websiteUrl", ""), "");
    assert.equal(blurProfileUrlDraft("websiteUrl", "mi clinica"), null);
    assert.equal(blurProfileUrlDraft("websiteUrl", "miclinica"), null);
  });

  it("builds full URLs on save and flags invalid fields", () => {
    assert.deepEqual(profileUrlDraftsToSave({ websiteUrl: "miclinica.com", publicationsUrl: "", instagramUrl: "@drmaria" }), {
      ok: true,
      values: { websiteUrl: "https://www.miclinica.com", publicationsUrl: "", instagramUrl: "https://www.instagram.com/drmaria" },
    });
    assert.deepEqual(profileUrlDraftsToSave({ websiteUrl: "miclinica.com", publicationsUrl: "sin punto", instagramUrl: "@dr maria" }), {
      ok: false,
      errors: { publicationsUrl: true, instagramUrl: true },
      firstField: "publicationsUrl",
    });
    assert.equal(isProfileUrlField("websiteUrl"), true);
    assert.equal(isProfileUrlField("photoUrl"), false);
  });
});

describe("ProfileUrlInput", () => {
  it("website: fixed https:// prefix, plain text input with miclinica.com placeholder", () => {
    const html = render(createElement(ProfileUrlInput, { field: "websiteUrl", label: "Sitio web", value: "", onChange: noop }));
    assert.match(html, /<span class="url-input__prefix" aria-hidden="true">https:\/\/<\/span><input id="profile-url-websiteUrl"/);
    assert.match(html, /type="text"/);
    assert.match(html, /inputMode="url"|inputmode="url"/);
    assert.match(html, /placeholder="miclinica.com"/);
    assert.doesNotMatch(html, /type="url"/, "type=url would make the browser reject miclinica.com");
    assert.doesNotMatch(html, /role="alert"/);
  });

  it("hides the prefix when the doctor typed http:// themselves", () => {
    const html = render(createElement(ProfileUrlInput, { field: "websiteUrl", label: "Sitio web", value: "http://www.miclinica.com", onChange: noop }));
    assert.doesNotMatch(html, /url-input__prefix/);
  });

  it("Instagram: @usuario placeholder, no https:// prefix", () => {
    const html = render(createElement(ProfileUrlInput, { field: "instagramUrl", label: "Instagram", value: "", onChange: noop }));
    assert.match(html, /placeholder="@usuario"/);
    assert.doesNotMatch(html, /url-input__prefix/);
  });

  it("shows a Spanish error when invalid", () => {
    const web = render(createElement(ProfileUrlInput, { field: "websiteUrl", label: "Sitio web", value: "mi clinica", onChange: noop, invalid: true }));
    assert.match(web, /aria-invalid="true"/);
    assert.match(web, /role="alert">Enlace inválido: escribe una dirección como miclinica.com, sin espacios.</);
    const ig = render(createElement(ProfileUrlInput, { field: "instagramUrl", label: "Instagram", value: "@dr maria", onChange: noop, invalid: true }));
    assert.match(ig, /Instagram inválido: escribe tu usuario \(@usuario\)/);
  });
});

describe("public ProfileLinks", () => {
  it("links to normalized URLs in a new tab with rel=noopener", () => {
    const html = render(
      createElement(ProfileLinks, { websiteUrl: "miclinica.com", publicationsUrl: "https://pubmed.ncbi.nlm.nih.gov/?term=x", instagramUrl: "@drmaria" })
    );
    const links = html.match(/<a [^>]+>[^<]+<\/a>/g) ?? [];
    assert.equal(links.length, 3);
    assert.match(links[0], /href="https:\/\/www.miclinica.com" target="_blank" rel="noopener noreferrer">Sitio web</);
    assert.match(links[1], /href="https:\/\/pubmed.ncbi.nlm.nih.gov\/\?term=x" target="_blank" rel="noopener noreferrer">Publicaciones</);
    assert.match(links[2], /href="https:\/\/www.instagram.com\/drmaria" target="_blank" rel="noopener noreferrer">Instagram</);
  });

  it("skips empty or unusable links and renders nothing when none remain", () => {
    const one = render(createElement(ProfileLinks, { websiteUrl: "javascript:alert(1)", instagramUrl: "https://www.instagram.com/drmaria" }));
    assert.equal((one.match(/<a /g) ?? []).length, 1);
    assert.equal(render(createElement(ProfileLinks, {})), "");
  });
});
