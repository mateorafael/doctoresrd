import type { DictKey } from "../i18n/dict";

/** Mirrors @doctoresrd/shared REVIEW_TAG_IDS for the web bundle. */
export const REVIEW_TAG_OPTIONS = [
  "puntualidad",
  "explica_bien",
  "amable",
  "consultorio_limpio",
  "escucha",
  "recomendado",
  "profesional",
  "trato_cercano",
] as const;

export type WebReviewTagId = (typeof REVIEW_TAG_OPTIONS)[number];

const TAG_I18N: Record<string, DictKey> = {
  puntualidad: "tagPunctuality",
  explica_bien: "tagExplainsWell",
  amable: "tagKind",
  consultorio_limpio: "tagCleanOffice",
  escucha: "tagListens",
  recomendado: "tagRecommended",
  profesional: "tagProfessional",
  trato_cercano: "tagWarmCare",
  // legacy aliases
  amabilidad: "tagKind",
  explicacion: "tagExplainsWell",
};

export function tagLabelKey(tagId: string): DictKey {
  return TAG_I18N[tagId] ?? "tagRecommended";
}
