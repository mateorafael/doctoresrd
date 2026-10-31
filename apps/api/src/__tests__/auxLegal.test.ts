/** Auxiliares: textos legales de Compliance (versión 1.0), hash exacto y sin marcadores "PENDIENTE". */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { createHash } from "node:crypto";
import { currentLegalDocs, LEGAL_DOCS } from "../auxiliares/staff/legal";

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === "__tests__" || f === "node_modules" ? [] : files(p);
    return /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f) ? [p] : [];
  });
}

describe("Auxiliares textos legales", () => {
  it("un documento por casilla, versión 1.0, texto de Compliance y hash del texto mostrado", () => {
    const docs = currentLegalDocs({});
    assert.deepEqual(docs.map((d) => d.document), [...LEGAL_DOCS]);
    for (const d of docs) {
      assert.equal(d.version, "1.0");
      assert.match(d.text, /^# .+\nVersión 1\.0, vigente desde/);
      assert.equal(d.textHash, createHash("sha256").update(d.text).digest("hex"));
    }
    assert.match(docs.find((d) => d.document === "terminos")!.text, /\/terminos/);
  });
  it("ningún texto visible (API ni web) dice PENDIENTE", () => {
    for (const d of currentLegalDocs({})) assert.ok(!/pendiente/i.test(d.text) && !/pendiente/i.test(d.title));
    const root = join(__dirname, "..", "..", "..");
    const offenders = [...files(join(root, "api", "src")), ...files(join(root, "web", "src"))].filter((f) => /PENDIENTE/.test(readFileSync(f, "utf8")));
    assert.deepEqual(offenders, []);
  });
});
