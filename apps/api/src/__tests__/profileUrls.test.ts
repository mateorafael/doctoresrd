import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Server } from "node:http";
import express from "express";
import {
  PROFILE_URL_FIELDS,
  isBareDomain,
  normalizeProfileUrl,
  normalizeProfileUrlField,
  profileLinkHref,
  profileUrlInputText,
  hasExplicitScheme,
  normalizeOptionalUrl,
} from "@doctoresrd/shared";
import { getDoctor } from "../data/fake";
import { signToken } from "../middleware/auth";
import { doctorsRouter } from "../routes/doctors";

function website(raw: unknown): string | undefined {
  const r = normalizeProfileUrl(raw);
  assert.ok(r.ok, `expected ${JSON.stringify(raw)} to be valid`);
  return r.value;
}

function instagram(raw: unknown): string | undefined {
  const r = normalizeProfileUrl(raw, "instagram");
  assert.ok(r.ok, `expected ${JSON.stringify(raw)} to be a valid Instagram value`);
  return r.value;
}

function assertInvalid(raw: unknown, kind: "website" | "instagram" = "website"): void {
  assert.deepEqual(normalizeProfileUrl(raw, kind), { ok: false, code: "INVALID_URL" }, `expected ${JSON.stringify(raw)} to be invalid`);
}

describe("normalizeProfileUrl (website / publications)", () => {
  const cases: [string, string][] = [
    ["miclinica.com", "https://www.miclinica.com"],
    ["  miclinica.com  ", "https://www.miclinica.com"],
    ["www.miclinica.com", "https://www.miclinica.com"],
    ["https://miclinica.com", "https://www.miclinica.com"],
    ["https://www.miclinica.com", "https://www.miclinica.com"],
    ["https://www.miclinica.com/", "https://www.miclinica.com"],
    ["http://miclinica.com", "http://www.miclinica.com"],
    ["http://www.miclinica.com", "http://www.miclinica.com"],
    ["HTTPS://MiClinica.COM/Citas", "https://www.miclinica.com/Citas"],
    ["miclinica.com.do", "https://www.miclinica.com.do"],
    ["clinica.do", "https://www.clinica.do"],
    ["centro.gob.do", "https://www.centro.gob.do"],
    ["miclinica.co.uk", "https://www.miclinica.co.uk"],
    ["miclinica.com/contacto?ref=drd#mapa", "https://www.miclinica.com/contacto?ref=drd#mapa"],
    ["miclinica.com:8080/citas", "https://www.miclinica.com:8080/citas"],
    ["//miclinica.com", "https://www.miclinica.com"],
    ["miclinica.com.", "https://www.miclinica.com"],
    ["blog.miclinica.com", "https://blog.miclinica.com"],
    ["citas.miclinica.com.do", "https://citas.miclinica.com.do"],
    ["https://blog.miclinica.com/post", "https://blog.miclinica.com/post"],
    ["pubmed.ncbi.nlm.nih.gov/?term=Maria+Fernandez", "https://pubmed.ncbi.nlm.nih.gov/?term=Maria+Fernandez"],
    ["scholar.google.com/citations?user=abc", "https://scholar.google.com/citations?user=abc"],
    ["researchgate.net/profile/Maria", "https://www.researchgate.net/profile/Maria"],
    ["orcid.org/0000-0002-1825-0097", "https://orcid.org/0000-0002-1825-0097"],
    ["doi.org/10.1000/182", "https://doi.org/10.1000/182"],
    ["x.com/drmaria", "https://x.com/drmaria"],
    ["wa.me/18095551234", "https://wa.me/18095551234"],
    ["linktr.ee/drmaria", "https://linktr.ee/drmaria"],
    ["youtu.be/abc123", "https://youtu.be/abc123"],
    ["facebook.com/drmaria", "https://www.facebook.com/drmaria"],
    ["m.facebook.com/drmaria", "https://m.facebook.com/drmaria"],
    ["linkedin.com/in/drmaria", "https://www.linkedin.com/in/drmaria"],
    ["instagram.com/drmaria", "https://www.instagram.com/drmaria"],
    ["mi-clinica.com", "https://www.mi-clinica.com"],
  ];
  for (const [input, expected] of cases) {
    it(`${JSON.stringify(input)} → ${expected}`, () => {
      assert.equal(website(input), expected);
    });
  }

  it("is idempotent: normalizing a normalized URL changes nothing", () => {
    for (const [, expected] of cases) {
      assert.equal(website(expected), expected);
    }
  });

  it("empty, blank, null and undefined clear the link", () => {
    for (const raw of ["", "   ", null, undefined]) {
      assert.deepEqual(normalizeProfileUrl(raw), { ok: true, value: undefined });
    }
  });

  it("rejects obviously invalid values", () => {
    for (const raw of [
      "mi clinica.com",
      "miclinica .com",
      "https://mi clinica.com",
      "miclinica",
      "localhost:3000",
      "https://",
      "http://",
      "www",
      ".com",
      "miclinica.",
      "-miclinica.com",
      "miclinica-.com",
      "mi_clinica.com",
      "miclinica.c",
      "192.168.0.1",
      "javascript:alert(1)",
      "mailto:dra@miclinica.com",
      "ftp://miclinica.com",
      "tel:8095551234",
      "https://user:pass@miclinica.com",
      "@drmaria",
      `${"a".repeat(2050)}.com`,
    ]) {
      assertInvalid(raw);
    }
    assertInvalid(42);
    assertInvalid({ url: "miclinica.com" });
  });
});

describe("normalizeProfileUrl (Instagram)", () => {
  const cases: [string, string][] = [
    ["@drmaria", "https://www.instagram.com/drmaria"],
    ["drmaria", "https://www.instagram.com/drmaria"],
    [" @dra.elena_vargas ", "https://www.instagram.com/dra.elena_vargas"],
    ["dra.elena", "https://www.instagram.com/dra.elena"],
    ["instagram.com/drmaria", "https://www.instagram.com/drmaria"],
    ["www.instagram.com/drmaria/", "https://www.instagram.com/drmaria"],
    ["http://instagram.com/drmaria", "https://www.instagram.com/drmaria"],
    ["https://m.instagram.com/drmaria?igsh=abc123", "https://www.instagram.com/drmaria"],
    ["https://www.instagram.com/drmaria", "https://www.instagram.com/drmaria"],
    ["instagr.am/drmaria", "https://www.instagram.com/drmaria"],
    ["linktr.ee/drmaria", "https://linktr.ee/drmaria"],
  ];
  for (const [input, expected] of cases) {
    it(`${JSON.stringify(input)} → ${expected}`, () => {
      assert.equal(instagram(input), expected);
      assert.equal(instagram(expected), expected);
    });
  }

  it("rejects invalid usernames and bare instagram.com", () => {
    for (const raw of ["@", "@dr maria", "dr maria", "@dr-maria", "@" + "a".repeat(31), "@.drmaria", "@drmaria.", "instagram.com", "https://www.instagram.com/"]) {
      assertInvalid(raw, "instagram");
    }
  });

  it("the instagramUrl field uses the Instagram rules, the others the website rules", () => {
    assert.deepEqual(PROFILE_URL_FIELDS, ["websiteUrl", "publicationsUrl", "instagramUrl"]);
    assert.deepEqual(normalizeProfileUrlField("instagramUrl", "@drmaria"), { ok: true, value: "https://www.instagram.com/drmaria" });
    assert.equal(normalizeProfileUrlField("websiteUrl", "@drmaria").ok, false);
    assert.deepEqual(normalizeProfileUrlField("publicationsUrl", "miclinica.com.do"), { ok: true, value: "https://www.miclinica.com.do" });
  });
});

describe("profile URL helpers", () => {
  it("isBareDomain: registrable domains yes, subdomains no", () => {
    for (const h of ["miclinica.com", "clinica.do", "miclinica.com.do", "miclinica.co.uk", "centro.gob.do"]) assert.equal(isBareDomain(h), true, h);
    for (const h of ["blog.miclinica.com", "www.miclinica.com", "citas.miclinica.com.do", "a.b.c.d"]) assert.equal(isBareDomain(h), false, h);
  });

  it("profileLinkHref returns a clickable URL or null", () => {
    assert.equal(profileLinkHref("miclinica.com"), "https://www.miclinica.com");
    assert.equal(profileLinkHref("@drmaria", "instagram"), "https://www.instagram.com/drmaria");
    assert.equal(profileLinkHref("javascript:alert(1)"), null);
    assert.equal(profileLinkHref(""), null);
    assert.equal(profileLinkHref(undefined), null);
  });

  it("profileUrlInputText strips https:// (the input shows it as a fixed prefix)", () => {
    assert.equal(profileUrlInputText("https://www.miclinica.com"), "www.miclinica.com");
    assert.equal(profileUrlInputText("http://www.miclinica.com"), "http://www.miclinica.com");
    assert.equal(profileUrlInputText("https://www.instagram.com/drmaria", "instagram"), "@drmaria");
    assert.equal(profileUrlInputText("https://www.instagram.com/p/abc/xyz", "instagram"), "www.instagram.com/p/abc/xyz");
    assert.equal(profileUrlInputText(undefined), "");
    assert.equal(hasExplicitScheme("http://miclinica.com"), true);
    assert.equal(hasExplicitScheme("miclinica.com"), false);
  });

  it("legacy normalizeOptionalUrl follows the same rules", () => {
    assert.equal(normalizeOptionalUrl("miclinica.com"), "https://www.miclinica.com");
    assert.equal(normalizeOptionalUrl(""), undefined);
    assert.throws(() => normalizeOptionalUrl("mi clinica"), /INVALID_URL/);
  });
});

type Call = (path: string, body: unknown, doctorId: string) => Promise<{ status: number; json: any }>;

async function withApp(run: (call: Call) => Promise<void>): Promise<void> {
  const app = express();
  app.use(express.json());
  app.use("/doctors", doctorsRouter);
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no address");
  const call: Call = async (path, body, doctorId) => {
    const res = await fetch(`http://127.0.0.1:${addr.port}/doctors${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${signToken({ sub: doctorId, role: "doctor", email: `${doctorId}@example.com` })}`,
      },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: await res.json() };
  };
  try {
    await run(call);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe("POST /doctors/me/profile link normalization", () => {
  it("stores normalized URLs for website, publications and Instagram", async () => {
    const doc = getDoctor("doc-1")!;
    const before = { websiteUrl: doc.websiteUrl, publicationsUrl: doc.publicationsUrl, instagramUrl: doc.instagramUrl };
    try {
      await withApp(async (call) => {
        const r = await call(
          "/me/profile",
          { websiteUrl: "miclinica.com.do", publicationsUrl: "pubmed.ncbi.nlm.nih.gov/?term=Fernandez", instagramUrl: "@dra.maria" },
          "doc-1"
        );
        assert.equal(r.status, 200);
        assert.equal(r.json.websiteUrl, "https://www.miclinica.com.do");
        assert.equal(r.json.publicationsUrl, "https://pubmed.ncbi.nlm.nih.gov/?term=Fernandez");
        assert.equal(r.json.instagramUrl, "https://www.instagram.com/dra.maria");
        assert.equal(getDoctor("doc-1")!.websiteUrl, "https://www.miclinica.com.do");

        const http = await call("/me/profile", { websiteUrl: "http://miclinica.com", instagramUrl: "instagram.com/dra.maria/" }, "doc-1");
        assert.equal(http.status, 200);
        assert.equal(http.json.websiteUrl, "http://www.miclinica.com");
        assert.equal(http.json.instagramUrl, "https://www.instagram.com/dra.maria");
        assert.equal(http.json.publicationsUrl, "https://pubmed.ncbi.nlm.nih.gov/?term=Fernandez", "omitted fields are untouched");

        const sub = await call("/me/profile", { websiteUrl: "https://blog.miclinica.com" }, "doc-1");
        assert.equal(sub.json.websiteUrl, "https://blog.miclinica.com");

        const cleared = await call("/me/profile", { websiteUrl: "", instagramUrl: "   " }, "doc-1");
        assert.equal(cleared.status, 200);
        assert.equal(cleared.json.websiteUrl, undefined);
        assert.equal(cleared.json.instagramUrl, undefined);
      });
    } finally {
      Object.assign(doc, before);
    }
  });

  it("rejects an invalid link with a Spanish message and saves nothing", async () => {
    const doc = getDoctor("doc-1")!;
    const before = { name: doc.name, websiteUrl: doc.websiteUrl, instagramUrl: doc.instagramUrl };
    await withApp(async (call) => {
      const bad = await call("/me/profile", { name: "No debe guardarse", websiteUrl: "mi clinica.com" }, "doc-1");
      assert.equal(bad.status, 400);
      assert.equal(bad.json.code, "INVALID_URL");
      assert.equal(bad.json.field, "websiteUrl");
      assert.match(bad.json.error, /Sitio web inválido.*miclinica\.com/);

      const noDot = await call("/me/profile", { publicationsUrl: "miclinica" }, "doc-1");
      assert.equal(noDot.status, 400);
      assert.equal(noDot.json.field, "publicationsUrl");
      assert.match(noDot.json.error, /publicaciones inválido/);

      const ig = await call("/me/profile", { instagramUrl: "@dr maria" }, "doc-1");
      assert.equal(ig.status, 400);
      assert.equal(ig.json.field, "instagramUrl");
      assert.match(ig.json.error, /Instagram inválido/);

      const js = await call("/me/profile", { websiteUrl: "javascript:alert(1)" }, "doc-1");
      assert.equal(js.status, 400);
    });
    assert.equal(doc.name, before.name);
    assert.equal(doc.websiteUrl, before.websiteUrl);
    assert.equal(doc.instagramUrl, before.instagramUrl);
  });
});
