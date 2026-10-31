/**
 * Legal documents the staff must accept (spec B2.3c). Rule 3: NO legal text is written
 * here — only the mechanism. Each text is a clearly marked placeholder until a lawyer
 * provides it; the version is configurable (AUX_LEGAL_VERSION_<DOC>) so a new version
 * forces re-acceptance on the next login. The sha256 of the exact text is stored.
 */
import { sha256 } from "./crypto";

export const LEGAL_DOCS = ["privacidad", "terminos", "confidencialidad"] as const;
export type LegalDoc = (typeof LEGAL_DOCS)[number];
export const LEGAL_TITLES: Record<LegalDoc, string> = {
  privacidad: "Política de Privacidad",
  terminos: "Términos de Uso de la Plataforma",
  confidencialidad: "Acuerdo de Confidencialidad",
};
export const LEGAL_PLACEHOLDER = "PENDIENTE: texto legal a redactar por abogado";

export type LegalDocument = { document: LegalDoc; title: string; version: string; text: string; textHash: string };

export function currentLegalDocs(env: NodeJS.ProcessEnv = process.env): LegalDocument[] {
  return LEGAL_DOCS.map((d) => {
    const version = (env[`AUX_LEGAL_VERSION_${d.toUpperCase()}`] ?? "").trim().slice(0, 40) || "pendiente-1";
    const text = `${LEGAL_TITLES[d]}\n\n${LEGAL_PLACEHOLDER}`;
    return { document: d, title: LEGAL_TITLES[d], version, text, textHash: sha256(text) };
  });
}

/** Documents whose current version (and text hash) the user has not accepted yet. */
export function pendingLegal(accepted: { document: string; version: string; textHash: string }[], env = process.env): LegalDocument[] {
  return currentLegalDocs(env).filter((d) => !accepted.some((a) => a.document === d.document && a.version === d.version && a.textHash === d.textHash));
}
