/** F4: personal de la institución acepta los mismos documentos de Auxiliares (texto literal de Compliance, versión + sha256). */
import { currentLegalDocs, pendingLegal } from "../auxiliares/staff/legal";
import { instDb } from "./db";

/** Terms the user still has to accept. */
export async function instPendingLegal(userId: string) {
  const acc = await instDb().instUserLegal.findMany({ where: { userId }, select: { document: true, version: true, textHash: true } });
  return pendingLegal(acc);
}
/** ¿Aceptó la versión vigente del Acuerdo de Confidencialidad? (condición F5 para autorizar reclamaciones ARS). */
export async function instAcceptedConfidentiality(userId: string): Promise<boolean> {
  const d = currentLegalDocs().find((x) => x.document === "confidencialidad")!;
  return !!(await instDb().instUserLegal.findFirst({ where: { userId, document: d.document, version: d.version, textHash: d.textHash }, select: { id: true } }));
}
