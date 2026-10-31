/** Facturación fase 2 (puro): detección de encabezados, mapeo, extracción sin basura, emparejamiento, XLSX, montos. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { detectHeader, extractRows, matchRows, proposeMapping, type Synonym } from "../facturacion/tariffs";
import { decimalToInt, divHalfUp, normalize, parseMoneyCents, parsePercentBp, similarity } from "../facturacion/text";
import { readXlsx, writeXlsx, zip } from "../facturacion/xlsx";

const SYN: Synonym[] = [
  ["codigo", "codigo"], ["codigo", "cod"], ["codigo", "cups"], ["descripcion", "procedimiento"], ["descripcion", "descripcion"], ["descripcion", "servicio"],
  ["tarifa", "tarifa"], ["tarifa", "valor"], ["tarifa", "precio"], ["cobertura", "cobertura"], ["copago", "copago"], ["autorizacion", "autorizacion"],
].map(([field, synonym]) => ({ field: field!, synonym: synonym! }));

describe("Facturación F2 — importador (puro)", () => {
  it("montos: centavos exactos, formatos RD y ambigüedad sin adivinar", () => {
    assert.equal(parseMoneyCents("1,500.00"), 150000);
    assert.equal(parseMoneyCents("1.500,00"), 150000);
    assert.equal(parseMoneyCents("RD$ 2,000"), 200000);
    assert.equal(parseMoneyCents("333.33"), 33333);
    assert.equal(parseMoneyCents("333.33000000000001"), 33333);
    assert.equal(parseMoneyCents("0.005"), 1);
    assert.equal(parseMoneyCents("1.500"), null);
    assert.equal(parseMoneyCents("abc"), null);
    assert.equal(parseMoneyCents("-5"), null);
    assert.equal(decimalToInt("1.005"), 101);
    assert.equal(divHalfUp(150000 * 8000, 10000), 120000);
    assert.equal(divHalfUp(33333 * 7000, 10000), 23333);
    assert.equal(divHalfUp(5, 10), 1);
    assert.equal(divHalfUp(-5, 10), -1);
  });
  it("porcentajes en puntos básicos", () => {
    assert.equal(parsePercentBp("80%", "fraction"), 8000);
    assert.equal(parsePercentBp("80", "percent"), 8000);
    assert.equal(parsePercentBp("0.8", "fraction"), 8000);
    assert.equal(parsePercentBp("70,5", "percent"), 7050);
    assert.equal(parsePercentBp("120", "percent"), null);
  });
  it("normalización y similitud", () => {
    assert.equal(normalize("  Hemograma  Completo (CBC)!"), "hemograma completo cbc");
    assert.equal(similarity("Glucosa en ayunas", "GLUCOSA EN AYUNA"), similarity("glucosa en ayunas", "glucosa en ayuna"));
    assert.ok(similarity("Glucosa en ayunas", "Glucosa ayunas") > 0.7);
    assert.ok(similarity("Glucosa", "Radiografía de tórax") < 0.3);
  });

  it("(c) encabezados en la fila 7 → detectados; filas basura arriba/abajo ignoradas", () => {
    const rows = [
      ["ARS EJEMPLO S.A."], ["Tarifario de servicios 2026"], [], ["Fecha:", "01/01/2026"], ["Prestador:", "Ejemplo"], ["Notas: precios en RD$"],
      ["Código", "Descripción del servicio", "Tarifa RD$", "% Cobertura", "Copago", "Requiere autorización"],
      ["LABORATORIO"],
      ["L001", "Hemograma", "500.00", "80%", "", "No"],
      ["L002", "Glucosa", "1,200.50", "80%", "100", "Sí"],
      ["Código", "Descripción del servicio", "Tarifa RD$", "% Cobertura", "Copago", "Requiere autorización"],
      ["", "Consulta general", "1500", "", "", ""],
      [],
      ["Total general", "", "3200.5"],
    ];
    const d = detectHeader(rows, SYN);
    assert.equal(d.headerRow, 7);
    const cols = proposeMapping(rows[6]!, SYN);
    assert.deepEqual(cols, { codigo: 0, descripcion: 1, tarifa: 2, cobertura: 3, copago: 4, autorizacion: 5 });
    const x = extractRows(rows, 7, null, cols, "auto");
    assert.deepEqual(x.rows.map((r) => r.description), ["Hemograma", "Glucosa", "Consulta general"]);
    assert.equal(x.skipped, 2); // sección + encabezado repetido
    assert.deepEqual(x.rows[1], { row: 10, code: "L002", description: "Glucosa", priceCents: 120050, coverageBp: 8000, copayCents: 10000, requiresAuth: true });
    assert.equal(x.rows[0]!.requiresAuth, false);
  });
  it("(c) sin encabezado reconocible o con celdas combinadas → se pide marcarlos (sin adivinar)", () => {
    const none = detectHeader([["a", "b"], ["1", "2"]], SYN);
    assert.equal(none.headerRow, null);
    assert.equal(none.needsManual, true);
    const merged = detectHeader([["TARIFARIO"], ["Código", "Servicio", "Valor"]], SYN, ["A1:C1"]);
    assert.equal(merged.headerRow, 2);
    assert.equal(merged.needsManual, true);
    const two = detectHeader([["Código", "Servicio", "Valor"], ["1", "x", "5"], [], ["Cod.", "Procedimiento", "Precio"]], SYN);
    assert.equal(two.needsManual, true);
    assert.throws(() => extractRows([["a"]], 1, null, { descripcion: 0 }, "auto"), /tarifa/);
  });
  it("mapeo guardado por ARS (por texto de encabezado) tiene prioridad sobre sinónimos", () => {
    const h = ["Cod. Interno", "CUPS", "Procedimiento", "Valor"];
    assert.equal(proposeMapping(h, SYN).codigo, 0);
    assert.equal(proposeMapping(h, SYN, { codigo: "cups" }).codigo, 1);
  });

  it("(a) 20 filas: 15 por código, 3 por descripción, 2 sin coincidencia → 2 en bandeja", () => {
    const services = [
      ...Array.from({ length: 15 }, (_, i) => ({ id: `s${i}`, code: `P${100 + i}`, description: `Servicio ${i}`, normalized: normalize(`Servicio ${i}`) })),
      { id: "d1", code: null, description: "Radiografía de tórax", normalized: normalize("Radiografía de tórax") },
      { id: "d2", code: null, description: "Electrocardiograma", normalized: normalize("Electrocardiograma") },
      { id: "d3", code: null, description: "Sonografía abdominal", normalized: normalize("Sonografía abdominal") },
    ];
    const raw = [
      ...Array.from({ length: 15 }, (_, i) => ({ row: i + 2, code: ` p${100 + i} `, description: `Otro texto ${i}`, priceCents: 1000, coverageBp: 8000, copayCents: null, requiresAuth: null })),
      { row: 17, code: "X-1", description: "RADIOGRAFIA DE TORAX", priceCents: 1, coverageBp: null, copayCents: null, requiresAuth: null },
      { row: 18, code: null, description: "electrocardiograma.", priceCents: 1, coverageBp: null, copayCents: null, requiresAuth: null },
      { row: 19, code: null, description: "Sonografia  Abdominal", priceCents: 1, coverageBp: null, copayCents: null, requiresAuth: null },
      { row: 20, code: "Z9", description: "Sonografía pélvica", priceCents: 1, coverageBp: null, copayCents: null, requiresAuth: null },
      { row: 21, code: null, description: "Resonancia magnética de rodilla", priceCents: 1, coverageBp: null, copayCents: null, requiresAuth: null },
    ];
    const m = matchRows(raw, services, new Map());
    assert.equal(m.filter((r) => r.status === "ok" && r.matchedBy === "codigo").length, 15);
    assert.equal(m.filter((r) => r.status === "ok" && r.matchedBy === "descripcion").length, 3);
    const tray = m.filter((r) => r.status === "revisar");
    assert.equal(tray.length, 2);
    assert.ok(tray.every((r) => r.serviceId === null), "nada difuso se auto-acepta");
    const sug = tray.find((r) => r.row === 20)!.suggestion!;
    assert.equal(sug.serviceId, "d3"); // sugerencia difusa con %
    assert.ok(sug.pct >= 50 && sug.pct < 100);
    // (b) mismas descripciones confirmadas antes para esta ARS → se emparejan solas
    const mem = new Map([[`d:${normalize("Sonografía pélvica")}`, { serviceId: "d3", discarded: false }], [`d:${normalize("Resonancia magnética de rodilla")}`, { serviceId: null, discarded: true }]]);
    const m2 = matchRows(raw.slice(-2).map((r) => ({ ...r, code: null })), services, mem);
    assert.deepEqual(m2.map((r) => [r.status, r.matchedBy, r.serviceId]), [["ok", "memoria", "d3"], ["descartada", "memoria", null]]);
    // errores no se emparejan
    assert.equal(matchRows([{ ...raw[0]!, priceCents: null, error: "Sin tarifa" }], services, new Map())[0]!.status, "error");
  });

  it("XLSX: lee shared strings, inline, números y celdas combinadas; escribe y relee", () => {
    const x = (s: string) => Buffer.from(s);
    const file = zip([
      { name: "xl/workbook.xml", data: x(`<workbook xmlns:r="r"><sheets><sheet name="Tarifas &amp; más" sheetId="1" r:id="rId1"/></sheets></workbook>`) },
      { name: "xl/_rels/workbook.xml.rels", data: x(`<Relationships><Relationship Id="rId1" Type="t" Target="worksheets/sheet1.xml"/></Relationships>`) },
      { name: "xl/sharedStrings.xml", data: x(`<sst><si><t>Código</t></si><si><r><t>Descrip</t></r><r><t xml:space="preserve">ción</t></r></si><si><t>Tarifa</t></si></sst>`) },
      { name: "xl/worksheets/sheet1.xml", data: x(`<worksheet><sheetData><row r="3"><c r="A3" t="s"><v>0</v></c><c r="B3" t="s"><v>1</v></c><c r="D3" t="s"><v>2</v></c></row><row r="4"><c r="A4" t="inlineStr"><is><t>C&lt;1&gt;</t></is></c><c r="D4"><v>333.33</v></c></row></sheetData><mergeCells count="1"><mergeCell ref="A1:D1"/></mergeCells></worksheet>`) },
    ]);
    const [s] = readXlsx(file);
    assert.equal(s!.name, "Tarifas & más");
    assert.deepEqual(s!.rows[2], ["Código", "Descripción", "", "Tarifa"]);
    assert.deepEqual(s!.rows[3], ["C<1>", "", "", "333.33"]);
    assert.deepEqual(s!.merged, ["A1:D1"]);
    const back = readXlsx(writeXlsx([{ name: "Hoja", rows: [["a", 1.5, null, "ñ & <x>"]] }]));
    assert.deepEqual(back[0]!.rows[0], ["a", "1.5", "", "ñ & <x>"]);
  });
});
