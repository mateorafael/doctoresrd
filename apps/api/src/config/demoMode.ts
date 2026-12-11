/**
 * DEMO_MODE: the isolated copy of the webapp (demo.doctoresrd.com) used to record
 * videos with fake users. Same code as production; the differences are config only,
 * and this flag is the hard guard that makes the demo harmless even if a real secret
 * were ever pasted into its environment by mistake:
 *
 *  - no outbound email (mail goes to a log sink), no real SMS/WhatsApp (none exist),
 *  - no DGII calls (e-CF send, padrón download), no HandyPay / AZUL / Stripe billing,
 *  - no Google Calendar (always the simulated calendar), no Drive backups,
 *  - FREE_MODE is always on, nothing can be charged,
 *  - everything answers `X-Robots-Tag: noindex` and /robots.txt disallows all,
 *  - the API refuses to start if it carries real-looking secrets or points at the
 *    production site/API.
 *
 * Read on every call so tests can toggle it. Default OFF (production never sets it).
 */
export function isDemoMode(env: NodeJS.ProcessEnv = process.env): boolean {
  return ["1", "true", "on", "yes"].includes(String(env.DEMO_MODE ?? "").trim().toLowerCase());
}

/** Env vars that must be absent in a demo (real third-party credentials). */
export const DEMO_FORBIDDEN_ENV = [
  "RESEND_API_KEY",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "GOOGLE_CALENDAR_REDIRECT_URI",
  "HANDYPAY_API_KEY",
  "HANDYPAY_WEBHOOK_SECRET",
  "AZUL_MERCHANT_ID",
  "AZUL_AUTH1",
  "AZUL_AUTH2",
  "STRIPE_SECRET_KEY",
  "STRIPE_WEBHOOK_SECRET",
  "DGII_CERT_PATH",
  "DGII_CERT_B64",
  "DGII_CERT_B64_2",
  "DGII_CERT_PASSWORD",
  "BACKUP_TRIGGER_TOKEN",
  "GDRIVE_CLIENT_ID",
  "GDRIVE_CLIENT_SECRET",
  "GDRIVE_REFRESH_TOKEN",
  "GDRIVE_FOLDER_ID",
] as const;

const PROD_HOSTS = new Set(["www.doctoresrd.com", "api.doctoresrd.com", "doctoresrd.com"]);

/** Host part of an origin or URL entry. */
function hostOf(entry: string): string {
  const e = entry.trim();
  if (!e) return "";
  try {
    return new URL(/^[a-z]+:\/\//i.test(e) ? e : `https://${e}`).hostname.toLowerCase();
  } catch {
    return e.toLowerCase();
  }
}

/** Reasons a demo environment is unsafe (empty = OK). Names only, never values. */
export function demoModeProblems(env: NodeJS.ProcessEnv = process.env): string[] {
  if (!isDemoMode(env)) return [];
  const problems: string[] = [];
  for (const k of DEMO_FORBIDDEN_ENV) if (env[k]?.trim()) problems.push(`${k} must not be set when DEMO_MODE is on`);
  const billing = (env.BILLING_MODE ?? "").trim().toLowerCase();
  if (billing === "handypay" || billing === "azul") problems.push("BILLING_MODE must not be handypay/azul when DEMO_MODE is on");
  const freeMode = env.FREE_MODE?.trim().toLowerCase();
  if (freeMode && ["0", "false", "off", "no"].includes(freeMode)) problems.push("FREE_MODE must stay on when DEMO_MODE is on");
  for (const k of ["FRONTEND_URL", "CORS_ORIGINS", "PUBLIC_API_URL"] as const) {
    const hosts = (env[k] ?? "").split(",").map(hostOf);
    if (hosts.some((h) => PROD_HOSTS.has(h))) problems.push(`${k} must not point at the production site when DEMO_MODE is on`);
  }
  const cookieDomain = (env.AUTH_COOKIE_DOMAIN ?? "").trim().replace(/^\./, "").toLowerCase();
  if (cookieDomain === "doctoresrd.com") problems.push("AUTH_COOKIE_DOMAIN must not be the parent domain when DEMO_MODE is on (sessions would be shared with production)");
  return problems;
}
