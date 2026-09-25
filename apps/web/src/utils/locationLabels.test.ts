import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  consultorioPlaceLabel,
  doctorLocationLabel,
  locationAddressLine,
  locationOptionLabel,
} from "./locationLabels";

const clinic = {
  id: "loc-a",
  name: "Clínica del Corazón",
  address: "Av. Winston Churchill 1099",
  city: "Santo Domingo",
};
const noCity = { id: "loc-b", name: "Centro Médico Cibao", address: "Calle 5 #12", city: "" };

describe("location labels (no doctor-level city)", () => {
  it("address line omits a missing city without a dangling comma", () => {
    assert.equal(locationAddressLine(clinic), "Av. Winston Churchill 1099, Santo Domingo");
    assert.equal(locationAddressLine(noCity), "Calle 5 #12");
    assert.equal(locationAddressLine({ address: "Calle 5 #12" }), "Calle 5 #12");
  });

  it("option label is the name alone when the consultorio has no city", () => {
    assert.equal(locationOptionLabel(clinic), "Clínica del Corazón — Santo Domingo");
    assert.equal(locationOptionLabel(noCity), "Centro Médico Cibao");
  });

  it("place label uses city part, falling back to address", () => {
    assert.equal(consultorioPlaceLabel(clinic), "Clínica del Corazón · Santo Domingo");
    assert.equal(consultorioPlaceLabel(noCity), "Centro Médico Cibao · Calle 5 #12");
    assert.equal(consultorioPlaceLabel({ name: " ", address: "", city: "" }), undefined);
  });

  it("doctor label: primary consultorio, preferred when given, nothing without consultorio", () => {
    assert.equal(doctorLocationLabel([clinic, noCity]), "Clínica del Corazón · Santo Domingo");
    assert.equal(doctorLocationLabel([clinic, noCity], "loc-b"), "Centro Médico Cibao · Calle 5 #12");
    assert.equal(doctorLocationLabel([clinic], "missing"), "Clínica del Corazón · Santo Domingo");
    assert.equal(doctorLocationLabel([]), undefined);
    assert.equal(doctorLocationLabel(undefined), undefined);
  });
});
