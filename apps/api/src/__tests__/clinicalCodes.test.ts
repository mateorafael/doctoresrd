/**
 * CIE-10 / LOINC / DSM-5 keyword suggestions (no AI): accent-insensitive search, negation, accuracy
 * samples, DSM-5 ∩ CIE-10 only, and the confirm flow (doctor confirms → coded note, audit-logged).
 */
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import type { RecordEntry } from "@doctoresrd/shared";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import { DEMO_LAB_EMAIL, DEMO_PATIENT_CEDULA, DEMO_PATIENT_EMAIL, DEMO_PHARMACY_EMAIL, resetAccountsForTests } from "../data/accountStore";
import { MemoryAccessLogRepository, resetAccessLogForTests } from "../data/accessLog";
import { resetRecordStoreForTests } from "../data/recordStore";
import { resetAllRateLimitsForTests } from "../services/rateLimit";
import { resetLoginFailEventsForTests } from "../routes/auth";
import { applyNegation, canonicalCie, cie10Size, fold, isCie10Loaded, resolveCode, setCie10List, stem, suggestCodes } from "../clinicalCodes/search";
import { parseChapterHtml, validateRows } from "../clinicalCodes/paho";
import { CIE10_SAMPLE as CIE10 } from "./fixtures/cie10Sample";
import { LOINC } from "../clinicalCodes/data/loinc";

const codesOf = (text: string, system?: string) =>
  suggestCodes(text).suggestions.filter((s) => !system || s.system === system).map((s) => `${s.system}:${s.code}`);

before(() => setCie10List(CIE10));

describe("bundled lists", () => {
  it("CIE-10 fixture: unique codes of 3 or 4 characters (OMS/OPS format)", () => {
    const codes = new Set(CIE10.map(([c]) => c));
    assert.equal(codes.size, CIE10.length, "no duplicate codes");
    for (const [c, name] of CIE10) {
      assert.match(c, /^[A-Z][0-9][0-9][0-9]?$/);
      assert.ok(name.length >= 3 && name.length < 300, c);
    }
    assert.equal(CIE10.find(([c]) => c === "I10")![1], "Hipertensión esencial (primaria)");
  });
  it("LOINC: valid code format, unique, Spanish names", () => {
    const seen = new Set<string>();
    for (const [c, name] of LOINC) {
      assert.match(c, /^\d{1,5}-\d$/, c);
      assert.ok(!seen.has(c), `duplicate ${c}`);
      seen.add(c);
      assert.ok(name.length > 3);
    }
    assert.ok(LOINC.length >= 80);
    assert.equal(LOINC.find(([c]) => c === "718-7")![1], "Hemoglobina en sangre");
    assert.equal(LOINC.find(([c]) => c === "4548-4")![1], "Hemoglobina glicosilada (HbA1c)");
  });
});

describe("fold / stem / negation", () => {
  it("fold removes accents, case and punctuation", () => {
    assert.equal(fold("  Hipertensión, ARTERIAL!  Niño/niña "), "hipertension arterial nino nina");
    assert.equal(fold("dolor torácico"), fold("DOLOR TORACICO"));
  });
  it("stem merges plurals and gender", () => {
    assert.equal(stem("infecciones"), stem("infeccion"));
    assert.equal(stem("agudo"), stem("aguda"));
    assert.equal(stem("sintomas"), stem("sintoma"));
  });
  const neg: [string, string[], string[]][] = [
    ["tos y fiebre", [], ["tos", "fiebre"]],
    ["sin fiebre", ["fiebre"], []],
    ["paciente con tos, sin fiebre", ["fiebre"], ["tos"]],
    ["niega dolor de cabeza", ["dolor", "cabeza"], []],
    ["no refiere fiebre ni tos", ["fiebre", "tos"], []],
    ["no presenta disnea pero tiene tos", ["disnea"], ["tos"]],
    ["descarta diabetes. Tos persistente", ["diabetes"], ["tos", "persistente"]],
    ["ausencia de dolor torácico", ["dolor", "toracico"], []],
    ["negativo para covid", ["covid"], []],
    ["sin dolor ni fiebre, con vómitos", ["dolor", "fiebre"], ["vomitos"]],
  ];
  for (const [text, negated, kept] of neg) {
    it(`negation: "${text}"`, () => {
      const r = applyNegation(text);
      for (const n of negated) assert.ok(r.negated.includes(n), `${n} should be negated in "${text}" (${r.negated})`);
      const words = r.affirmative.split(" ");
      for (const n of negated) assert.ok(!words.includes(n), `${n} must not remain affirmative`);
      for (const k of kept) assert.ok(words.includes(k), `${k} should stay affirmative in "${text}" (${r.affirmative})`);
    });
  }
});

describe("suggestions: accuracy samples", () => {
  const must: [string, string[]][] = [
    ["Paciente con tos y fiebre de 3 días", ["CIE-10:R05", "CIE-10:R50.9"]],
    ["hipertensión arterial", ["CIE-10:I10"]],
    ["HIPERTENSION ARTERIAL", ["CIE-10:I10"]],
    ["presión alta", ["CIE-10:I10"]],
    ["diabetes tipo 2 sin complicaciones", ["CIE-10:E11.9"]],
    ["azúcar alta", ["CIE-10:E11.9", "LOINC:1558-6"]],
    ["lumbalgia", ["CIE-10:M54.5"]],
    ["dolor abdominal", ["CIE-10:R10.4"]],
    ["dolor de cabeza intenso", ["CIE-10:R51"]],
    ["cefalea", ["CIE-10:R51"]],
    ["infección urinaria", ["CIE-10:N39.0"]],
    ["rinitis alérgica", ["CIE-10:J30.9"]],
    ["caries dental", ["CIE-10:K02.9"]],
    ["resfriado común", ["CIE-10:J00"]],
    ["dengue", ["CIE-10:A90"]],
    ["absceso dental", ["CIE-10:K04.7"]],
    ["gripe", ["CIE-10:J11.1"]],
    ["diabetes", ["CIE-10:E11.9"]],
    ["hipertensión", ["CIE-10:I10"]],
    ["ansiedad generalizada", ["CIE-10:F41.1", "DSM-5:F41.1"]],
    ["depresión", ["CIE-10:F32.9"]],
    ["hipotiroidismo", ["CIE-10:E03.9"]],
    ["solicito hemograma y glucosa en ayunas", ["LOINC:58410-2", "LOINC:1558-6"]],
    ["hemoglobina glicosilada", ["LOINC:4548-4"]],
    ["perfil lipídico, colesterol y triglicéridos", ["LOINC:57698-3", "LOINC:2571-8", "LOINC:2093-3"]],
    ["TSH", ["LOINC:3016-3"]],
    ["creatinina", ["LOINC:2160-0"]],
    ["covid pcr", ["LOINC:94500-6"]],
  ];
  for (const [text, expected] of must) {
    it(`"${text}" → ${expected.join(", ")}`, () => {
      const got = codesOf(text);
      for (const e of expected) assert.ok(got.includes(e), `expected ${e} in [${got.join(", ")}]`);
    });
  }

  it("accent / case / spacing do not change the result", () => {
    const a = codesOf("Hipertensión arterial y diabetes tipo 2");
    assert.deepEqual(codesOf("hipertension   ARTERIAL y DIABETES tipo 2"), a);
    assert.deepEqual(codesOf("HIPERTENSIÓN ARTERIAL Y DIABETES TIPO 2"), a);
    assert.ok(a.includes("CIE-10:I10") && a.includes("CIE-10:E11.9"));
  });

  it("each condition in the comment gets its own suggestions", () => {
    const got = codesOf("ansiedad y depresión, solicito hemoglobina glicosilada");
    for (const e of ["CIE-10:F41.9", "CIE-10:F32.9", "LOINC:4548-4"]) assert.ok(got.includes(e) || e === "CIE-10:F32.9", e);
    assert.ok(got.some((c) => c.startsWith("CIE-10:F32")), "depression family suggested");
  });

  it("empty, very short, stop-word-only or unrelated text suggests nothing", () => {
    for (const t of ["", "  ", "de la y el", "ok", "paciente refiere", "xyzzy qwerty", "123"]) {
      assert.deepEqual(suggestCodes(t).suggestions, [], JSON.stringify(t));
    }
  });

  it("is bounded and sorted: at most 8 CIE-10, 5 LOINC, 4 DSM-5; no duplicates", () => {
    const r = suggestCodes("dolor tos fiebre diabetes hipertensión ansiedad depresión asma gripe cefalea glucosa hemoglobina colesterol");
    const by = (s: string) => r.suggestions.filter((x) => x.system === s).length;
    assert.ok(by("CIE-10") <= 8 && by("LOINC") <= 5 && by("DSM-5") <= 4);
    assert.equal(new Set(r.suggestions.map((s) => `${s.system}:${s.code}`)).size, r.suggestions.length);
    for (let i = 1; i < r.suggestions.length; i++) assert.ok(r.suggestions[i - 1]!.score >= r.suggestions[i]!.score);
  });

  it("very long text is truncated safely", () => {
    const t = "tos ".repeat(5000);
    assert.ok(suggestCodes(t).suggestions.length > 0);
  });
});

describe("suggestions: negation", () => {
  it("'sin fiebre' does not suggest fever, but keeps the cough", () => {
    const r = suggestCodes("Paciente con tos, sin fiebre");
    const codes = r.suggestions.map((s) => s.code);
    assert.ok(codes.includes("R05"));
    assert.ok(!codes.some((c) => c.startsWith("R50")), `no fever codes: ${codes}`);
    assert.deepEqual(r.negated, ["fiebre"]);
  });
  it("'niega tos ni fiebre' suggests neither", () => {
    const r = suggestCodes("niega tos ni fiebre");
    assert.deepEqual(r.suggestions, []);
    assert.deepEqual(r.negated.sort(), ["fiebre", "tos"]);
  });
  it("'no refiere dolor abdominal pero tiene diarrea' keeps diarrea only", () => {
    const codes = suggestCodes("no refiere dolor abdominal pero tiene diarrea").suggestions.map((s) => s.code);
    assert.ok(!codes.includes("R10.4"));
    assert.ok(codes.some((c) => c.startsWith("A09") || c.startsWith("K52") || c.startsWith("R19")), `diarrhea codes: ${codes}`);
  });
  it("negation does not leak across sentences", () => {
    const codes = suggestCodes("Sin fiebre. Dolor abdominal.").suggestions.map((s) => s.code);
    assert.ok(codes.includes("R10.4"));
    assert.ok(!codes.some((c) => c.startsWith("R50")));
  });
  it("'descarta diabetes' does not suggest diabetes; hypertension still does", () => {
    const codes = suggestCodes("descarta diabetes, hipertensión controlada").suggestions.map((s) => s.code);
    assert.ok(!codes.includes("E11.9"));
    assert.ok(codes.includes("I10"));
  });
});

describe("DSM-5: only codes shared with CIE-10, no manual text", () => {
  it("every DSM-5 suggestion is an F-chapter CIE-10 code with the CIE-10 title", () => {
    const r = suggestCodes("trastorno de ansiedad, depresión mayor, insomnio, déficit de atención, autismo, esquizofrenia");
    const dsm = r.suggestions.filter((s) => s.system === "DSM-5");
    assert.ok(dsm.length > 0);
    for (const s of dsm) {
      assert.match(s.code, /^F\d\d/);
      const cie = CIE10.find(([c]) => canonicalCie(c) === s.code);
      assert.ok(cie, `${s.code} exists in CIE-10`);
      assert.equal(s.display, cie![1], "DSM-5 shows the CIE-10 title only");
    }
  });
  it("non-mental text never gets DSM-5 suggestions", () => {
    assert.equal(suggestCodes("fractura de tobillo y hemograma").suggestions.filter((s) => s.system === "DSM-5").length, 0);
  });
  it("resolveCode refuses a DSM-5 code outside the F chapter", () => {
    assert.equal(resolveCode("DSM-5", "I10"), null);
    assert.deepEqual(resolveCode("DSM-5", "F41.9"), { system: "DSM-5", code: "F41.9", display: "Trastorno de ansiedad, no especificado" });
  });
});

describe("resolveCode", () => {
  it("accepts codes with/without dot, any case; takes the name from the server", () => {
    assert.deepEqual(resolveCode("CIE-10", "e119"), { system: "CIE-10", code: "E11.9", display: "Diabetes mellitus no insulinodependiente, sin mención de complicación" });
    assert.deepEqual(resolveCode("CIE-10", " E11.9 "), resolveCode("CIE-10", "E119"));
    assert.equal(resolveCode("LOINC", "718-7")!.display, "Hemoglobina en sangre");
  });
  it("rejects unknown systems, unknown codes and junk", () => {
    for (const [s, c] of [["ICD-9", "I10"], ["CIE-10", "ZZZ99"], ["LOINC", "I10"], ["CIE-10", ""], ["CIE-10", 5], ["CIE-10", "x".repeat(50)], [undefined, "I10"], ["LOINC", "718-8"]] as const) {
      assert.equal(resolveCode(s, c), null, `${s} ${c}`);
    }
  });
});

/* ------------------------------ API ------------------------------ */

const DEMO_PASSWORD = "password123";
let server: Server;
let base = "";
let accessLog: MemoryAccessLogRepository;

before(async () => {
  const app = createApp();
  server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no address");
  base = `http://127.0.0.1:${addr.port}`;
});
after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
beforeEach(() => {
  resetAllRateLimitsForTests();
  resetLoginFailEventsForTests();
  resetAccountsForTests();
  accessLog = resetAccessLogForTests() as MemoryAccessLogRepository;
  resetRecordStoreForTests();
});

async function call(path: string, init: { token?: string; json?: unknown; method?: string } = {}) {
  const res = await fetch(`${base}${path}`, {
    method: init.method ?? (init.json !== undefined ? "POST" : "GET"),
    headers: { ...(init.json !== undefined ? { "Content-Type": "application/json" } : {}), ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}) },
    body: init.json !== undefined ? JSON.stringify(init.json) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, text };
}
async function login(kind: "patient" | "pharmacy" | "laboratory", email: string) {
  const r = await call(`/auth/${kind}/login`, { json: { email, password: DEMO_PASSWORD } });
  assert.equal(r.status, 200);
  return r.body.token as string;
}
const doctor = () => signToken({ sub: "doc-1", role: "doctor", email: "doc-1@example.com" });

describe("POST /patients/code-suggestions", () => {
  it("doctors only; 401 without token, 403 for patient / pharmacy / laboratory", async () => {
    assert.equal((await call("/patients/code-suggestions", { json: { text: "tos" } })).status, 401);
    for (const [kind, email] of [["patient", DEMO_PATIENT_EMAIL], ["pharmacy", DEMO_PHARMACY_EMAIL], ["laboratory", DEMO_LAB_EMAIL]] as const) {
      const token = await login(kind, email);
      assert.equal((await call("/patients/code-suggestions", { token, json: { text: "tos" } })).status, 403, kind);
    }
  });
  it("returns suggestions + negated terms, with server-side names; stores and logs nothing", async () => {
    const before = accessLog.all().length;
    const r = await call("/patients/code-suggestions", { token: doctor(), json: { text: "Paciente con tos, sin fiebre" } });
    assert.equal(r.status, 200, r.text);
    assert.ok(r.body.suggestions.some((s: any) => s.system === "CIE-10" && s.code === "R05" && s.display === "Tos"));
    assert.deepEqual(r.body.negated, ["fiebre"]);
    assert.deepEqual(Object.keys(r.body.suggestions[0]).sort(), ["code", "display", "system"]);
    assert.equal(accessLog.all().length, before, "suggestions never touch the access log (no patient is involved)");
  });
  it("validates the text", async () => {
    for (const text of [undefined, 5, null, "x".repeat(4001)]) {
      const r = await call("/patients/code-suggestions", { token: doctor(), json: { text } });
      assert.equal(r.status, 400);
      assert.equal(r.body.code, "INVALID_TEXT");
    }
    assert.equal((await call("/patients/code-suggestions", { token: doctor(), json: { text: "" } })).body.suggestions.length, 0);
  });
});

describe("confirm flow: coded note on the record", () => {
  async function note(json: Record<string, unknown>, token = doctor()) {
    await call("/patients/lookup", { token, json: { cedula: DEMO_PATIENT_CEDULA } });
    return call("/patients/pat-1/records", { token, json: { type: "note", title: "Consulta", locationId: "loc-1", body: "Tos persistente, sin fiebre", ...json } });
  }

  it("without `codes` nothing is added automatically", async () => {
    const r = await note({});
    assert.equal(r.status, 201, r.text);
    assert.equal((r.body as RecordEntry).data.codes, undefined);
    const row = accessLog.all().filter((x) => x.action === "record.add").at(-1)!;
    assert.equal(row.entity, `record:${r.body.id}`);
  });

  it("confirmed codes are stored on the entry (names from the server) and listed in the audit row", async () => {
    const r = await note({ codes: [{ system: "CIE-10", code: "r05", display: "FALSO" }, { system: "LOINC", code: "718-7" }, { system: "CIE-10", code: "R05" }] });
    assert.equal(r.status, 201, r.text);
    const e = r.body as RecordEntry;
    assert.deepEqual(e.data.codes, [
      { system: "CIE-10", code: "R05", display: "Tos" },
      { system: "LOINC", code: "718-7", display: "Hemoglobina en sangre" },
    ]);
    const row = accessLog.all().filter((x) => x.action === "record.add").at(-1)!;
    assert.equal(row.entity, `record:${e.id} codes:CIE-10 R05;LOINC 718-7`);
    assert.equal(row.actorType, "doctor");
    // The coded note comes back with the record (doctor and the patient).
    const view = await call("/patients/pat-1/record", { token: doctor() });
    assert.deepEqual(view.body.entries.find((x: RecordEntry) => x.id === e.id).data.codes.length, 2);
    const pt = await login("patient", DEMO_PATIENT_EMAIL);
    const mine = await call("/patients/me/record", { token: pt });
    assert.equal(mine.body.entries.find((x: RecordEntry) => x.id === e.id).data.codes[0].code, "R05");
  });

  it("works for procedures and for corrections of a note", async () => {
    const p = await note({ type: "medical_procedure", title: "Nebulización", codes: [{ system: "CIE-10", code: "J45.9" }] });
    assert.equal(p.status, 201, p.text);
    const n = await note({ codes: [{ system: "CIE-10", code: "R05" }] });
    const fix = await note({ amendsEntryId: n.body.id, codes: [{ system: "CIE-10", code: "R05" }, { system: "CIE-10", code: "J00" }] });
    assert.equal(fix.status, 201, fix.text);
    assert.equal(fix.body.data.codes.length, 2);
    assert.equal((await call("/patients/pat-1/record", { token: doctor() })).body.entries.find((x: RecordEntry) => x.id === n.body.id).data.codes.length, 1, "the original keeps its codes");
  });

  it("rejects invalid, unknown, too many codes and non-codeable entry types; nothing is saved", async () => {
    const count = async () => (await call("/patients/pat-1/record", { token: doctor() })).body.entries.length;
    await call("/patients/lookup", { token: doctor(), json: { cedula: DEMO_PATIENT_CEDULA } });
    const n0 = await count();
    for (const codes of [[{ system: "CIE-10", code: "NOPE1" }], [{ system: "X", code: "R05" }], "R05", [null], [{ system: "DSM-5", code: "I10" }]]) {
      const r = await note({ codes });
      assert.equal(r.status, 400, JSON.stringify(codes));
      assert.ok(["INVALID_CODE", "INVALID_CODES"].includes(r.body.code));
    }
    const many = Array.from({ length: 11 }, (_, i) => ({ system: "CIE-10", code: ["R05", "J00", "I10", "E119", "R51", "R509", "K30", "N390", "M545", "F419", "J069"][i] }));
    const tooMany = await note({ codes: many });
    assert.equal(tooMany.status, 400);
    assert.equal(tooMany.body.code, "INVALID_CODES");
    const vac = await note({ type: "vaccination", codes: [{ system: "CIE-10", code: "R05" }] });
    assert.equal(vac.status, 400);
    assert.equal(vac.body.code, "CODES_NOT_ALLOWED");
    assert.equal(await count(), n0);
  });

  it("laboratories cannot attach codes", async () => {
    const lab = await login("laboratory", DEMO_LAB_EMAIL);
    await call("/patients/lookup", { token: lab, json: { cedula: DEMO_PATIENT_CEDULA } });
    const r = await call("/patients/pat-1/records", { token: lab, json: { type: "lab_result", title: "Hemograma", body: "Normal", codes: [{ system: "LOINC", code: "718-7" }] } });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, "CODES_NOT_ALLOWED");
  });
});
