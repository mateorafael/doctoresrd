/**
 *   GET  /auth/terms         → { version, accepted, acceptedVersion, acceptedAt }  (any logged-in non-admin)
 *   POST /auth/terms/accept  { acceptTerms: true, termsVersion } → stores the current version
 */
import { Router, type Request } from "express";
import { LEGAL_VERSION, needsTermsAcceptance } from "@doctoresrd/shared";
import { tryGetAuth } from "../middleware/auth";
import { doctorCredentials } from "../data/authStore";
import { getFacility, getPatient } from "../data/accountStore";
import { checkTermsAccepted, stampTerms, type TermsHolder } from "../services/terms";

/** Terms acceptance routes. */
export const termsRouter = Router();

/** Account that must accept terms, from the token. */
function holderFor(req: Request): { holder: TermsHolder | undefined; ok: boolean; status?: number } {
  const auth = tryGetAuth(req);
  if (!auth) return { holder: undefined, ok: false, status: 401 };
  if (auth.role === "doctor") return { holder: doctorCredentials.find((c) => c.doctorId === auth.sub), ok: true };
  if (auth.role === "patient") return { holder: getPatient(auth.sub), ok: true };
  if (auth.role === "pharmacy" || auth.role === "laboratory") {
    const f = getFacility(auth.sub);
    return { holder: f && f.kind === auth.role ? f : undefined, ok: true };
  }
  return { holder: undefined, ok: false, status: 403 };
}

/** Current terms and whether they were accepted. */
termsRouter.get("/terms", (req, res) => {
  const h = holderFor(req);
  if (!h.ok) {
    res.status(h.status ?? 401).json({ error: "Tu sesión expiró o no es válida. Inicia sesión de nuevo.", code: h.status === 403 ? "FORBIDDEN" : "UNAUTHORIZED" });
    return;
  }
  if (!h.holder) {
    res.status(404).json({ error: "Cuenta no encontrada", code: "ACCOUNT_NOT_FOUND" });
    return;
  }
  res.set("Cache-Control", "no-store");
  res.json({
    version: LEGAL_VERSION,
    accepted: !needsTermsAcceptance(h.holder.termsVersion),
    acceptedVersion: h.holder.termsVersion ?? null,
    acceptedAt: h.holder.termsAcceptedAt ?? null,
  });
});

/** Accepts the current terms. */
termsRouter.post("/terms/accept", (req, res) => {
  const h = holderFor(req);
  if (!h.ok) {
    res.status(h.status ?? 401).json({ error: "Tu sesión expiró o no es válida. Inicia sesión de nuevo.", code: h.status === 403 ? "FORBIDDEN" : "UNAUTHORIZED" });
    return;
  }
  if (!h.holder) {
    res.status(404).json({ error: "Cuenta no encontrada", code: "ACCOUNT_NOT_FOUND" });
    return;
  }
  if (!checkTermsAccepted(req.body, res)) return;
  stampTerms(h.holder);
  res.json({ version: LEGAL_VERSION, accepted: true, acceptedVersion: h.holder.termsVersion, acceptedAt: h.holder.termsAcceptedAt });
});
