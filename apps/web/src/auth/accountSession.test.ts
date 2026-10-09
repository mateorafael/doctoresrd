import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { navItemsFor } from "./accountSession";

const paths = (role: Parameters<typeof navItemsFor>[0]) => navItemsFor(role).map((i) => `${i.labelKey}:${i.to}`);

describe("role-based nav menus", () => {
  it("doctor: Buscar Médico · Buscar Paciente · Perfil", () => {
    assert.deepEqual(paths("doctor"), ["navSearchDoctor:/", "navSearchPatient:/buscar-paciente", "navProfile:/doctor"]);
  });
  it("paciente: Buscar Médico · Perfil", () => {
    assert.deepEqual(paths("patient"), ["navSearchDoctor:/", "navProfile:/paciente"]);
  });
  it("farmacia / laboratorio: Buscar Médico · Buscar Paciente · Perfil", () => {
    assert.deepEqual(paths("pharmacy"), ["navSearchDoctor:/", "navSearchPatient:/buscar-paciente", "navProfile:/farmacia"]);
    assert.deepEqual(paths("laboratory"), ["navSearchDoctor:/", "navSearchPatient:/buscar-paciente", "navProfile:/laboratorio"]);
  });
  it("logged out: Buscar Médico · Login", () => {
    assert.deepEqual(paths(null), ["navSearchDoctor:/", "navDoctor:/login"]);
  });
});
