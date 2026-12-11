/**
 * Self-service "Olvidé mi contraseña" for every account type.
 *
 *   POST /auth/password-forgot { accountType: patient|doctor|pharmacy|laboratory, email }
 *
 * Always answers the same generic 200 (whether or not the account exists), so the
 * endpoint can't be used to find out who has an account. The work (token + email)
 * happens AFTER the response is sent, so timing doesn't reveal it either.
 * The link is the same single-use, 1-hour link an admin can send (emailed via
 * Resend); completing it (POST /auth/<role>/password-reset) bumps the account's
 * session version, so every older session is signed out. Rate-limited per IP and
 * per email; every request is recorded in the Registro (email masked).
 */
import { Router } from "express";
import { EMAIL_RE } from "./auth";
import { createPasswordReset, findDoctorCredByEmail } from "../data/authStore";
import { createAccountPasswordReset, findFacilityByEmail, findPatientByEmail, isPatientClaimed } from "../data/accountStore";
import { getDoctor } from "../data/fake";
import { getDataBackend } from "../data/persistence";
import { createLimiter, clientKey, sendRateLimited } from "../services/rateLimit";
import { buildPasswordResetEmail } from "../services/passwordResetEmail";
import { sendMail } from "../services/mail";
import { recordEvent } from "../observability/events";
import { maskEmail } from "../observability/redact";
import { moduleLogger } from "../observability/logger";
import { createHash } from "crypto";

/** "Forgot password" routes. */
export const passwordForgotRouter = Router();
const log = moduleLogger("password-forgot");

const FORGOT_PER_IP = 5;
const FORGOT_PER_EMAIL = 3;
const FORGOT_WINDOW_MS = 60 * 60 * 1000;
const forgotIpLimiter = createLimiter(FORGOT_PER_IP, FORGOT_WINDOW_MS, "passwordForgot.forgotIpLimiter");
const forgotEmailLimiter = createLimiter(FORGOT_PER_EMAIL, FORGOT_WINDOW_MS, "passwordForgot.forgotEmailLimiter");

const FORGOT_ACCOUNT_TYPES = ["patient", "doctor", "pharmacy", "laboratory"] as const;
type ForgotAccountType = (typeof FORGOT_ACCOUNT_TYPES)[number];

/** Same reply whether or not the email exists (no account probing). */
export const FORGOT_GENERIC_MESSAGE =
  "Si existe una cuenta con ese correo, te enviamos un enlace para restablecer la contraseña. Revisa tu bandeja de entrada (y la carpeta de spam). El enlace vence en 1 hora.";

/** Test hook: resolves when the background work of the last request finished. */
let lastWork: Promise<void> = Promise.resolve();
/** Test hook: waits for the background email work. */
export function lastForgotWorkForTests(): Promise<void> {
  return lastWork;
}

type Target = { to: string; name: string | null; resetUrl: string; doctorId?: string; accountId: string };

/** Finds the account and creates its reset link; null when there is nobody to email. */
function issueLink(type: ForgotAccountType, email: string): Target | null {
  if (type === "doctor") {
    const cred = findDoctorCredByEmail(email);
    const doc = cred ? getDoctor(cred.doctorId) : undefined;
    if (!cred || !doc) return null;
    const r = createPasswordReset(doc.id);
    return { to: cred.email, name: doc.name, resetUrl: r.resetUrl, doctorId: doc.id, accountId: doc.id };
  }
  if (type === "patient") {
    const p = findPatientByEmail(email);
    // Unclaimed (doctor-created) profiles have no login yet: they use the claim code.
    if (!p || !p.active || !isPatientClaimed(p) || !p.email) return null;
    const r = createAccountPasswordReset("patient", p.id);
    return { to: p.email, name: p.name, resetUrl: r.resetUrl, accountId: p.id };
  }
  const f = findFacilityByEmail(type, email);
  if (!f || f.active === false) return null;
  const r = createAccountPasswordReset("facility", f.id);
  return { to: f.email, name: f.name, resetUrl: r.resetUrl, accountId: f.id };
}

/** Sends a reset link if the account exists. */
passwordForgotRouter.post("/password-forgot", (req, res) => {
  const type = String(req.body?.accountType ?? "") as ForgotAccountType;
  const rawEmail = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  if (!(FORGOT_ACCOUNT_TYPES as readonly string[]).includes(type)) {
    res.status(400).json({ error: "Tipo de cuenta no válido.", code: "INVALID_ACCOUNT_TYPE" });
    return;
  }
  if (!rawEmail || rawEmail.length > 254 || !EMAIL_RE.test(rawEmail)) {
    res.status(400).json({ error: "Escribe un correo válido.", code: "INVALID_EMAIL" });
    return;
  }
  const ip = clientKey(req);
  if (forgotIpLimiter.isLimited(ip)) {
    sendRateLimited(res, forgotIpLimiter.retryAfterSeconds(ip), "Demasiadas solicitudes desde esta conexión. Intenta de nuevo más tarde.");
    return;
  }
  forgotIpLimiter.record(ip);
  const emailKey = createHash("sha256").update(`${type}:${rawEmail}`).digest("hex");
  const emailLimited = forgotEmailLimiter.isLimited(emailKey);
  if (!emailLimited) forgotEmailLimiter.record(emailKey);

  // Same answer for every case (exists / doesn't / per-email limit hit).
  res.json({ ok: true, message: FORGOT_GENERIC_MESSAGE });

  lastWork = new Promise<void>((resolve) => {
    setImmediate(() => {
      void (async () => {
        let found = false;
        let emailed = false;
        try {
          if (emailLimited) return;
          const target = issueLink(type, rawEmail);
          if (!target) return;
          found = true;
          getDataBackend().scheduleFlush();
          const result = await sendMail(buildPasswordResetEmail(target));
          emailed = result.sent;
        } catch (err) {
          log.error({ err: { message: (err as Error)?.message } }, "password-forgot background work failed");
        } finally {
          recordEvent({
            type: "auth.password_reset_requested",
            level: "info",
            summary: `Solicitud de restablecer contraseña (${type}) para ${maskEmail(rawEmail)}`,
            details: { accountType: type, email: maskEmail(rawEmail), accountFound: found, emailed, perEmailLimited: emailLimited },
            requestId: null,
          });
          resolve();
        }
      })();
    });
  });
});
