/**
 * Security configuration checks (security hardening).
 *
 * In production (NODE_ENV=production) the API refuses to start with a weak or
 * default JWT_SECRET, or — in database mode — without TOKEN_ENCRYPTION_KEY
 * (AES-256-GCM key used to encrypt Google refresh tokens at rest). Outside
 * production only warnings are returned, so tests and local dev keep working.
 */
import { useFakeData } from "./dataMode";

/** Development-only JWT secret; refused in production. */
export const DEV_JWT_SECRET = "dev-only-change-me-doctoresrd";
/** Known non-secrets that must never sign production tokens. */
const KNOWN_WEAK_SECRETS = new Set([
  DEV_JWT_SECRET,
  "e2e-only-not-a-secret",
  "secret",
  "changeme",
  "change-me",
  "jwt-secret",
]);
const MIN_JWT_SECRET_LENGTH = 32;

/** True when NODE_ENV is production. */
export function isProduction(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV === "production";
}

/** Problems with JWT_SECRET (empty list = OK). */
export function jwtSecretProblems(secret: string | undefined): string[] {
  const s = secret?.trim() ?? "";
  if (!s) return ["JWT_SECRET is not set"];
  const problems: string[] = [];
  if (KNOWN_WEAK_SECRETS.has(s)) problems.push("JWT_SECRET is a documented default");
  if (s.length < MIN_JWT_SECRET_LENGTH) problems.push(`JWT_SECRET must be at least ${MIN_JWT_SECRET_LENGTH} characters`);
  if (new Set(s).size < 8) problems.push("JWT_SECRET has too little variety (use a random value)");
  return problems;
}

type ConfigCheck = { errors: string[]; warnings: string[] };

/**
 * Validate security-relevant env. `errors` block startup in production;
 * `warnings` are logged.
 */
export function checkSecurityConfig(env: NodeJS.ProcessEnv = process.env): ConfigCheck {
  const prod = isProduction(env);
  const errors: string[] = [];
  const warnings: string[] = [];
  const push = (msg: string) => (prod ? errors : warnings).push(msg);

  for (const p of jwtSecretProblems(env.JWT_SECRET)) push(p);

  const dbMode = (env.USE_FAKE_DATA ?? "true").toLowerCase() === "false" || !useFakeData;
  if (!env.FIELD_ENCRYPTION_KEY?.trim()) {
    if (dbMode) warnings.push("FIELD_ENCRYPTION_KEY is not set: clinical fields and files are stored unencrypted");
  } else if (!decodeKeyLength(env.FIELD_ENCRYPTION_KEY)) {
    errors.push("FIELD_ENCRYPTION_KEY must be 32 bytes (64 hex chars or base64)");
  }
  if (!env.TOKEN_ENCRYPTION_KEY?.trim()) {
    if (prod && dbMode) errors.push("TOKEN_ENCRYPTION_KEY is not set (needed to encrypt Google refresh tokens at rest)");
    else warnings.push("TOKEN_ENCRYPTION_KEY is not set: Google refresh tokens are stored unencrypted");
  } else if (!decodeKeyLength(env.TOKEN_ENCRYPTION_KEY)) {
    push("TOKEN_ENCRYPTION_KEY must be 32 bytes, as 64 hex characters or base64");
  }

  if (prod) {
    if (!env.REVIEW_IP_SALT?.trim()) warnings.push("REVIEW_IP_SALT is not set: IP hashes use the public default salt");
    const adminPw = env.ADMIN_PASSWORD ?? "";
    if (adminPw && adminPw.length < 12) warnings.push("ADMIN_PASSWORD is shorter than 12 characters");
    if ((env.ADMIN_USERNAME ?? "admin").trim() === "admin") warnings.push("ADMIN_USERNAME is the default 'admin'");
  }
  return { errors, warnings };
}

/** True when a base64 key decodes to 32 bytes. */
function decodeKeyLength(raw: string): boolean {
  const v = raw.trim();
  if (/^[0-9a-f]{64}$/i.test(v)) return true;
  try {
    return Buffer.from(v, "base64").length === 32;
  } catch {
    return false;
  }
}

/** Number of reverse proxies in front of the API (Express "trust proxy"). */
export function trustProxyHops(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.TRUST_PROXY_HOPS?.trim();
  if (raw === undefined || raw === "") return 1;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 && n <= 5 ? n : 1;
}
