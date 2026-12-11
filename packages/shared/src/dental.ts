/**
 * Nota dental: FDI tooth numbering (adult + child), surfaces and procedures. Pure helpers shared by the
 * API and the web app (apps/web/src/utils/dental.ts is a byte-identical copy).
 */

const ROW_UPPER_PERMANENT = ["18", "17", "16", "15", "14", "13", "12", "11", "21", "22", "23", "24", "25", "26", "27", "28"];
const ROW_LOWER_PERMANENT = ["48", "47", "46", "45", "44", "43", "42", "41", "31", "32", "33", "34", "35", "36", "37", "38"];
const ROW_UPPER_DECIDUOUS = ["55", "54", "53", "52", "51", "61", "62", "63", "64", "65"];
const ROW_LOWER_DECIDUOUS = ["85", "84", "83", "82", "81", "71", "72", "73", "74", "75"];

/** Odontogram rows as printed (patient's right on the left). */
export const FDI_ROWS = {
  permanentUpper: ROW_UPPER_PERMANENT,
  permanentLower: ROW_LOWER_PERMANENT,
  deciduousUpper: ROW_UPPER_DECIDUOUS,
  deciduousLower: ROW_LOWER_DECIDUOUS,
} as const;

const ALL_TEETH: readonly string[] = [...ROW_UPPER_PERMANENT, ...ROW_LOWER_PERMANENT, ...ROW_UPPER_DECIDUOUS, ...ROW_LOWER_DECIDUOUS];

/** Valid FDI tooth number. */
export function isFdiTooth(v: unknown): v is string {
  return typeof v === "string" && ALL_TEETH.includes(v);
}

/** Baby tooth (FDI quadrants 5–8). */
export function isDeciduousTooth(tooth: string): boolean {
  return /^[5-8]/.test(tooth);
}

/** M mesial, D distal, O oclusal / incisal, V vestibular, L lingual / palatino. */
export const DENTAL_SURFACES = ["M", "D", "O", "V", "L"] as const;
/** Tooth surface. */
export type DentalSurface = (typeof DENTAL_SURFACES)[number];
/** Surface labels. */
export const DENTAL_SURFACE_LABELS: Record<DentalSurface, { es: string; en: string }> = {
  M: { es: "Mesial", en: "Mesial" },
  D: { es: "Distal", en: "Distal" },
  O: { es: "Oclusal / incisal", en: "Occlusal / incisal" },
  V: { es: "Vestibular", en: "Buccal" },
  L: { es: "Lingual / palatino", en: "Lingual / palatal" },
};

/** Tooth with surfaces. */
export type DentalTooth = { tooth: string; surfaces: DentalSurface[] };

/** Dental procedures. */
export const DENTAL_PROCEDURES = ["limpieza", "obturacion", "endodoncia", "extraccion", "corona", "ortodoncia", "otro"] as const;
/** Dental procedure. */
export type DentalProcedure = (typeof DENTAL_PROCEDURES)[number];
/** Procedure labels. */
export const DENTAL_PROCEDURE_LABELS: Record<DentalProcedure, { es: string; en: string }> = {
  limpieza: { es: "Limpieza", en: "Cleaning" },
  obturacion: { es: "Obturación", en: "Filling" },
  endodoncia: { es: "Endodoncia", en: "Root canal" },
  extraccion: { es: "Extracción", en: "Extraction" },
  corona: { es: "Corona", en: "Crown" },
  ortodoncia: { es: "Ortodoncia", en: "Orthodontics" },
  otro: { es: "Otro", en: "Other" },
};
/** True for a known procedure. */
export function isDentalProcedure(v: unknown): v is DentalProcedure {
  return typeof v === "string" && (DENTAL_PROCEDURES as readonly string[]).includes(v);
}

/** Imágenes dentales: kind of picture (radiographs, intraoral / extraoral photos…). */
export const DENTAL_IMAGE_KINDS = ["periapical", "panoramica", "bitewing", "oclusal", "cefalometrica", "intraoral", "extraoral", "otra"] as const;
/** Dental image kind. */
export type DentalImageKind = (typeof DENTAL_IMAGE_KINDS)[number];
/** Image kind labels. */
export const DENTAL_IMAGE_KIND_LABELS: Record<DentalImageKind, { es: string; en: string }> = {
  periapical: { es: "Radiografía periapical", en: "Periapical radiograph" },
  panoramica: { es: "Radiografía panorámica", en: "Panoramic radiograph" },
  bitewing: { es: "Radiografía bitewing (aleta de mordida)", en: "Bitewing radiograph" },
  oclusal: { es: "Radiografía oclusal", en: "Occlusal radiograph" },
  cefalometrica: { es: "Radiografía cefalométrica", en: "Cephalometric radiograph" },
  intraoral: { es: "Fotos intraorales", en: "Intraoral photos" },
  extraoral: { es: "Fotos extraorales", en: "Extraoral photos" },
  otra: { es: "Otra imagen", en: "Other image" },
};
/** True for a known image kind. */
export function isDentalImageKind(v: unknown): v is DentalImageKind {
  return typeof v === "string" && (DENTAL_IMAGE_KINDS as readonly string[]).includes(v);
}

/** "11, 21 36" → ["11","21","36"] (split on commas / spaces / semicolons; blanks dropped). Validation is normalizeDentalTeeth. */
export function parseFdiList(text: string): string[] {
  return String(text ?? "").split(/[\s,;.\-/]+/).map((x) => x.trim()).filter(Boolean);
}

/** Max text lengths. */
export const DENTAL_LIMITS = { procedureOther: 100, diagnosis: 200, plan: 500 } as const;

/** Teeth validation result. */
export type DentalTeethResult = { ok: true; value: DentalTooth[] } | { ok: false; message: string };

/** Validates the tagged teeth: known FDI numbers, known surfaces, no duplicates; sorted in FDI order. */
export function normalizeDentalTeeth(raw: unknown): DentalTeethResult {
  if (raw === undefined || raw === null) return { ok: true, value: [] };
  if (!Array.isArray(raw)) return { ok: false, message: "Los dientes marcados no son válidos." };
  if (raw.length > ALL_TEETH.length) return { ok: false, message: "Demasiados dientes marcados." };
  const out: DentalTooth[] = [];
  for (const r of raw) {
    const o = (r ?? {}) as Record<string, unknown>;
    const tooth = typeof o.tooth === "string" ? o.tooth.trim() : typeof o.tooth === "number" ? String(o.tooth) : "";
    if (!isFdiTooth(tooth)) return { ok: false, message: `Diente no válido (numeración FDI): ${String(o.tooth).slice(0, 10)}.` };
    if (out.some((t) => t.tooth === tooth)) return { ok: false, message: `El diente ${tooth} está repetido.` };
    const rawSurfaces = o.surfaces === undefined || o.surfaces === null ? [] : o.surfaces;
    if (!Array.isArray(rawSurfaces)) return { ok: false, message: "Las superficies no son válidas." };
    const surfaces: DentalSurface[] = [];
    for (const s of rawSurfaces) {
      if (typeof s !== "string" || !(DENTAL_SURFACES as readonly string[]).includes(s)) return { ok: false, message: "Superficie no válida." };
      if (!surfaces.includes(s as DentalSurface)) surfaces.push(s as DentalSurface);
    }
    surfaces.sort((a, b) => DENTAL_SURFACES.indexOf(a) - DENTAL_SURFACES.indexOf(b));
    out.push({ tooth, surfaces });
  }
  out.sort((a, b) => ALL_TEETH.indexOf(a.tooth) - ALL_TEETH.indexOf(b.tooth));
  return { ok: true, value: out };
}

/** "16 (M, O) · 24" — one line for lists, the audit trail and the PDF. */
export function dentalTeethLabel(teeth: readonly DentalTooth[]): string {
  return teeth.map((t) => (t.surfaces.length ? `${t.tooth} (${t.surfaces.join(", ")})` : t.tooth)).join(" · ");
}
