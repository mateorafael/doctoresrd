/**
 * Legal documents the staff must accept (spec B2.3c). The texts come verbatim from
 * Compliance (legalTexts.ts); the version is configurable (AUX_LEGAL_VERSION_<DOC>,
 * default "1.0") so a new version forces re-acceptance on the next login. The sha256
 * of the exact text shown is stored with each acceptance.
 */
import { sha256 } from "./crypto";
import { LEGAL_TEXTS } from "./legalTexts";

/** Documents every auxiliar must accept: privacy, terms and the confidentiality agreement. */
export const LEGAL_DOCS = ["privacidad", "terminos", "confidencialidad"] as const;
type LegalDoc = (typeof LEGAL_DOCS)[number];
const LEGAL_TITLES: Record<LegalDoc, string> = {
  privacidad: "Política de Privacidad para Auxiliares",
  terminos: "Términos de Uso de la Plataforma para Auxiliares",
  confidencialidad: "Acuerdo de Confidencialidad para Auxiliares",
};
const LEGAL_DEFAULT_VERSION = "1.0";

type LegalDocument = { document: LegalDoc; title: string; version: string; text: string; textHash: string };

/** Current versions, texts and hashes of the staff legal documents. */
export function currentLegalDocs(env: NodeJS.ProcessEnv = process.env): LegalDocument[] {
  return LEGAL_DOCS.map((d) => {
    const version = (env[`AUX_LEGAL_VERSION_${d.toUpperCase()}`] ?? "").trim().slice(0, 40) || LEGAL_DEFAULT_VERSION;
    const text = LEGAL_TEXTS[d];
    return { document: d, title: LEGAL_TITLES[d], version, text, textHash: sha256(text) };
  });
}

/** Documents whose current version (and text hash) the user has not accepted yet. */
export function pendingLegal(accepted: { document: string; version: string; textHash: string }[], env = process.env): LegalDocument[] {
  return currentLegalDocs(env).filter((d) => !accepted.some((a) => a.document === d.document && a.version === d.version && a.textHash === d.textHash));
}
