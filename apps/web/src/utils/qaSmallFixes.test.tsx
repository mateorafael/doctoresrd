/** QA wrap-up small fixes: I-08, I-09, I-11, I-13, I-14. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { dict } from "../i18n/dict";
import { adminQueueTitleKey, adminVerificationQueue, canAdminApprove, isMissingExequatur } from "./freeMode";
import { reportTypeOptions } from "./reportProblem";
import { VERIFICATION_REJECTION_REASON_KEYS, verificationSubmitLabelKey } from "./billingState";
import { bookingPrefill } from "./bookingPrefill";
import { shouldLoadHeroVideo, HERO_VIDEO_MIN_WIDTH_QUERY } from "./heroVideo";

describe("I-08 one word for appointments", () => {
  it("doctor area heading says «Mis citas» like the patient area", () => {
    assert.equal(dict.es.myBookings, "Mis citas");
    assert.ok(!Object.values(dict.es).some((v) => String(v).includes("Mis reservas")));
  });
});

describe("I-09 no paid-plan wording in free mode", () => {
  it("admin queue title", () => {
    assert.equal(dict.es[adminQueueTitleKey(true)], "Verificaciones pendientes");
    assert.equal(adminQueueTitleKey(false), "adminUrgentQueue");
  });
  it("report form drops «Pago» only in free mode", () => {
    assert.ok(!reportTypeOptions(true).includes("payment"));
    assert.ok(reportTypeOptions(false).includes("payment"));
    assert.equal(reportTypeOptions(true).length, 4);
  });
});

describe("I-11 booking prefill for a logged-in patient", () => {
  it("copies name / phone / email, tolerating nulls", () => {
    assert.deepEqual(bookingPrefill({ name: " Ana Pérez ", phone: "809-555-0101", email: "ana@example.com" }), {
      patientName: "Ana Pérez",
      phone: "809-555-0101",
      email: "ana@example.com",
    });
    assert.deepEqual(bookingPrefill({ name: "Ana", phone: null, email: "a@b.co" }), { patientName: "Ana", phone: "", email: "a@b.co" });
    assert.deepEqual(bookingPrefill(null), { patientName: "", phone: "", email: "" });
  });
});

describe("I-13 hero video only on wide screens without Save-Data", () => {
  const env = (wide: boolean, saveData?: boolean) => ({
    matchMedia: (q: string) => ({ matches: q === HERO_VIDEO_MIN_WIDTH_QUERY && wide }),
    navigator: { connection: saveData === undefined ? undefined : { saveData } },
  });
  it("desktop loads it", () => assert.equal(shouldLoadHeroVideo(env(true)), true));
  it("phone width does not", () => assert.equal(shouldLoadHeroVideo(env(false)), false));
  it("Save-Data does not", () => assert.equal(shouldLoadHeroVideo(env(true, true)), false));
  it("no window (SSR/prerender) does not", () => assert.equal(shouldLoadHeroVideo(undefined), false));
  it("Layout uses a poster and no static <source> (prerendered HTML must not start the download)", () => {
    const src = readFileSync(new URL("../components/Layout.tsx", import.meta.url), "utf8");
    assert.match(src, /poster=\{HERO_POSTER\}/);
    assert.ok(!src.includes('<source src="/bg-hero.mp4"'));
    assert.ok(readFileSync(new URL("../../public/bg-hero-poster.jpg", import.meta.url)).length > 1000);
  });
});

describe("I-14 static «Cargando…» in index.html", () => {
  it("placeholder after an empty #root, hidden once #root has content", () => {
    const html = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
    assert.ok(html.includes('<div id="root"></div>\n    <div id="boot-loading"'));
    assert.match(html, /Cargando…/);
    assert.match(html, /#root:not\(:empty\) \+ #boot-loading \{ display: none; \}/);
  });
});

describe("I-10 nav says «Buscar Médico» (Rafael, Oct 9)", () => {
  it("Spanish label uses «Médico», English unchanged", async () => {
    const src = readFileSync(new URL("../i18n/emrDict.ts", import.meta.url), "utf8");
    assert.match(src, /navSearchDoctor: "Buscar Médico"/);
    assert.match(src, /navSearchDoctor: "Find a Doctor"/);
    assert.ok(!src.includes("Buscar Doctor"));
  });
});

describe("admin can approve doctors without an exequátur (sin exequátur)", () => {
  it("Aprobar shows for none/pending/rejected, not verified", () => {
    for (const st of ["none", "pending", "rejected"]) assert.equal(canAdminApprove(st), true, st);
    assert.equal(canAdminApprove("verified"), false);
  });
  it("queue lists pending first, then doctors without exequátur; verified/rejected excluded", () => {
    const rows = [
      { id: "a", verificationStatus: "none" },
      { id: "b", verificationStatus: "verified" },
      { id: "c", verificationStatus: "pending" },
      { id: "d", verificationStatus: "rejected" },
    ];
    assert.deepEqual(adminVerificationQueue(rows).map((r) => r.id), ["c", "a"]);
    assert.equal(isMissingExequatur(rows[0]), true);
    assert.equal(isMissingExequatur(rows[2]), false);
    assert.equal(dict.es.adminNoExequatur, "Sin exequátur");
  });
});

describe("rejected doctors: «Solicitar verificación de nuevo»", () => {
  it("button label after rejection / expiry; first-time label otherwise", () => {
    assert.equal(dict.es[verificationSubmitLabelKey("rejected")], "Solicitar verificación de nuevo");
    assert.equal(verificationSubmitLabelKey("expired"), "resubmitVerification");
    assert.equal(verificationSubmitLabelKey("none"), "submitVerification");
  });
  it("lists the six common reasons in both languages", () => {
    assert.equal(VERIFICATION_REJECTION_REASON_KEYS.length, 6);
    for (const k of VERIFICATION_REJECTION_REASON_KEYS) {
      assert.ok(dict.es[k] && dict.en[k], k);
    }
    assert.equal(dict.es.rejectReasonIdentity, "Foto o identidad no verificable.");
  });
});
