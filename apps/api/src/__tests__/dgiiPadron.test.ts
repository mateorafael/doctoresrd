import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { cedulaCheckOk, parseTaxId, rncCheckOk } from "../dgii/taxId";
import { MemoryPadronStore, importPadronZip, lookupTaxId, parsePadronLine, setPadronStoreForTests, zipLines } from "../dgii/padron";

function zipOf(name: string, content: Buffer): Buffer {
  const data = deflateRawSync(content);
  const n = Buffer.from(name);
  const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(content.length, 22); lh.writeUInt16LE(n.length, 26);
  const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(8, 10); cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(content.length, 24); cd.writeUInt16LE(n.length, 28); cd.writeUInt32LE(0, 42);
  const cdOff = 30 + n.length + data.length;
  const eo = Buffer.alloc(22); eo.writeUInt32LE(0x06054b50, 0); eo.writeUInt16LE(1, 8); eo.writeUInt16LE(1, 10); eo.writeUInt32LE(46 + n.length, 12); eo.writeUInt32LE(cdOff, 16);
  return Buffer.concat([lh, n, data, cd, n, eo]);
}

test("dígito verificador RNC y cédula", () => {
  assert.equal(rncCheckOk("113613804"), true);
  assert.equal(rncCheckOk("113613805"), false);
  assert.equal(cedulaCheckOk("00100980044"), true);
  assert.equal(cedulaCheckOk("00100980045"), false);
  assert.deepEqual(parseTaxId("113-61380-4"), { id: "113613804", kind: "rnc", checkOk: true });
  assert.equal(parseTaxId("12345"), null);
});

test("importa el padrón (solo ACTIVO, latin1) y consulta", async () => {
  const st = new MemoryPadronStore();
  setPadronStoreForTests(st);
  const txt = Buffer.from("113613804|CLÍNICA EJEMPLO SRL|EJEMPLO|SERVICIOS| | | | |01/01/2000|ACTIVO|NORMAL\r\n00100980044|JUAN PÉREZ||MEDICO| | | | |01/01/2000|SUSPENDIDO|NORMAL\r\nbasura\r\n", "latin1");
  const lines: string[] = [];
  for await (const l of zipLines(zipOf("TMP/DGII_RNC.TXT", txt))) lines.push(l);
  assert.equal(lines.length, 3);
  assert.equal(parsePadronLine(lines[0])?.name, "CLÍNICA EJEMPLO SRL");
  const r = await importPadronZip(zipOf("TMP/DGII_RNC.TXT", txt), new Date(), 1);
  assert.equal(r.rows, 1);
  const a = await lookupTaxId("113613804");
  assert.equal(a?.found, true);
  assert.equal(a?.personaJuridica, true);
  const b = await lookupTaxId("00100980044");
  assert.deepEqual([b?.valid, b?.found, b?.kind], [true, false, "cedula"]);
  setPadronStoreForTests(null);
});
