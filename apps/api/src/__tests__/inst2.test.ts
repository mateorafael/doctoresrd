/** Instituciones F2 sin BD: con el flag apagado no se monta nada nuevo; búsqueda de médicos solo devuelve tarjetas públicas. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createApp } from "../app";
import { searchDoctors } from "../instituciones/doctors";
import { signToken } from "../middleware/auth";

describe("Instituciones F2 (unidad)", () => {
  it("flag apagado: rutas de afiliación y públicas no existen", async () => {
    delete process.env.INSTITUCIONES_ENABLED;
    const server = createApp().listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const tok = signToken({ sub: "doc-1", role: "doctor" as never, email: "d@x.com" });
    for (const p of ["/medico/instituciones/afiliaciones", "/instituciones/afiliaciones", "/instituciones/publico/medico/doc-1", "/instituciones/publico/institucion/x"]) {
      const r = await fetch(base + p, { headers: { authorization: `Bearer ${tok}` } });
      assert.equal(r.status, 404, p);
    }
    server.close();
  });
  it("búsqueda: mínimo 3 letras, exequátur exacto, excluye inactivos, sin datos de contacto", () => {
    assert.deepEqual(searchDoctors({ name: "a" }), []);
    const r = searchDoctors({ exequatur: "12345" });
    assert.equal(r.length, 1);
    assert.equal(r[0].id, "doc-1");
    assert.deepEqual(Object.keys(r[0]).sort(), ["id", "locationLabel", "name", "photoUrl", "specialtyId", "specialtyName"]);
    assert.ok(searchDoctors({ name: "", exequatur: "" }).length === 0);
  });
});
