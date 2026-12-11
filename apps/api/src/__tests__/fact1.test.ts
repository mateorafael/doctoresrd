/** Facturación fase 1 (sin BD): proyección pura, CIE-10 CSV, cantidades dispensadas, aislamiento, flag apagado. */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import type { Server } from "node:http";
import { describe, it } from "node:test";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import { billingBackfillFrom, billingEnabled } from "../config/features";
import { diagnosesOf, linesFor } from "../facturacion/projection";
import { parseCsv } from "../facturacion/csv";
import { parseIcd10Csv } from "../facturacion/icd10";
import { parseDispenseQuantities } from "../routes/records";
import { registerFactPermissions } from "../facturacion/permissions";
import { getPermission, TEMPLATES } from "../auxiliares/permissions/registry";
import { activePolicyAt } from "../facturacion/insurance";

const doc = signToken({ sub: "doc-1", role: "doctor", email: "d1@x.com" });
async function withApp(env: Record<string, string | undefined>, fn: (base: string) => Promise<void>) {
  const old: Record<string, string | undefined> = {};
  for (const k of Object.keys(env)) {
    old[k] = process.env[k];
    if (env[k] === undefined) delete process.env[k];
    else process.env[k] = env[k];
  }
  const server: Server = await new Promise((r) => { const s = createApp().listen(0, "127.0.0.1", () => r(s)); });
  try {
    const a = server.address() as { port: number };
    await fn(`http://127.0.0.1:${a.port}`);
  } finally {
    server.close();
    for (const k of Object.keys(old)) {
      if (old[k] === undefined) delete process.env[k];
      else process.env[k] = old[k];
    }
  }
}

describe("facturación — flag", () => {
  it("apagado por defecto; corte retroactivo configurable (2026-01-01)", () => {
    assert.equal(billingEnabled({} as NodeJS.ProcessEnv), false);
    assert.equal(billingEnabled({ BILLING_ENABLED: "1" } as NodeJS.ProcessEnv), true);
    assert.equal(billingBackfillFrom({} as NodeJS.ProcessEnv).toISOString(), "2026-01-01T04:00:00.000Z");
    assert.equal(billingBackfillFrom({ FACT_BACKFILL_FROM: "2026-03-15" } as NodeJS.ProcessEnv).toISOString(), "2026-03-15T04:00:00.000Z");
    assert.equal(billingBackfillFrom({ FACT_BACKFILL_FROM: "basura" } as NodeJS.ProcessEnv).toISOString(), "2026-01-01T04:00:00.000Z");
  });
  it("flag apagado: /facturacion no existe (404) y el permiso no se registra", async () => {
    await withApp({ BILLING_ENABLED: undefined }, async (base) => {
      const r = await fetch(`${base}/facturacion/entidad`, { headers: { authorization: `Bearer ${doc}` } });
      assert.equal(r.status, 404);
    });
    assert.equal(getPermission("fact_ver_encuentros"), undefined);
  });
  it("flag encendido en modo demo (sin BD): 503 claro; sin token: 401", async () => {
    await withApp({ BILLING_ENABLED: "1" }, async (base) => {
      const r = await fetch(`${base}/facturacion/entidad`, { headers: { authorization: `Bearer ${doc}` } });
      assert.equal(r.status, 503);
      assert.equal((await r.json()).code, "BILLING_UNAVAILABLE");
      assert.equal((await fetch(`${base}/facturacion/entidad`)).status, 401);
      const pat = signToken({ sub: "pat-1", role: "patient", email: "p@x.com" });
      assert.equal((await fetch(`${base}/facturacion/entidad`, { headers: { authorization: `Bearer ${pat}` } })).status, 403);
    });
  });
  it("permisos fact_* registrados; plantillas solo con permisos normales", () => {
    registerFactPermissions();
    assert.equal(getPermission("fact_ver_encuentros")?.risk, "sensible");
    for (const k of TEMPLATES.facturacion.permissions) assert.equal(getPermission(k)?.risk, "normal", k);
    for (const k of TEMPLATES.contable_facturacion.permissions) assert.equal(getPermission(k)?.risk, "normal", k);
  });
});

describe("facturación — proyección (pura)", () => {
  const e = (type: string, data: unknown, title = "T") => ({ type, title, data }) as never;
  it("nota de consulta → 1 línea 'Consulta'; diagnósticos solo CIE-10 (primero = principal)", () => {
    const r = linesFor(e("note", { codes: [{ system: "CIE-10", code: "j06.9", display: "x" }, { system: "LOINC", code: "1-1" }, { system: "CIE-10", code: "I10" }] }), "doctor")!;
    assert.equal(r.type, "consulta");
    assert.deepEqual(r.lines.map((l) => l.description), ["Consulta"]);
    assert.deepEqual(diagnosesOf({ codes: [{ system: "CIE-10", code: "j06.9" }, { system: "LOINC", code: "1-1" }, { system: "CIE-10", code: "I10" }] }), { primary: "J06.9", secondary: ["I10"] });
    assert.deepEqual(diagnosesOf({ diagnosis: "texto libre" }), { primary: null, secondary: [] });
  });
  it("procedimiento usa el título; receta y laboratorio no son del médico", () => {
    assert.equal(linesFor(e("medical_procedure", {}, "Sutura"), "doctor")!.lines[0].description, "Sutura");
    assert.equal(linesFor(e("prescription", {}), "doctor"), null);
    assert.equal(linesFor(e("vaccination", {}), "doctor"), null);
  });
  it("farmacia: una línea por medicamento; cantidad dispensada si existe, si no 1 sin registrar", () => {
    const r = linesFor(e("prescription", { medications: [{ name: "Amoxicilina", concentration: "500 mg", form: "cápsulas" }, { name: "Ibuprofeno" }] }), "pharmacy", new Map([[0, 21]]))!;
    assert.deepEqual(r.lines.map((l) => [l.description, l.quantity, l.quantityRecorded]), [["Amoxicilina 500 mg cápsulas", 21, true], ["Ibuprofeno", 1, false]]);
  });
  it("laboratorio: una línea por prueba", () => {
    const r = linesFor(e("lab_order", { tests: [{ name: "Hemograma" }, { name: "Glicemia" }] }), "laboratory")!;
    assert.deepEqual(r.lines.map((l) => l.description), ["Hemograma", "Glicemia"]);
  });
  it("seguro activo en la fecha: prioridad y vigencia", () => {
    const p = (id: string, priority: number, validTo: string | null, active = true) => ({ id, priority, active, validFrom: null, validTo: validTo ? new Date(validTo) : null }) as never;
    const at = new Date("2026-05-01T12:00:00Z");
    assert.equal(activePolicyAt([p("a", 1, "2026-01-01"), p("b", 2, null)], at)?.id, "b");
    assert.equal(activePolicyAt([p("a", 2, null), p("b", 1, null, false), p("c", 1, null)], at)?.id, "c");
    assert.equal(activePolicyAt([], at), null);
  });
});

describe("facturación — CIE-10 CSV", () => {
  it("parser CSV: comillas, ; automático, CRLF, BOM", () => {
    assert.deepEqual(parseCsv('\uFEFFa;"b;c";"d ""x"""\r\n1;2;3\r\n'), [["a", "b;c", 'd "x"'], ["1", "2", "3"]]);
  });
  it("importa el fixture de EJEMPLO (no es lista oficial) y rechaza encabezado/filas inválidas", () => {
    const t = readFileSync(path.join(__dirname, "../facturacion/fixtures/cie10-ejemplo.csv"), "utf8");
    const r = parseIcd10Csv(t + "XX,mala\nI10,duplicado\n");
    assert.deepEqual(r.rows.map((x) => x.code), ["J06.9", "I10", "E11.9"]);
    assert.equal(r.rejected, 2);
    assert.ok(r.rows.every((x) => x.description.includes("EJEMPLO")));
  });
});

describe("dispensación — cantidad opcional (aditiva)", () => {
  const entry = { data: { medications: [{ name: "a" }, { name: "b" }] } } as never;
  it("null → sin cantidades (y ausente ni se evalúa: fulfill igual que antes)", () => {
    assert.deepEqual(parseDispenseQuantities(null, entry), []);
  });
  it("válidas", () => {
    assert.deepEqual(parseDispenseQuantities([{ index: 1, quantity: 30 }], entry), [{ index: 1, quantity: 30 }]);
  });
  it("inválidas → INVALID_QUANTITIES", () => {
    for (const bad of [[{ index: 2, quantity: 1 }], [{ index: 0, quantity: 0 }], [{ index: 0, quantity: 1.5 }], [{ index: 0, quantity: 1 }, { index: 0, quantity: 2 }], "x"])
      assert.equal((parseDispenseQuantities(bad, entry) as { code?: string }).code, "INVALID_QUANTITIES");
  });
});

describe("aislamiento: el código clínico nunca importa facturación", () => {
  it("solo app.ts y jobs.ts (montaje), platformEcf (e-CF propio de DoctoresRD) y los scripts fact* referencian ../facturacion", () => {
    const root = path.join(__dirname, "..");
    const offenders: string[] = [];
    const walk = (d: string) => {
      for (const f of readdirSync(d)) {
        const p = path.join(d, f);
        if (statSync(p).isDirectory()) {
          if (!["facturacion", "__tests__"].includes(f)) walk(p);
        } else if (/\.ts$/.test(f) && /facturacion/.test(readFileSync(p, "utf8").replace(/\/\/.*|\/\*[\s\S]*?\*\//g, ""))) offenders.push(path.relative(root, p));
      }
    };
    walk(root);
    assert.deepEqual(offenders.sort(), ["app.ts", "instituciones/billingF5.ts", "jobs.ts", "platformEcf/pdf.ts", "platformEcf/service.ts", "scripts/factBackfill.ts", "scripts/factIcd10Import.ts"]);
  });
});
