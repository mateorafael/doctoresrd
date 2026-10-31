import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { groupDoctors, hoursLines, mapUrl, type PublicInstitution } from "./api";
import { InstPublicView } from "./InstPublicPage";
import { InstSearchHits } from "./InstSearch";

const d = (id: string, spec: string, dep: string | null) => ({ id, name: `Dr ${id}`, specialtyId: spec, specialtyName: spec, photoUrl: null, locationLabel: null, departmentId: dep, departmentName: dep });
const inst: PublicInstitution = { id: "i1", name: "Hospital Uno", kind: "hospital", city: "Santiago", address: "Calle 1", phone: "809", description: "Desc", hours: { "1": { open: "08:00", close: "17:00" } }, photos: ["https://cdn.x/a.jpg"], services: ["emergencia"], insurers: ["ARS Configurada"], sites: [{ id: "s", name: "Norte", address: "C", city: "Santiago", phone: null, lat: 19.4, lng: -70.6 }], departments: [], doctors: [d("a", "Cardiología", "Medicina Interna"), d("b", "Pediatría", null), d("c", "Cardiología", "Medicina Interna")] };

describe("Instituciones F3 (web)", () => {
  it("perfil público: horario, servicios, ARS configuradas, mapa, médicos en carpetas por departamento y especialidad con enlace al perfil", () => {
    const html = renderToStaticMarkup(<MemoryRouter><InstPublicView inst={inst} /></MemoryRouter>);
    for (const s of ["Lun: 08:00–17:00", "Emergencia", "ARS Configurada", "openstreetmap.org", "<details>", "Medicina Interna", "Cardiología (2)", 'href="/doctores/a/dr-a"']) assert.ok(html.includes(s), s);
    assert.ok(html.indexOf("Medicina Interna") < html.indexOf("Otros médicos"));
    assert.ok(!/PENDIENTE/.test(html));
  });
  it("utilidades", () => {
    assert.deepEqual(hoursLines({ "24h": true }), ["Abierto 24 horas"]);
    assert.deepEqual(hoursLines(null), []);
    assert.equal(groupDoctors("clinica", inst.doctors)[0].groups.length, 2);
    assert.match(mapUrl(19.4, -70.6), /mlat=19.4&mlon=-70.6/);
  });
  it("flag apagado: Buscar Médico no muestra instituciones", () => {
    assert.equal(renderToStaticMarkup(<MemoryRouter><InstSearchHits q="hospital" /></MemoryRouter>), "");
  });
});
