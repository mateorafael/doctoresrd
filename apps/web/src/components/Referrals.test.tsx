import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider } from "../i18n/context";
import { ACCESS_ACTION_LABELS, actionLabel } from "./AccessLog";
import {
  REFERRAL_STRINGS,
  ReferPatientButton,
  ReferralDetailView,
  ReferralList,
  canShowReferButton,
  recordDeepLink,
  referralDraftError,
  SignatureStamp,
} from "./Referrals";
import type { ReferralDetail, ReferralSummary } from "../utils/emr";

const wrap = (el: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(createElement(MemoryRouter, null, createElement(I18nProvider, null, el)));

const summary: ReferralSummary = {
  id: "ref-1",
  createdAt: "2026-10-23T14:00:00.000Z",
  from: { id: "doc-1", name: "Dra. Ana Peña", specialty: "Cardiología", profilePath: "/doctores/doc-1/ana-pena" },
  to: { id: "doc-2", name: "Dr. Luis Báez", specialty: "Medicina interna", profilePath: "/doctores/doc-2/luis-baez" },
  patientId: "pat-1",
  patientName: "Juan Pérez",
  patientCedulaMasked: "001-*****78",
  readAt: null,
};
const detail: ReferralDetail = {
  ...summary,
  note: "Dolor torácico atípico.",
  signatureDataUrl: "data:image/png;base64,AAAA",
  signerName: "Dra. Ana Peña",
  signerExequatur: "123-45",
  signerSpecialty: null,
  signedAt: null,
  patientCedula: "001-1234567-8",
};

describe("who sees 'Referir paciente'", () => {
  it("only a logged-in doctor on someone else's profile", () => {
    assert.equal(canShowReferButton("doctor", "doc-1", "doc-2"), true);
    assert.equal(canShowReferButton("doctor", "doc-2", "doc-2"), false, "own profile");
    for (const role of [null, "patient", "pharmacy", "laboratory", "admin"]) assert.equal(canShowReferButton(role, "x", "doc-2"), false, String(role));
    assert.equal(canShowReferButton("doctor", null, "doc-2"), false);
  });
  it("renders nothing for visitors (no session)", () => {
    assert.equal(wrap(createElement(ReferPatientButton, { doctorId: "doc-2", doctorName: "Dr. Báez" })), "");
  });
  it("is wired into the public profile", () => {
    const src = readFileSync(new URL("../pages/DoctorProfilePage.tsx", import.meta.url), "utf8");
    assert.match(src, /<ReferPatientButton doctorId=\{doctor\.id\}/);
  });
});

describe("referral form validation", () => {
  const ok = { cedula: "001-1234567-8", note: "Paciente con dolor torácico", signedAt: "2026-10-23T20:00:00.000Z" as string | null };
  it("requires cédula, note and a click-to-sign", () => {
    assert.equal(referralDraftError(ok), null);
    assert.equal(referralDraftError({ ...ok, cedula: "12" }), "errCedula");
    assert.equal(referralDraftError({ ...ok, note: "corta" }), "errNote");
    assert.equal(referralDraftError({ ...ok, signedAt: null }), "errSignature");
  });
  it("form: no drawing pad, 'Firmar' button, send disabled until signed", () => {
    const src = readFileSync(new URL("./Referrals.tsx", import.meta.url), "utf8");
    assert.ok(!src.includes("<canvas"), "drawing pad removed");
    assert.match(src, /disabled=\{busy \|\| !signedAt\}/);
    assert.match(src, /data-testid="esign-sign"/);
    assert.match(src, /data-testid="esign-clear"/);
    assert.match(src, /signed: true, signedAt/);
  });
  it("signature block: script name, printed name, specialty, exequátur, DR time, note", () => {
    const html = wrap(createElement(SignatureStamp, { name: "Dr. Luis Báez", specialty: "Medicina interna", exequatur: "67890", signedAt: "2026-10-23T21:15:00.000Z" }));
    assert.ok(html.includes('class="esign-script"') && html.includes("Dr. Luis Báez"));
    assert.ok(html.includes("Medicina interna") && html.includes("67890"));
    assert.ok(html.includes("5:15") && html.includes("hora RD"), html);
    assert.ok(html.includes("Firmado electrónicamente"));
  });
});

describe("inbox / sent / detail", () => {
  it("received list shows date, sender, patient and an unread badge", () => {
    const html = wrap(createElement(ReferralList, { items: [summary], mode: "received", onOpen: () => undefined }));
    assert.ok(html.includes("Dra. Ana Peña") && html.includes("Juan Pérez") && html.includes("001-*****78"));
    assert.ok(html.includes(">Nuevo<"));
    assert.ok(html.includes("is-unread"));
    const read = wrap(createElement(ReferralList, { items: [{ ...summary, readAt: "x" }], mode: "received", onOpen: () => undefined }));
    assert.ok(!read.includes(">Nuevo<"));
  });
  it("sent list shows the receiver and no badge", () => {
    const html = wrap(createElement(ReferralList, { items: [summary], mode: "sent", onOpen: () => undefined }));
    assert.ok(html.includes("Dr. Luis Báez") && html.includes("Referido a") && !html.includes(">Nuevo<"));
  });
  it("receiver detail: cédula opens the record in a new tab, sender profile in a new tab, signature, PDF", () => {
    const html = wrap(createElement(ReferralDetailView, { detail, mode: "received", onBack: () => undefined, onPdf: () => undefined }));
    assert.ok(html.includes(`href="${recordDeepLink("pat-1")}"`));
    assert.ok(html.includes('href="/doctores/doc-1/ana-pena" target="_blank" rel="noopener noreferrer"'));
    assert.ok(html.includes('src="data:image/png;base64,AAAA"'), "old referral: drawn image fallback");
    const clicked = wrap(createElement(ReferralDetailView, { detail: { ...detail, signatureDataUrl: null, signedAt: "2026-10-23T21:15:00.000Z", signerSpecialty: "Cardiología" }, mode: "received", onBack: () => undefined }));
    assert.ok(clicked.includes("esign-block") && clicked.includes("Firmado electrónicamente") && !clicked.includes("<img"));
    const bare = wrap(createElement(ReferralDetailView, { detail: { ...detail, signatureDataUrl: null }, mode: "received", onBack: () => undefined }));
    assert.ok(!bare.includes("<img") && bare.includes("Dra. Ana Peña"));
    assert.ok(html.includes("Descargar PDF") && html.includes("Dolor torácico"));
  });
  it("sender detail is read-only and never links the full cédula", () => {
    const html = wrap(createElement(ReferralDetailView, { detail: { ...detail, patientCedula: undefined }, mode: "sent", onBack: () => undefined }));
    assert.ok(!html.includes("buscar-paciente?paciente") && html.includes("Solo lectura"));
  });
});

describe("i18n + access log", () => {
  it("es and en have the same keys", () => {
    assert.deepEqual(Object.keys(REFERRAL_STRINGS.en).sort(), Object.keys(REFERRAL_STRINGS.es).sort());
  });
  it("access log labels the referral actions", () => {
    assert.ok(ACCESS_ACTION_LABELS["referral.received"]);
    assert.equal(actionLabel("referral.send", "es"), "Refirió al paciente");
  });
});
