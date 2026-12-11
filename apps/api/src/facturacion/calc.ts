/**
 * Fase 3A — motor de cálculo (puro). Dinero en centavos enteros; redondeo half-up por línea.
 * cubre_ars = max(0, round_half_up(tarifa × %cubierto) − copago fijo); paciente_paga = tarifa − cubre_ars.
 */
import { divHalfUp } from "./text";

/** Warnings that keep an encounter from being billed as-is. */
export type Flag = "sin_tarifa" | "cobertura_pendiente" | "falta_autorizacion" | "seguro_vencido";
/** Flags that block confirmation (falta_autorizacion only blocks claim batches). */
const BLOCKING: ReadonlySet<Flag> = new Set(["sin_tarifa", "cobertura_pendiente", "seguro_vencido"]);

/** The ARS tariff that applies to a service (price, coverage in basis points, copay). */
export type TariffRef = { priceCents: number; coverageBp: number | null; copayCents: number | null; requiresAuth: boolean | null };
/** Manual price/coverage entered by the user when there is no tariff (with a reason). */
export type ManualRef = { priceCents: number | null; coverageBp: number | null; copayCents: number | null; reason: string };
/** One service line as input to the calculation. */
export type CalcLineIn = { id?: string; description: string; quantity: number; tariff: TariffRef | null; particularPriceCents: number | null; manual: ManualRef | null };
/** Encounter input: lines, insurance and authorization data. */
export type CalcIn = {
  /** "ars" when an active policy covers the date; "particular" otherwise or when chosen explicitly */
  mode: "ars" | "particular";
  insuranceExpired: boolean;
  authorizationStatus: "pendiente" | "obtenida" | "no_requerida";
  authorizationNumber: string | null;
  lines: CalcLineIn[];
};
/** One calculated line: what the ARS covers and what the patient pays. */
export type CalcLine = {
  id?: string; description: string; quantity: number;
  source: "tarifario" | "particular" | "manual" | null;
  unitCents: number | null; tarifaCents: number; cubreArsCents: number; pacientePagaCents: number;
  coverageBp: number | null; copayCents: number; requiresAuth: boolean; flags: Flag[];
};
/** Encounter totals (all in cents) and flags. */
export type CalcOut = { lines: CalcLine[]; tarifaCents: number; cubreArsCents: number; pacientePagaCents: number; flags: Flag[]; confirmable: boolean; claimable: boolean };

/** One line: price × quantity, then coverage, then fixed copay (per line, never negative coverage). */
function calcLine(l: CalcLineIn, mode: CalcIn["mode"]): CalcLine {
  const flags: Flag[] = [];
  const qty = Number.isSafeInteger(l.quantity) && l.quantity > 0 ? l.quantity : 1;
  let unit: number | null, bp: number | null, copay = 0, source: CalcLine["source"];
  if (mode === "particular") {
    unit = l.manual?.priceCents ?? l.particularPriceCents;
    source = l.manual?.priceCents != null ? "manual" : unit != null ? "particular" : null;
    bp = 0;
  } else {
    unit = l.manual?.priceCents ?? l.tariff?.priceCents ?? null;
    source = l.manual?.priceCents != null ? "manual" : unit != null ? "tarifario" : null;
    bp = l.manual?.coverageBp ?? l.tariff?.coverageBp ?? null;
    copay = l.manual?.copayCents ?? l.tariff?.copayCents ?? 0;
    if (unit != null && bp == null) flags.push("cobertura_pendiente");
  }
  if (unit == null) flags.push("sin_tarifa");
  const tarifa = (unit ?? 0) * qty;
  const cubre = bp == null || unit == null ? 0 : Math.max(0, divHalfUp(tarifa * bp, 10000) - copay);
  return {
    id: l.id, description: l.description, quantity: qty, source, unitCents: unit, tarifaCents: tarifa,
    cubreArsCents: cubre, pacientePagaCents: tarifa - cubre, coverageBp: mode === "particular" ? 0 : bp, copayCents: mode === "particular" ? 0 : copay,
    requiresAuth: mode === "ars" && (l.tariff?.requiresAuth ?? false), flags,
  };
}

/** Splits each service between ARS coverage and patient payment (integer cents, no rounding drift). */
export function calcularEncuentro(e: CalcIn): CalcOut {
  const lines = e.lines.map((l) => calcLine(l, e.mode));
  const authMissing = e.mode === "ars" && e.authorizationStatus !== "no_requerida" && !(e.authorizationStatus === "obtenida" && e.authorizationNumber?.trim());
  for (const l of lines) if (l.requiresAuth && authMissing) l.flags.push("falta_autorizacion");
  const flags = new Set<Flag>(lines.flatMap((l) => l.flags));
  if (e.insuranceExpired && e.mode === "ars") flags.add("seguro_vencido");
  const sum = (k: "tarifaCents" | "cubreArsCents" | "pacientePagaCents") => lines.reduce((s, l) => s + l[k], 0);
  const out = { lines, tarifaCents: sum("tarifaCents"), cubreArsCents: sum("cubreArsCents"), pacientePagaCents: sum("pacientePagaCents"), flags: [...flags] };
  for (const l of lines) if (l.cubreArsCents + l.pacientePagaCents !== l.tarifaCents) throw new Error("invariante de línea");
  if (out.cubreArsCents + out.pacientePagaCents !== out.tarifaCents) throw new Error("invariante total");
  return { ...out, confirmable: lines.length > 0 && !out.flags.some((f) => BLOCKING.has(f)), claimable: e.mode === "ars" && !flags.has("falta_autorizacion") };
}
