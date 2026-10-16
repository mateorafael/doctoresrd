/** EMR phase 4 UI: login-only reviews, voided recetas, habilitación expiry, pharmacy alerts. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { ExequaturRequiredNotice, doctorNeedsExequatur } from "../pages/PatientSearchPage";
import { I18nProvider } from "../i18n/context";
import { emrDictEn, emrDictEs } from "../i18n/emrDict";
import type { AdminFacilityRow, FacilityAlert, RecordEntry } from "../utils/emr";
import { ReviewLoginRequired } from "./ReviewLoginRequired";
import { RecordEntryList } from "./MedicalRecord";
import { AddRecordEntryForm } from "./AddRecordEntryForm";
import { AdminFacilitiesList, defaultLicenseUntilDay } from "./AdminFacilitiesPanel";
import { FacilityAlertList } from "./FacilityAlerts";

const wrap = (el: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(createElement(MemoryRouter, null, createElement(I18nProvider, null, el)));

describe("reviews require a patient login", () => {
  it("shows the prompt with a link to the patient login", () => {
    const html = wrap(createElement(ReviewLoginRequired));
    assert.ok(html.includes("Inicia sesión como paciente para dejar una reseña"));
    assert.match(html, /href="\/login\?tipo=paciente&amp;volver=%2F%23profile-section-reviews"/, "returns to the profile after login");
    assert.ok(html.includes('data-testid="review-login-required"'));
  });
});

describe("safeReturnPath (login ?volver=)", () => {
  it("accepts same-site paths only", async () => {
    const { safeReturnPath } = await import("../pages/LoginPage");
    assert.equal(safeReturnPath("/doctores/doc-1/luis#profile-section-reviews"), "/doctores/doc-1/luis#profile-section-reviews");
    for (const bad of ["//evil.com", "https://evil.com", "javascript:alert(1)", "/\\evil.com", "evil", "", null, "/" + "a".repeat(250)]) {
      assert.equal(safeReturnPath(bad as string | null), null, String(bad));
    }
  });
});

const rx: RecordEntry = {
  id: "rec-rx",
  patientId: "pat-1",
  type: "prescription",
  title: "Amoxicilina 500 mg",
  body: "",
  occurredAt: "2026-09-02T14:45:00.000Z",
  authorType: "doctor",
  authorId: "doc-1",
  signedByName: "Dra. María Fernández",
  signedByCredential: "Exequátur 12345",
  institution: null,
  data: { kind: "basic" },
  attachments: [],
  amendsEntryId: null,
  amendedByEntryIds: [],
  fulfilledAt: "2026-09-03T15:10:00.000Z",
  fulfilledByFacilityId: "fac-1",
  fulfilledByName: "Farmacia Central — Naco",
  createdAt: "2026-09-02T14:46:00.000Z",
};
const correction: RecordEntry = {
  ...rx,
  id: "rec-rx2",
  title: "Azitromicina 500 mg",
  amendsEntryId: "rec-rx",
  fulfilledAt: null,
  fulfilledByFacilityId: null,
  fulfilledByName: null,
  createdAt: "2026-09-04T13:00:00.000Z",
};

describe("voided (corrected after dispensing) prescriptions", () => {
  it("shows 'Anulada' + the note instead of 'Corregida', still shows who dispensed it, never a dispense button", () => {
    const voided = { ...rx, amendedByEntryIds: ["rec-rx2"] };
    for (const canFulfill of [true, false]) {
      const html = wrap(
        createElement(RecordEntryList, { entries: [correction, voided], token: "t", initiallyOpen: ["rec-rx"], canFulfill })
      );
      assert.ok(html.includes('data-testid="voided-badge"'));
      assert.ok(html.includes(">Anulada<"));
      assert.ok(html.includes("vale la receta corregida") || html.includes("Vale la receta corregida"));
      assert.ok(html.includes("record-item--voided"));
      assert.ok(!html.includes("record-badge--amended"), "the voided badge replaces 'Corregida'");
      assert.match(html, /Despachada por Farmacia Central — Naco, /);
      assert.ok(!html.includes("Marcar como despachada"));
    }
  });

  it("a dispensed, uncorrected receta is not voided and the author can still Corregir", () => {
    const html = wrap(
      createElement(RecordEntryList, { entries: [rx], token: "t", initiallyOpen: [rx.id], canAmend: () => true, onAmend: () => {} })
    );
    assert.ok(!html.includes("voided-badge"));
    assert.ok(html.includes(">Corregir<"));
  });

  it("correcting a dispensed receta warns that it will be voided and the pharmacy alerted", () => {
    const form = (amending: RecordEntry) =>
      wrap(
        createElement(AddRecordEntryForm, {
          token: "t",
          patientId: "pat-1",
          allowedTypes: ["prescription"],
          amending,
          onSaved: () => {},
          onCancel: () => {},
        })
      );
    const html = form(rx);
    assert.ok(html.includes('data-testid="amend-dispensed-warning"'));
    assert.ok(html.includes("Farmacia Central — Naco"));
    assert.ok(html.includes("quedará anulada"));
    assert.ok(!form({ ...rx, fulfilledAt: null, fulfilledByName: null }).includes("amend-dispensed-warning"));
  });
});

describe("admin: habilitación expiry", () => {
  const row: AdminFacilityRow = {
    id: "fac-9",
    kind: "pharmacy",
    name: "Farmacia Nueva",
    email: "f@nueva.do",
    address: "Calle 5",
    city: "Santiago",
    phone: "809-555-9999",
    rnc: "101123456",
    rncFormatted: "1-01-12345-6",
    rncKind: "company",
    registroMercantil: null,
    licenseNumber: "HAB-77",
    verificationStatus: "verified",
    verificationNote: null,
    verifiedAt: "2025-10-01T12:00:00.000Z",
    verifiedBy: "admin",
    licenseVerifiedUntil: "2027-04-01T03:59:59.999Z",
    licenseExpired: false,
    subscriptionStatus: "active",
    canApprove: true,
    createdAt: "2025-10-01T12:00:00.000Z",
  };
  const render = (rows: AdminFacilityRow[]) =>
    wrap(createElement(AdminFacilitiesList, { rows, busyId: null, onApprove: () => {}, onReject: () => {} }));

  it("verified rows show until when (DR date); no approve button while current", () => {
    const html = render([row]);
    assert.ok(html.includes("Verificación vigente hasta"));
    assert.match(html, /data-testid="license-until"[^>]*>[^<]*2027/);
    assert.ok(html.includes("31"), "end of 31 Mar 2027 in DR time");
    assert.ok(!html.includes(">Renovar verificación<"));
    assert.ok(!html.includes(">Aprobar<"));
  });

  it("expired rows show 'Vencida' and offer Renovar", () => {
    const html = render([{ ...row, licenseVerifiedUntil: "2026-01-01T03:59:59.999Z", licenseExpired: true }]);
    assert.ok(html.includes("emr-status--expired"));
    assert.ok(html.includes(">Vencida<"));
    assert.ok(html.includes(">Renovar verificación<"));
  });

  it("the approve form defaults to one year from today", () => {
    assert.equal(defaultLicenseUntilDay(new Date(2026, 9, 3, 12)), "2027-10-03");
    assert.equal(defaultLicenseUntilDay(new Date(2028, 1, 29, 12)), "2029-03-01");
  });
});

describe("pharmacy alerts", () => {
  const alert: FacilityAlert = {
    id: "fal-1",
    facilityId: "fac-1",
    kind: "prescription_voided",
    patientId: "pat-1",
    patientName: "Ana Pérez",
    patientCedulaMasked: "***-****567-8",
    entryId: "rec-rx",
    correctionEntryId: "rec-rx2",
    originalTitle: "Amoxicilina 500 mg",
    correctionTitle: "Azitromicina 500 mg",
    doctorName: "Dra. María Fernández",
    dispensedAt: "2026-09-03T15:10:00.000Z",
    createdAt: "2026-09-04T13:00:00.000Z",
    readAt: null,
  };

  it("lists patient (masked cédula), original → correction, doctor, and a mark-read button", () => {
    const html = wrap(createElement(FacilityAlertList, { alerts: [alert], onMarkRead: () => {} }));
    assert.ok(html.includes("Ana Pérez"));
    assert.ok(html.includes("***-****567-8"));
    assert.ok(html.includes("Amoxicilina 500 mg"));
    assert.ok(html.includes("Azitromicina 500 mg"));
    assert.ok(html.includes("Dra. María Fernández"));
    assert.ok(html.includes(">Ya contacté al paciente<"));
  });

  it("handled alerts show when; empty list message", () => {
    const html = wrap(createElement(FacilityAlertList, { alerts: [{ ...alert, readAt: "2026-09-04T14:00:00.000Z" }], onMarkRead: () => {} }));
    assert.ok(html.includes("Atendida el"));
    assert.ok(!html.includes("Ya contacté al paciente"));
    assert.ok(wrap(createElement(FacilityAlertList, { alerts: [] })).includes("No tienes alertas."));
  });

  it("es / en dictionaries have the same keys", () => {
    assert.deepEqual(Object.keys(emrDictEn).sort(), Object.keys(emrDictEs).sort());
  });
});

describe("Buscar Paciente: doctor without exequátur", () => {
  it("doctorNeedsExequatur: missing / blank number → true; on file → false; unknown profile → false", () => {
    assert.equal(doctorNeedsExequatur({ exequaturNumber: null }), true);
    assert.equal(doctorNeedsExequatur({ exequaturNumber: "  " }), true);
    assert.equal(doctorNeedsExequatur({}), true);
    assert.equal(doctorNeedsExequatur({ exequaturNumber: "12345" }), false);
    assert.equal(doctorNeedsExequatur(null), false);
  });

  it("shows the Spanish message and a link to add the exequátur (no search form)", () => {
    const html = renderToStaticMarkup(
      createElement(MemoryRouter, null, createElement(I18nProvider, null, createElement(ExequaturRequiredNotice)))
    );
    assert.match(html, /Agrega tu número de exequátur en tu Perfil para buscar o crear pacientes\./);
    assert.match(html, /href="\/doctor#verification"/);
    assert.match(html, /Agregar mi exequátur/);
    assert.doesNotMatch(html, /role="search"/);
  });
});
