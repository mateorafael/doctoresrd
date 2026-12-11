/** RNC (9 dígitos, persona jurídica) y cédula (11 dígitos, persona física): dígito verificador DGII/JCE. */
export type TaxIdKind = "rnc" | "cedula";

/** Digits only. */
function cleanTaxId(v: unknown): string {
  return typeof v === "string" || typeof v === "number" ? String(v).replace(/[\s-]/g, "") : "";
}

/** Validates the RNC check digit (9 digits, DGII weights 7-9-8-6-5-4-3-2). */
export function rncCheckOk(rnc: string): boolean {
  if (!/^\d{9}$/.test(rnc)) return false;
  const w = [7, 9, 8, 6, 5, 4, 3, 2];
  const r = w.reduce((t, k, i) => t + k * Number(rnc[i]), 0) % 11;
  const d = r === 0 ? 2 : r === 1 ? 1 : 11 - r;
  return d === Number(rnc[8]);
}

/** Validates the cédula check digit (11 digits, Luhn-style 1-2 weights). */
export function cedulaCheckOk(ced: string): boolean {
  if (!/^\d{11}$/.test(ced)) return false;
  let t = 0;
  for (let i = 0; i < 10; i++) {
    const v = Number(ced[i]) * (i % 2 === 0 ? 1 : 2);
    t += Math.floor(v / 10) + (v % 10);
  }
  return (10 - (t % 10)) % 10 === Number(ced[10]);
}

/** null si no tiene forma de RNC/cédula. `checkOk` falso no descarta: hay cédulas antiguas válidas en el padrón. */
export function parseTaxId(v: unknown): { id: string; kind: TaxIdKind; checkOk: boolean } | null {
  const id = cleanTaxId(v);
  if (/^\d{9}$/.test(id)) return { id, kind: "rnc", checkOk: rncCheckOk(id) };
  if (/^\d{11}$/.test(id)) return { id, kind: "cedula", checkOk: cedulaCheckOk(id) };
  return null;
}
