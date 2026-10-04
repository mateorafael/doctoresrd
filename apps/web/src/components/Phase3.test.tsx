/** EMR phase 3 UI: dispensed prescriptions, pharmacy dispense button, patient tags, admin facility review. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../i18n/context";
import { emrDictEn, emrDictEs } from "../i18n/emrDict";
import { DGII_RNC_LOOKUP_URL, type AdminFacilityRow, type RecordEntry } from "../utils/emr";
import { RecordEntryList } from "./MedicalRecord";
import { PatientTags } from "./PatientTags";
import { AdminFacilitiesList } from "./AdminFacilitiesPanel";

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
  institution: "Clínica del Corazón",
  data: { kind: "basic" },
  attachments: [],
  amendsEntryId: null,
  amendedByEntryIds: [],
  fulfilledAt: null,
  fulfilledByFacilityId: null,
  fulfilledByName: null,
  createdAt: "2026-09-02T14:46:00.000Z",
};

const wrap = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(createElement(I18nProvider, null, el));
const list = (entries: RecordEntry[], canFulfill = false) =>
  wrap(createElement(RecordEntryList, { entries, token: "t", initiallyOpen: entries.map((e) => e.id), canFulfill }));

describe("dispensed prescriptions", () => {
  it("pharmacy sees 'Marcar como despachada' only on dispensable prescriptions", () => {
    assert.ok(list([rx], true).includes("Marcar como despachada"));
    assert.ok(!list([rx], false).includes("Marcar como despachada"), "doctor / patient / lab: no button");
    const corrected = { ...rx, amendedByEntryIds: ["rec-rx2"] };
    const html = list([corrected], true);
    assert.ok(!html.includes("Marcar como despachada"));
    assert.ok(html.includes("Esta receta fue corregida: despacha la receta corregida."));
  });

  it("a dispensed prescription shows the badge and 'Despachada por X, fecha' to everyone; no dispense button (phase 4: Corregir allowed)", () => {
    const done = { ...rx, fulfilledAt: "2026-09-03T15:10:00.000Z", fulfilledByFacilityId: "fac-1", fulfilledByName: "Farmacia Central — Naco" };
    for (const canFulfill of [true, false]) {
      const html = wrap(
        createElement(RecordEntryList, {
          entries: [done],
          token: "t",
          initiallyOpen: [done.id],
          canFulfill,
          canAmend: () => true,
          onAmend: () => {},
        })
      );
      assert.ok(html.includes("record-badge--dispensed"));
      assert.match(html, /Despachada por Farmacia Central — Naco, /);
      assert.ok(!html.includes("Marcar como despachada"));
      assert.ok(html.includes(">Corregir<"), "phase 4: a dispensed receta can be corrected (it gets voided)");
    }
  });
});

describe("PatientTags", () => {
  it("allergies (red, first), continuous medications and conditions as chips", () => {
    const html = wrap(
      createElement(PatientTags, {
        patient: { allergies: ["Penicilina"], continuousMedications: ["Metformina 500 mg"], medicalConditions: ["Prediabetes"] },
      })
    );
    assert.ok(html.indexOf("patient-tag--allergy") < html.indexOf("patient-tag--medication"));
    assert.ok(html.indexOf("patient-tag--medication") < html.indexOf("patient-tag--condition"));
    assert.ok(html.includes("Penicilina"));
    assert.ok(html.includes("Metformina 500 mg"));
    assert.ok(html.includes("Prediabetes"));
    assert.ok(html.includes("Alergia: "), "screen-reader label");
  });

  it("says explicitly when no allergies are recorded", () => {
    const html = wrap(createElement(PatientTags, { patient: { allergies: [], continuousMedications: [], medicalConditions: [] } }));
    assert.ok(html.includes("Sin alergias registradas"));
  });
});

describe("AdminFacilitiesList", () => {
  const row: AdminFacilityRow = {
    id: "fac-9",
    kind: "laboratory",
    name: "Laboratorio Nuevo",
    email: "lab@nuevo.do",
    address: "Calle 5",
    city: "Santiago",
    phone: "809-555-9999",
    rnc: "101123456",
    rncFormatted: "1-01-12345-6",
    rncKind: "company",
    registroMercantil: null,
    licenseNumber: "HAB-77",
    verificationStatus: "pending",
    verificationNote: null,
    verifiedAt: null,
    verifiedBy: null,
    licenseVerifiedUntil: null,
    licenseExpired: false,
    subscriptionStatus: "active",
    canApprove: true,
    createdAt: "2026-10-01T12:00:00.000Z",
  };
  const render = (rows: AdminFacilityRow[]) =>
    wrap(createElement(AdminFacilitiesList, { rows, busyId: null, onApprove: () => {}, onReject: () => {} }));

  it("shows RNC (formatted + kind), habilitación, Registro Mercantil and a DGII link that opens safely", () => {
    const html = render([row]);
    assert.ok(html.includes("1-01-12345-6 (empresa)"));
    assert.ok(html.includes("HAB-77"));
    assert.ok(html.includes("Registro Mercantil"));
    assert.ok(html.includes(`href="${DGII_RNC_LOOKUP_URL}"`));
    assert.match(html, /target="_blank" rel="noopener noreferrer"/);
    assert.ok(html.includes(">Aprobar<"));
    assert.ok(html.includes(">Rechazar<"));
  });

  it("verified rows offer revoke; rows missing the habilitación can't be approved", () => {
    assert.ok(render([{ ...row, verificationStatus: "verified" }]).includes("Revocar verificación"));
    const html = render([{ ...row, licenseNumber: null, canApprove: false }]);
    assert.match(html, /disabled=""[^>]*>Aprobar</);
    assert.ok(html.includes("Falta el RNC o la habilitación"));
  });

  it("empty list message", () => {
    assert.ok(render([]).includes("No hay establecimientos"));
  });
});

describe("phase 3 strings", () => {
  it("habilitación MISPAS and RNC are required (no 'opcional') ; Registro Mercantil optional", () => {
    assert.ok(!/opcional/i.test(emrDictEs.facilityRnc));
    assert.ok(!/opcional/i.test(emrDictEs.facilityLicense));
    assert.match(emrDictEs.facilityRegistroMercantil, /opcional/);
    assert.deepEqual(Object.keys(emrDictEn).sort(), Object.keys(emrDictEs).sort());
  });
});
