/** Text + money helpers for matching and imports (pure, no deps). */

/** lowercase, strip accents, punctuation → single spaces. */
export function normalize(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}
/** Normalized service code (uppercase, no spaces). */
export const normCode = (s: string) => s.toUpperCase().replace(/\s+/g, "").trim();

/** Character bigram counts (for fuzzy description matching). */
function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>();
  const t = ` ${s} `;
  for (let i = 0; i < t.length - 1; i++) {
    const g = t.slice(i, i + 2);
    m.set(g, (m.get(g) ?? 0) + 1);
  }
  return m;
}
/** Sørensen–Dice over character bigrams of normalized strings, 0..1. */
export function similarity(a: string, b: string): number {
  const x = normalize(a), y = normalize(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const A = bigrams(x), B = bigrams(y);
  let inter = 0, na = 0, nb = 0;
  for (const v of A.values()) na += v;
  for (const v of B.values()) nb += v;
  for (const [g, v] of A) inter += Math.min(v, B.get(g) ?? 0);
  return (2 * inter) / (na + nb);
}

/** Exact integer half-up rounding of n/d (d > 0). */
export function divHalfUp(n: number, d: number): number {
  if (!Number.isSafeInteger(n) || !Number.isSafeInteger(d) || d <= 0) throw new Error("divHalfUp: integers only");
  const neg = n < 0;
  const a = Math.abs(n);
  const q = Math.floor(a / d), r = a - q * d;
  const res = 2 * r >= d ? q + 1 : q;
  return neg ? -res : res;
}

/** Decimal string → integer in units of 10^-scale, half-up, without floats. null if not a number. */
export function decimalToInt(s: string, scale = 2): number | null {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) return null;
  const frac = (m[3] ?? "").padEnd(scale + 1, "0");
  let v = Number(m[2]) * 10 ** scale + Number(frac.slice(0, scale) || "0");
  if (Number(frac[scale]) >= 5) v += 1;
  return m[1] ? -v : v;
}

/**
 * Money as written in a file → cents. Accepts "1,500.00", "1500", "RD$ 1,500.5", "1.500,00", 1500 (xlsx number).
 * Ambiguous "1.500" / "1,500" with no other separator: comma = thousands, a lone dot + 3 digits → null (ambiguous).
 */
export function parseMoneyCents(raw: string): number | null {
  let t = raw.replace(/rd\$|\$|dop|\s/gi, "");
  if (!t) return null;
  const hasDot = t.includes("."), hasComma = t.includes(",");
  if (hasDot && hasComma) {
    t = t.lastIndexOf(",") > t.lastIndexOf(".") ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  } else if (hasComma) {
    t = /^\d{1,3}(,\d{3})+$/.test(t) ? t.replace(/,/g, "") : /^\d+,\d{1,2}$/.test(t) ? t.replace(",", ".") : "x";
  } else if (hasDot && /^[1-9]\d{0,2}(\.\d{3})+$/.test(t) && !/^\d+\.\d{1,2}$/.test(t)) {
    return null; // "1.500" — thousands or decimals? never guess
  }
  const v = decimalToInt(t, 2);
  return v === null || v < 0 ? null : v;
}

/** Percent → basis points. scale: "percent" (80 = 80%) or "fraction" (0.8 = 80%). "80%" is always percent. */
export function parsePercentBp(raw: string, scale: "percent" | "fraction"): number | null {
  const t = raw.replace(/\s/g, "").replace(",", ".");
  if (!t) return null;
  const pct = t.endsWith("%");
  const n = pct ? t.slice(0, -1) : t;
  const v = decimalToInt(n, pct || scale === "percent" ? 2 : 4);
  if (v === null || v < 0 || v > 10000) return null;
  return v;
}
