import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider } from "../i18n/context";
import { RECORD_ENTRY_TYPES, type RecordEntry } from "../utils/emr";
import { FDI_ROWS } from "../utils/dental";
import { AddRecordEntryForm } from "./AddRecordEntryForm";
import { DentalNoteFields, emptyDentalDraft } from "./DentalNoteFields";
import { RecordEntryList } from "./MedicalRecord";

const wrap = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(I18nProvider, null, el)));

const note: RecordEntry = {
  id: "rec-d1",
  patientId: "pat-1",
  type: "dental_note",
  title: "Obturación — 16 · 26 (M, O)",
  body: "Resina compuesta.",
  occurredAt: "2026-09-02T14:45:00.000Z",
  authorType: "doctor",
  authorId: "doc-1",
  signedByName: "Dr. Luis Cabrera",
  signedByCredential: "Exequátur 999",
  institution: null,
  data: {
    kind: "dental_note",
    patient: { name: "Juan Pérez", cedula: "001-1234567-8", birthDate: null, age: 36 },
    prescriber: { name: "Dr. Luis Cabrera", specialty: null, exequatur: "999", institutionName: "Clínica", institutionAddress: "Calle 1", phone: null },
    teeth: [{ tooth: "16", surfaces: [] }, { tooth: "26", surfaces: ["M", "O"] }],
    procedure: "obturacion",
    procedureOther: null,
    diagnosis: "Caries oclusal",
    plan: "Control en 6 meses",
    nextVisit: "2099-01-15",
  },
  attachments: [],
  amendsEntryId: null,
  amendedByEntryIds: [],
  fulfilledAt: null,
  fulfilledByFacilityId: null,
  fulfilledByName: null,
  createdAt: "2026-09-02T14:46:00.000Z",
};

describe("Nota dental", () => {
  it("has its own label and color", () => {
    assert.equal(RECORD_ENTRY_TYPES.dental_note.labelEs, "Nota dental");
    assert.equal(Object.values(RECORD_ENTRY_TYPES).filter((x) => x.color === RECORD_ENTRY_TYPES.dental_note.color).length, 1);
  });

  it("odontogram: every adult and child tooth is a button (FDI)", () => {
    const html = wrap(createElement(DentalNoteFields, { value: emptyDentalDraft(), onChange: () => {}, today: "2026-10-16" }));
    const all = [...FDI_ROWS.permanentUpper, ...FDI_ROWS.permanentLower, ...FDI_ROWS.deciduousUpper, ...FDI_ROWS.deciduousLower];
    assert.equal(all.length, 52);
    for (const n of all) assert.ok(html.includes(`data-tooth="${n}"`), n);
    assert.ok(html.includes("Dientes de leche"));
    assert.ok(html.includes("Odontograma (numeración FDI)"));
    for (const p of ["Limpieza", "Obturación", "Endodoncia", "Extracción", "Corona", "Ortodoncia", "Otro"]) assert.ok(html.includes(`>${p}<`), p);
  });

  it("selected teeth show their surfaces; 'Otro' asks which procedure", () => {
    const draft = { ...emptyDentalDraft(), teeth: [{ tooth: "26", surfaces: ["M" as const] }], procedure: "otro" as const };
    const html = wrap(createElement(DentalNoteFields, { value: draft, onChange: () => {}, today: "2026-10-16" }));
    assert.ok(html.includes('aria-pressed="true"'));
    assert.ok(html.includes("26 (M)"));
    assert.ok(html.includes("¿Cuál procedimiento?"));
  });

  it("the entry form offers the type and the dental fields", () => {
    const html = wrap(
      createElement(AddRecordEntryForm, { token: "t", patientId: "pat-1", allowedTypes: ["note", "dental_note"], isLab: false, locations: [], onSaved: () => {}, onCancel: () => {} })
    );
    assert.ok(html.includes("Nota dental"));
    const only = wrap(
      createElement(AddRecordEntryForm, { token: "t", patientId: "pat-1", allowedTypes: ["dental_note"], isLab: false, locations: [], onSaved: () => {}, onCancel: () => {} })
    );
    assert.ok(only.includes('data-testid="dental-fields"'));
  });

  it("expands to teeth, procedure, diagnosis, plan, next visit and offers the PDF", () => {
    const html = wrap(createElement(RecordEntryList, { entries: [note], token: "t", initiallyOpen: [note.id] }));
    assert.ok(html.includes('data-entry-type="dental_note"'));
    assert.ok(html.includes("Nota dental"));
    assert.ok(html.includes("16 · 26 (M, O)"));
    assert.ok(html.includes("Caries oclusal") && html.includes("Control en 6 meses"));
    assert.ok(html.includes("Descargar nota dental (PDF)"));
    assert.ok(html.includes("Firmado por"));
  });

  it("has no local copy: re-exports packages/shared/src/dental.ts", () => {
    const web = readFileSync(new URL("../utils/dental.ts", import.meta.url), "utf8");
    assert.match(web, /export \* from "\.\.\/\.\.\/\.\.\/\.\.\/packages\/shared\/src\/dental";/);
    assert.ok(!/export (function|const|type|interface) /.test(web), "no duplicated definitions in the web copy");
  });
});
