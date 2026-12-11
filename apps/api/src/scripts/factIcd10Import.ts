/**
 * npm run fact:cie10 -- <archivo.csv> [etiqueta-fuente]
 * Imports CIE-10 codes (CSV: código, descripción) into fact_icd10_codes. Upsert; prints counts only.
 */
import "dotenv/config";
import { readFileSync } from "node:fs";
import { importIcd10 } from "../facturacion/icd10";

/** CLI: imports an ICD-10 CSV into Facturación. */
async function main(): Promise<void> {
  const file = process.argv[2];
  if (!file) throw new Error("Uso: npm run fact:cie10 -- <archivo.csv> [fuente]");
  const r = await importIcd10(readFileSync(file, "utf8"), (process.argv[3] ?? file.split("/").pop() ?? "csv").slice(0, 80));
  console.log(`CIE-10: ${r.imported} códigos importados, ${r.rejected} filas rechazadas (encabezado o formato inválido).`);
}
main().then(() => process.exit(0), (e) => (console.error(String((e as Error).message)), process.exit(1)));
