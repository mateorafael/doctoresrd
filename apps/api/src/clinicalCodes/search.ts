/**
 * Keyword suggestions of CIE-10 / LOINC / DSM-5 codes for a clinical comment. NO AI: accent-insensitive
 * token matching against bundled code lists, with simple negation awareness ("sin fiebre", "niega tos").
 * Suggestions only: the doctor confirms each one (nothing is ever added automatically).
 *
 * DSM-5: only diagnosis codes SHARED with CIE-10 (the F chapter). No DSM-5 manual text is included;
 * the display name is the CIE-10 classification title.
 */
import type { CodeSystem, CodedItem } from "@doctoresrd/shared";
import { LOINC } from "./data/loinc";

/** [code without dot, Spanish title] */
export type Cie10Row = readonly [string, string];

/**
 * Short built-in list used ONLY while the OMS/OPS CIE-10 could not be loaded (see ./paho.ts): the codes
 * behind the common-diagnosis aliases, with short names written for DoctoresRD (not the OPS titles).
 */
const FALLBACK_CIE10: ReadonlyArray<Cie10Row> = [
  ["I10", "Hipertensión arterial"],
  ["E119", "Diabetes mellitus tipo 2"],
  ["E109", "Diabetes mellitus tipo 1"],
  ["E785", "Dislipidemia"],
  ["E669", "Obesidad"],
  ["J00", "Resfriado común"],
  ["J069", "Infección respiratoria aguda de vías altas"],
  ["J029", "Faringitis aguda"],
  ["J111", "Influenza (gripe)"],
  ["J459", "Asma"],
  ["K30", "Dispepsia"],
  ["R51", "Cefalea"],
  ["R05", "Tos"],
  ["R509", "Fiebre"],
  ["A90", "Dengue"],
  ["A09", "Diarrea y gastroenteritis"],
  ["K047", "Absceso dental (periapical)"],
  ["K029", "Caries dental"],
  ["K051", "Gingivitis crónica"],
  ["K083", "Raíz dental retenida"],
  ["F329", "Episodio depresivo"],
  ["F419", "Trastorno de ansiedad"],
  ["N390", "Infección de vías urinarias"],
  ["M545", "Lumbago"],
];

let CIE10: ReadonlyArray<Cie10Row> = FALLBACK_CIE10;
let cie10Loaded = false;
/** True once the CIE-10 list is loaded. */
export function isCie10Loaded(): boolean {
  return cie10Loaded;
}
/** Replaces the active CIE-10 list (the OMS/OPS list once loaded; tests inject their own). */
export function setCie10List(rows: ReadonlyArray<Cie10Row>): void {
  CIE10 = rows;
  cie10Loaded = true;
  CIE_DOCS = null;
  DSM_DOCS = null;
}
/** Number of loaded CIE-10 codes. */
export function cie10Size(): number {
  return CIE10.length;
}

type CodeSuggestion = CodedItem & { score: number };
type SuggestResult = {
  suggestions: CodeSuggestion[];
  /** Terms of the comment that were ignored because they are negated ("sin fiebre" → "fiebre"). */
  negated: string[];
};

/** Lowercase, no accents, only [a-z0-9] and single spaces. */
export function fold(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/ñ/g, "n")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const STOP = new Set(
  "de del la el los las un una unos unas y o u a al en con por para se su sus que es son fue ha han hay le lo mi me te muy mas menos como pero e ya hoy desde hasta tras sobre entre este esta esto estos estas paciente pte px dr dra doctor doctora consulta presenta refiere refiere tiene tuvo tiempo dias dia semana semanas meses mes anos ano horas hora".split(
    " "
  )
);
/** Words in code names that carry almost no meaning. */
const WEAK = new Set(
  "no especificada especificado especificadas especificados otra otro otras otros sin con de del la el los las en por y o a al tipo debido causa clasificada clasificado ncop".split(
    " "
  )
);

/** Very small Spanish stemmer (drops plural/gender endings) for keyword matching. */
export function stem(w: string): string {
  let s = w;
  if (s.endsWith("ciones")) s = s.slice(0, -6) + "cion";
  else if (s.length > 5 && s.endsWith("es")) s = s.slice(0, -2);
  else if (s.length > 3 && s.endsWith("s")) s = s.slice(0, -1);
  if (s.length > 4 && (s.endsWith("a") || s.endsWith("o"))) s = s.slice(0, -1);
  return s;
}

/** True when a query stem matches a word stem of the description. */
function stemMatch(q: string, d: string): boolean {
  if (q === d) return true;
  if (q.length >= 5 && d.startsWith(q) && d.length - q.length <= 2) return true;
  if (d.length >= 5 && q.startsWith(d) && q.length - d.length <= 2) return true;
  return false;
}

/* ---------------------------- negation ---------------------------- */

/** Words that open a negation scope. */
const NEG_CUES = new Set(["sin", "no", "niega", "niegan", "negando", "descarta", "descartan", "descartado", "descartada", "nunca", "ni", "ausencia", "negativo", "negativa", "afebril"]);
/** "no <verb>" — the verb belongs to the cue. */
const NEG_VERBS = new Set(["refiere", "presenta", "tiene", "hay", "se", "observa", "evidencia", "muestra", "manifiesta", "reporta", "cursa", "con", "de", "para", "existe", "es"]);
/** End a negation scope. */
const NEG_BREAK = new Set(["pero", "aunque", "excepto", "salvo", "ademas", "embargo", "mientras", "ahora", "actualmente"]);
const NEG_SCOPE_WORDS = 3;

/**
 * Splits the comment into clauses and drops negated words. Returns the affirmative folded text and the
 * negated words (content words only).
 */
export function applyNegation(text: string): { affirmative: string; segments: string[]; negated: string[] } {
  const clauses = text.split(/[.;:\n!?()]+|,/);
  const segments: string[] = [];
  const negated: string[] = [];
  for (const clause of clauses) {
    const words = fold(clause).split(" ").filter(Boolean);
    let scope = 0;
    let inScope = false;
    let kept: string[] = [];
    const flush = () => {
      if (kept.length) segments.push(kept.join(" "));
      kept = [];
    };
    for (let i = 0; i < words.length; i++) {
      const w = words[i]!;
      if (NEG_BREAK.has(w)) {
        inScope = false;
        scope = 0;
        flush();
        continue;
      }
      if (NEG_CUES.has(w)) {
        inScope = true;
        scope = NEG_SCOPE_WORDS;
        if (w === "afebril") negated.push("fiebre");
        // "no refiere", "no se observa": swallow the verb(s) that belong to the cue.
        if (w === "no") while (i + 1 < words.length && NEG_VERBS.has(words[i + 1]!)) i++;
        continue;
      }
      if (inScope) {
        if (STOP.has(w) || w.length < 2) continue; // articles/prepositions don't use up the scope
        negated.push(w);
        if (--scope <= 0) inScope = false;
        continue;
      }
      // "ansiedad y depresión": each condition is searched on its own.
      if ((w === "y" || w === "e") && kept.length) {
        flush();
        continue;
      }
      kept.push(w);
    }
    flush();
  }
  return { affirmative: segments.join(" "), segments, negated };
}

/* ---------------------------- synonyms ---------------------------- */

/** Lay phrases → words used by the classifications. Keys are folded; matched as whole phrases. */
const SYNONYMS: ReadonlyArray<readonly [string, string]> = [
  ["dolor de cabeza", "cefalea"],
  ["dolor cabeza", "cefalea"],
  ["presion alta", "hipertension"],
  ["tension alta", "hipertension"],
  ["hta", "hipertension esencial"],
  ["azucar alta", "diabetes mellitus"],
  ["azucar", "diabetes glucosa"],
  ["diabetico", "diabetes mellitus"],
  ["dm2", "diabetes mellitus tipo 2"],
  ["gripe", "influenza"],
  ["gripa", "influenza"],
  ["resfriado", "nasofaringitis aguda"],
  ["catarro", "nasofaringitis aguda"],
  ["dolor de garganta", "faringitis aguda"],
  ["dolor garganta", "faringitis aguda"],
  ["dolor de estomago", "dolor abdominal"],
  ["dolor de barriga", "dolor abdominal"],
  ["dolor de espalda", "dolor espalda lumbago"],
  ["lumbalgia", "lumbago dolor parte inferior espalda"],
  ["hipertension arterial", "hipertension esencial"],
  ["dolor lumbar", "lumbago dolor parte inferior espalda"],
  ["dolor de pecho", "dolor toracico"],
  ["dolor en el pecho", "dolor toracico"],
  ["falta de aire", "disnea"],
  ["ahogo", "disnea"],
  ["vomitos", "vomito"],
  ["calentura", "fiebre"],
  ["mareos", "mareo"],
  ["ansioso", "ansiedad"],
  ["deprimido", "depresion"],
  ["tristeza", "depresion"],
  ["insomnio", "insomnio"],
  ["no puede dormir", "insomnio"],
  ["infeccion de orina", "infeccion vias urinarias"],
  ["infeccion urinaria", "infeccion vias urinarias"],
  ["ardor al orinar", "disuria"],
  ["sarpullido", "erupcion"],
  ["ronchas", "urticaria"],
  ["alergia", "alergica"],
  ["embarazo", "embarazo"],
  ["covid", "covid 19 sars cov 2"],
  ["coronavirus", "covid 19"],
  ["azucar en sangre", "glucosa"],
  ["biometria", "hemograma"],
  ["colesterol alto", "hipercolesterolemia"],
  ["hipotiroidismo", "hipotiroidismo"],
  ["dolor de oido", "otalgia"],
  ["dolor de muela", "dolor dental odontalgia"],
  ["caries", "caries dental"],
];

/** Adds common medical synonyms to the doctor's text before matching. */
function expandSynonyms(affirmative: string): string {
  const padded = ` ${affirmative} `;
  const extra: string[] = [];
  for (const [k, v] of SYNONYMS) if (padded.includes(` ${k} `)) extra.push(v);
  return extra.length ? `${affirmative} ${extra.join(" ")}` : affirmative;
}

/* ------------------------------ index ------------------------------ */

type Doc = { system: CodeSystem; code: string; display: string; tokens: string[]; weights: number[]; total: number; len: number; alias: string[][]; prior: number };

/** "E119" → "E11.9"; "J00" → "J00". */
export function canonicalCie(code: string): string {
  const c = code.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  return c.length > 3 ? `${c.slice(0, 3)}.${c.slice(3)}` : c;
}

/** Everyday diagnoses get a small ranking prior (the classification lists thousands of rare variants). */
const FREQUENT = new Set(
  "I10 E11.9 E78.5 E66.9 J00 J06.9 J02.9 J03.9 J20.9 J45.9 J30.4 J11.1 A90 B34.9 A09 K29.7 K30 K21.9 R51 R05 R50.9 R10.4 R11 R42 R06.0 R07.4 M54.5 M25.5 M79.1 N39.0 N76.0 N95.1 L20.9 L50.9 B35.9 H10.9 H66.9 G43.9 F41.9 F41.1 F32.9 F51.0 G47.0 D64.9 E03.9 E05.9 I20.9 I25.1 I50.9 N18.9 K59.0 Z34.9 Z00.0".split(" ")
);
/** Extra search words for the most common diagnoses (lay terms / abbreviations the official title lacks). */
const CIE_ALIASES: Record<string, string> = {
  "I10": "hipertension arterial|hta|presion alta|hipertension",
  "E11.9": "diabetes tipo 2|dm2|diabetes mellitus tipo 2|diabetes",
  "E10.9": "diabetes tipo 1|dm1",
  "E78.5": "dislipidemia|colesterol alto|hiperlipidemia",
  "E66.9": "obesidad|sobrepeso",
  "J00": "resfriado|catarro|gripe comun",
  "J06.9": "infeccion respiratoria alta|infeccion respiratoria",
  "J11.1": "gripe|influenza|gripa",
  "A90": "dengue|fiebre quebrantahuesos",
  "A09": "diarrea|gastroenteritis|diarrea aguda",
  "J02.9": "dolor de garganta|amigdalitis",
  "J45.9": "asma",
  "K30": "indigestion|dispepsia",
  "R51": "dolor de cabeza|cefalea",
  "R50.9": "calentura|febril",
  "K04.7": "absceso dental|absceso dentario|absceso periapical|flemon dental",
  "K02.9": "caries|caries dental|carie",
  "K05.1": "gingivitis cronica|encias inflamadas|sangrado de encias",
  "K08.3": "raiz retenida|resto radicular",
  "F32.9": "depresion|deprimido",
  "F41.9": "ansiedad|ansioso",
  "N39.0": "itu|infeccion urinaria|infeccion de orina|cistitis",
  "M54.5": "lumbalgia|lumbago|dolor lumbar",
};
const OFF_CONTEXT = /^[PVWXY]/;
const OFF_CONTEXT_WORDS = /embaraz|parto|neonat|recien|puerper|gestac|perinat|accident|lesion/;

/** Words too generic to select a diagnosis on their own when the comment says something more specific. */
const GENERIC = new Set<string>(["dolor", "enfermedad", "trastorno", "sindrome", "infeccion", "cronic", "agud", "sintoma", "problema", "cuadro", "molestia", "leve", "intens", "fuert", "moderad", "severo", "sever"].map((w) => stem(w)));

/** Builds the searchable documents (code, description, stems) for a code list. */
function buildDocs(
  rows: ReadonlyArray<{ system: CodeSystem; code: string; display: string; extra?: string }>
): Doc[] {
  const df = new Map<string, number>();
  const tokenized = rows.map((r) => {
    const toks = [...new Set(fold(r.display).split(" ").filter(Boolean).map(stem))];
    for (const t of toks) df.set(t, (df.get(t) ?? 0) + 1);
    return toks;
  });
  const n = rows.length;
  const docs = rows.map((r, i) => {
    const tokens = tokenized[i]!;
    const weights = tokens.map((t) => (WEAK.has(t) || STOP.has(t) ? 0.05 : Math.log(1 + n / (df.get(t) ?? 1))));
    const alias: string[][] = [
      ...fold(r.extra ?? "").split(" ").filter(Boolean).map((w) => [stem(w)]),
      ...(CIE_ALIASES[r.code] ?? "")
        .split("|")
        .filter(Boolean)
        .map((ph) => fold(ph).split(" ").filter((w) => !STOP.has(w)).map(stem)),
    ];
    return {
      system: r.system,
      code: r.code,
      display: r.display,
      tokens,
      weights,
      total: weights.reduce((a, b) => a + b, 0),
      len: r.display.length,
      alias,
      prior: FREQUENT.has(r.code) ? 0.15 : 0,
    };
  });
  return docs;
}

let CIE_DOCS: Doc[] | null = null;
let DSM_DOCS: Doc[] | null = null;
let LOINC_DOCS: Doc[] | null = null;

/** Searchable CIE-10 documents (built once). */
function cieDocs(): Doc[] {
  return (CIE_DOCS ??= buildDocs(CIE10.map(([c, name]) => ({ system: "CIE-10" as const, code: canonicalCie(c), display: name }))));
}
/** DSM-5 ∩ CIE-10: the mental / behavioural chapter (F). Names are the CIE-10 titles. */
function dsmDocs(): Doc[] {
  return (DSM_DOCS ??= buildDocs(
    CIE10.filter(([c]) => c.startsWith("F")).map(([c, name]) => ({ system: "DSM-5" as const, code: canonicalCie(c), display: name }))
  ));
}
/** Searchable LOINC documents (built once). */
function loincDocs(): Doc[] {
  return (LOINC_DOCS ??= buildDocs(LOINC.map(([c, name, extra]) => ({ system: "LOINC" as const, code: c, display: name, extra }))));
}

/* ------------------------------ search ------------------------------ */

const _LIMITS: Record<CodeSystem, number> = { "CIE-10": 6, LOINC: 4, "DSM-5": 3 };
const MIN_COVERAGE = 0.34;
/** Max characters of doctor text considered for suggestions. */
export const SUGGEST_TEXT_MAX = 4000;

/** Scores documents against the query stems (no AI: plain keyword scoring). */
function scoreDocs(docs: Doc[], qStems: string[], context: string): CodeSuggestion[] {
  const out: CodeSuggestion[] = [];
  const offOk = OFF_CONTEXT_WORDS.test(context);
  const soft = new Set(qStems.filter((q) => GENERIC.has(q)));
  const hasSpecific = qStems.some((q) => !soft.has(q));
  for (const d of docs) {
    if (!offOk && (OFF_CONTEXT.test(d.code) || d.code.startsWith("O"))) continue;
    let matched = 0;
    let strong = false;
    const hit = new Set<number>();
    for (let i = 0; i < d.tokens.length; i++) {
      for (let j = 0; j < qStems.length; j++) {
        if (stemMatch(qStems[j]!, d.tokens[i]!)) {
          matched += d.weights[i]!;
          hit.add(j);
          if (d.weights[i]! > 0.05) strong = true;
          break;
        }
      }
    }
    let aliasHit = false;
    for (const ph of d.alias) if (ph.length && ph.every((a) => qStems.some((q) => stemMatch(q, a)))) aliasHit = true;
    if ((!strong && !aliasHit) || d.total === 0) continue;
    let coverage = Math.min(1, matched / d.total);
    if (aliasHit) coverage = Math.max(coverage, 0.6);
    if (coverage < (d.system === "LOINC" ? 0.2 : MIN_COVERAGE)) continue;
    if (hasSpecific && !hit.size && !aliasHit) continue;
    if (hasSpecific && ![...hit].some((j) => !soft.has(qStems[j]!)) && !aliasHit) continue;
    // Prefer docs that explain more of the query, then general (short) names / codes.
    const score = coverage * (0.75 + 0.25 * (hit.size / Math.max(1, qStems.length))) + d.prior - d.len / 20000 - Math.max(0, d.code.replace(".", "").length - 3) * 0.03;
    out.push({ system: d.system, code: d.code, display: d.display, score: Math.round(score * 1000) / 1000 });
  }
  return out;
}

/** Best suggestions, without duplicates. */
function pickTop(list: CodeSuggestion[], limit: number): CodeSuggestion[] {
  list.sort((a, b) => b.score - a.score || a.code.length - b.code.length || a.code.localeCompare(b.code));
  const perCategory = new Map<string, number>();
  const res: CodeSuggestion[] = [];
  for (const s of list) {
    const cat = s.system === "LOINC" ? s.code : s.code.slice(0, 3);
    const n = perCategory.get(cat) ?? 0;
    if (n >= 2) continue; // at most two codes per 3-character category
    perCategory.set(cat, n + 1);
    res.push(s);
    if (res.length >= limit) break;
  }
  return res;
}

/** Stems of the meaningful words in a text segment (negated phrases are skipped). */
function queryStems(segment: string): string[] {
  return [
    ...new Set(
      expandSynonyms(segment)
        .split(" ")
        .filter((w) => (w.length >= 3 || /^\d$/.test(w)) && !STOP.has(w) && !WEAK.has(w))
        .map(stem)
    ),
  ];
}

/** CIE-10 / LOINC / DSM-5 suggestions for the doctor's comment; the doctor taps to confirm, nothing is added automatically. */
export function suggestCodes(text: string, opts: { systems?: readonly CodeSystem[] } = {}): SuggestResult {
  const systems = opts.systems ?? (["CIE-10", "LOINC", "DSM-5"] as const);
  const { affirmative, segments, negated } = applyNegation(String(text ?? "").slice(0, SUGGEST_TEXT_MAX));
  const negatedTerms = [...new Set(negated.filter((w) => w.length >= 3 && !STOP.has(w)))];
  const best = new Map<string, CodeSuggestion>();
  const perSegment: Record<CodeSystem, number> = { "CIE-10": 3, "DSM-5": 2, LOINC: 2 };
  for (const seg of segments) {
    const qStems = queryStems(seg);
    if (qStems.length === 0 || qStems.every((q) => /^\d$/.test(q))) continue;
    const run = (system: CodeSystem, docs: () => Doc[]) => {
      if (!systems.includes(system)) return;
      for (const s of pickTop(scoreDocs(docs(), qStems, affirmative), perSegment[system])) {
        const key = `${s.system}:${s.code}`;
        const cur = best.get(key);
        if (!cur || cur.score < s.score) best.set(key, s);
      }
    };
    run("CIE-10", cieDocs);
    run("DSM-5", dsmDocs);
    run("LOINC", loincDocs);
  }
  const suggestions = [...best.values()].sort((a, b) => b.score - a.score || a.code.localeCompare(b.code));
  const cap: Record<CodeSystem, number> = { "CIE-10": 8, "DSM-5": 4, LOINC: 5 };
  const used: Record<CodeSystem, number> = { "CIE-10": 0, "DSM-5": 0, LOINC: 0 };
  return {
    suggestions: suggestions.filter((s) => ++used[s.system] <= cap[s.system]),
    negated: negatedTerms,
  };
}

/** Resolves a confirmed code against the bundled lists (never trusts a client-sent name). */
export function resolveCode(system: unknown, code: unknown): CodedItem | null {
  if (typeof code !== "string" || code.length > 20) return null;
  const raw = code.trim();
  if (system === "LOINC") {
    const row = LOINC.find(([c]) => c === raw);
    return row ? { system: "LOINC", code: row[0], display: row[1] } : null;
  }
  if (system === "CIE-10" || system === "DSM-5") {
    const flat = raw.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    const row = CIE10.find(([c]) => c === flat);
    if (!row) return null;
    if (system === "DSM-5" && !row[0].startsWith("F")) return null;
    return { system, code: canonicalCie(row[0]), display: row[1] };
  }
  return null;
}
