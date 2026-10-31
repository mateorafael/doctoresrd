import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { AtiendeEn } from "./AtiendeEn";
import { DoctorInstituciones } from "./DoctorInstituciones";
import { InstAffiliations } from "./InstAffiliations";
import { AFF_STATUS, instPath, scheduleText } from "./api";

const r = (el: JSX.Element) => renderToStaticMarkup(<MemoryRouter>{el}</MemoryRouter>);
describe("Instituciones F2 (web)", () => {
  it("flag apagado: perfil del médico y área del médico no muestran nada de instituciones", () => {
    assert.equal(r(<AtiendeEn doctorId="doc-1" />), "");
    assert.equal(r(<DoctorInstituciones />), "");
  });
  it("horario legible y enlace a la institución", () => {
    assert.equal(scheduleText({ days: [1, 3], startTime: "08:00", endTime: "12:00" }), "Lun, Mié · 08:00–12:00");
    assert.equal(scheduleText({ days: [], startTime: null, endTime: null }), "");
    assert.equal(instPath("inst 1"), "/instituciones/inst%201");
    assert.deepEqual(Object.keys(AFF_STATUS).sort(), ["activa", "pendiente_institucion", "pendiente_medico", "rechazada", "terminada"]);
  });
  it("panel de la institución: búsqueda por nombre o exequátur, sin marcadores PENDIENTE", () => {
    const html = r(<InstAffiliations kind="hospital" />);
    assert.ok(html.includes("Buscar por exequátur"));
    assert.ok(!/PENDIENTE/.test(html));
  });
});
