import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../i18n/context";
import { RECORD_ENTRY_TYPES, type RecordEntry } from "../utils/emr";
import { RecordEntryList } from "./MedicalRecord";

const base: Omit<RecordEntry, "id" | "type" | "title" | "occurredAt" | "data"> = {
  patientId: "pat-1",
  body: "",
  authorType: "doctor",
  authorId: "doc-1",
  signedByName: "Dra. María Fernández",
  signedByCredential: "Exequátur 12345",
  institution: "Clínica del Corazón",
  attachments: [],
  amendsEntryId: null,
  amendedByEntryIds: [],
  fulfilledAt: null,
  fulfilledByFacilityId: null,
  fulfilledByName: null,
  createdAt: "2026-09-02T14:46:00.000Z",
};

const rx: RecordEntry = {
  ...base,
  id: "rec-rx",
  type: "prescription",
  title: "Metformina 500 mg",
  occurredAt: "2026-09-02T14:45:00.000Z",
  amendedByEntryIds: ["rec-rx2"],
  data: {
    kind: "prescription",
    patient: { name: "Juan Pérez", cedula: "001-1234567-8", birthDate: "1990-05-10", age: 36 },
    prescriber: {
      name: "Dra. María Fernández",
      specialty: "Cardiología",
      exequatur: "12345",
      institutionName: "Clínica del Corazón",
      institutionAddress: "Av. Winston Churchill 1099",
      phone: null,
    },
    medications: [
      {
        name: "Metformina",
        concentration: "500 mg",
        form: "Tableta",
        dose: "1 tableta",
        frequency: "cada 12 horas",
        duration: "90 días",
        quantity: "180 tabletas",
        instructions: "Con las comidas",
      },
    ],
    diagnosis: "Prediabetes",
  },
};
const lab: RecordEntry = {
  ...base,
  id: "rec-lab",
  type: "lab_result",
  title: "HbA1c",
  body: "6.1 %",
  occurredAt: "2026-08-28T13:00:00.000Z",
  authorType: "laboratory",
  signedByName: "Lic. Rosa Almonte",
  signedByCredential: "Habilitación MISPAS LAB-0001",
  institution: "Laboratorio Clínico Duarte",
  attachments: [{ id: "att-1", fileName: "hba1c.pdf", mimeType: "application/pdf", byteSize: 2048 }],
  data: { kind: "basic" },
};

function render(entries: RecordEntry[], open: string[] = []): string {
  return renderToStaticMarkup(
    createElement(I18nProvider, null, createElement(RecordEntryList, { entries, token: "t", initiallyOpen: open }))
  );
}

describe("RecordEntryList (expediente)", () => {
  it("prescriptions are orange; every type has its own color", () => {
    assert.equal(RECORD_ENTRY_TYPES.prescription.color, "#fb923c");
    const colors = Object.values(RECORD_ENTRY_TYPES).map((m) => m.color);
    assert.equal(new Set(colors).size, colors.length);
    assert.equal(RECORD_ENTRY_TYPES.prescription.labelEs, "Receta");
  });

  it("collapsed by default: type, date/time and author only", () => {
    const html = render([rx, lab]);
    assert.equal((html.match(/aria-expanded="false"/g) ?? []).length, 2);
    assert.ok(html.indexOf("rec-rx") < html.indexOf("rec-lab"), "keeps the (newest-first) order");
    assert.match(html, /border-left-color:#fb923c/);
    assert.ok(html.includes("Receta"));
    assert.ok(html.includes("Resultado de laboratorio"));
    assert.ok(html.includes("Por Dra. María Fernández"));
    assert.ok(html.includes("Corregida"), "amended badge");
    assert.ok(!html.includes("Firmado por"), "details hidden while collapsed");
  });

  it("expanded: details, medications, signed-by line, PDF button, attachments", () => {
    const html = render([rx, lab], ["rec-rx", "rec-lab"]);
    assert.equal((html.match(/aria-expanded="true"/g) ?? []).length, 2);
    assert.ok(html.includes("Firmado por Dra. María Fernández, Exequátur 12345 — Clínica del Corazón"));
    assert.ok(html.includes("Firmado por Lic. Rosa Almonte, Habilitación MISPAS LAB-0001 — Laboratorio Clínico Duarte"));
    for (const s of ["Metformina 500 mg", "Tableta", "cada 12 horas", "90 días", "180 tabletas", "Prediabetes"]) {
      assert.ok(html.includes(s), s);
    }
    assert.ok(html.includes("Descargar receta (PDF)"));
    assert.ok(html.includes("hba1c.pdf"));
    assert.ok(html.includes("Corregida"));
    const rx2: RecordEntry = { ...rx, id: "rec-rx2", amendsEntryId: "rec-rx", amendedByEntryIds: [], occurredAt: "2026-09-03T14:45:00.000Z" };
    const both = render([rx2, rx], ["rec-rx", "rec-rx2"]);
    assert.ok(both.includes("Esta entrada fue corregida"));
    assert.ok(both.includes("Corrige la entrada del"));
  });

  it("empty record message", () => {
    assert.ok(render([]).includes("Aún no hay entradas"));
  });
});

describe("lab orders (órdenes de laboratorio)", () => {
  const order: RecordEntry = {
    ...base,
    id: "rec-lo",
    type: "lab_order",
    title: "Hemograma completo, HbA1c",
    occurredAt: "2026-10-16T14:45:00.000Z",
    data: {
      kind: "lab_order",
      patient: { name: "Juan Pérez", cedula: "001-1234567-8", birthDate: "1990-05-10", age: 36 },
      prescriber: {
        name: "Dra. María Fernández",
        specialty: "Cardiología",
        exequatur: "12345",
        institutionName: "Clínica del Corazón",
        institutionAddress: "Av. Winston Churchill 1099",
        phone: null,
      },
      tests: [{ name: "Hemograma completo" }, { name: "HbA1c" }],
      reason: "Control de diabetes",
      urgency: "urgent",
      fasting: true,
    },
  };
  const renderWith = (e: RecordEntry, canFulfill: boolean, open = [e.id]) =>
    renderToStaticMarkup(
      createElement(I18nProvider, null, createElement(RecordEntryList, { entries: [e], token: "t", initiallyOpen: open, canFulfill }))
    );

  it("has its own color and label, distinct from every other type", () => {
    const colors = Object.values(RECORD_ENTRY_TYPES).map((m) => m.color);
    assert.equal(new Set(colors).size, colors.length);
    assert.equal(RECORD_ENTRY_TYPES.lab_order.labelEs, "Orden de laboratorio");
    const html = renderWith(order, false, []);
    assert.ok(html.includes(RECORD_ENTRY_TYPES.lab_order.color));
    assert.ok(html.includes("Orden de laboratorio"));
  });

  it("expanded: tests, reason, urgency, fasting, signer and PDF button", () => {
    const html = renderWith(order, false);
    for (const s of ["Hemograma completo", "HbA1c", "Control de diabetes", "Urgente", "En ayunas", "Exequátur 12345", "Clínica del Corazón", "Descargar orden (PDF)"]) {
      assert.ok(html.includes(s), s);
    }
    assert.ok(!html.includes("Marcar como procesada"), "doctors / patients never see the process button");
    assert.ok(!html.includes("Marcar como despachada"));
  });

  it("laboratory sees 'Marcar como procesada' only while unprocessed", () => {
    assert.ok(renderWith(order, true).includes("Marcar como procesada"));
    const done = { ...order, fulfilledAt: "2026-10-16T15:00:00.000Z", fulfilledByFacilityId: "lab-1", fulfilledByName: "Laboratorio Clínico Duarte" };
    const html = renderWith(done, true);
    assert.ok(!html.includes("Marcar como procesada"), "once only");
    assert.ok(html.includes("Procesada por Laboratorio Clínico Duarte"));
    assert.ok(html.includes("record-badge--dispensed"));
    const corrected = { ...order, amendedByEntryIds: ["rec-lo2"] };
    const c = renderWith(corrected, true);
    assert.ok(!c.includes("Marcar como procesada"));
    assert.ok(c.includes("Esta orden fue corregida"));
  });

  it("prescriptions keep their own wording", () => {
    const html = renderWith({ ...rx, amendedByEntryIds: [] }, true);
    assert.ok(html.includes("Marcar como despachada"));
    assert.ok(!html.includes("procesada"));
  });
});

describe("lab order form", () => {
  it("doctor form: reason, tests, urgency, fasting and the institution; no attachments", async () => {
    const { AddRecordEntryForm } = await import("./AddRecordEntryForm");
    const html = renderToStaticMarkup(
      createElement(
        I18nProvider,
        null,
        createElement(AddRecordEntryForm, {
          token: "t",
          patientId: "pat-1",
          allowedTypes: ["lab_order"],
          locations: [{ id: "loc-1", name: "Clínica del Corazón", address: "Av. X", city: "Santo Domingo" } as never],
          onSaved: () => {},
          onCancel: () => {},
        })
      )
    );
    for (const s of ["Motivo o diagnóstico", "Estudios solicitados", "Agregar estudio", "Urgencia", "Paciente en ayunas", "Rutina", "Urgente", "Clínica del Corazón", "La orden lleva la fecha y hora en que la firmas."]) {
      assert.ok(html.includes(s), s);
    }
    assert.ok(!html.includes('type="file"'), "orders carry no attachments");
  });
});
