/**
 * Configuración HandyPay (solo servidor). Nunca registrar ni devolver estos valores.
 * HANDYPAY_API_KEY (hp_test_… / hp_live_…), HANDYPAY_WEBHOOK_SECRET, HANDYPAY_MODE=test|live (por defecto test).
 * El modo real se deriva del prefijo de la llave; si no coincide con HANDYPAY_MODE se rechaza
 * (p. ej. una llave hp_live_ con HANDYPAY_MODE=test queda "no configurado", nunca cobra en vivo por error).
 */
const HANDYPAY_API_BASE = "https://api.handypay.me/api/v1";

/** Test or live keys. */
export type HandypayMode = "test" | "live";
/** HandyPay configuration from the environment. */
export type HandypayConfig = {
  mode: HandypayMode;
  apiKey: string;
  webhookSecret: string;
  keyMode: HandypayMode | null;
  apiBase: string;
  frontendUrl: string;
  publicApiUrl: string;
};

/** Trimmed environment variable. */
const s = (k: string, env: NodeJS.ProcessEnv) => (env[k] ?? "").trim();

/** Mode implied by a key prefix (sk_test_/sk_live_). */
function keyModeOf(key: string): HandypayMode | null {
  if (key.startsWith("hp_test_")) return "test";
  if (key.startsWith("hp_live_")) return "live";
  return null;
}

/** Reads and validates the HandyPay configuration (refuses mixed test/live keys). */
export function getHandypayConfig(env: NodeJS.ProcessEnv = process.env): HandypayConfig {
  const apiKey = s("HANDYPAY_API_KEY", env);
  return {
    mode: s("HANDYPAY_MODE", env).toLowerCase() === "live" ? "live" : "test",
    apiKey,
    webhookSecret: s("HANDYPAY_WEBHOOK_SECRET", env),
    keyMode: keyModeOf(apiKey),
    apiBase: HANDYPAY_API_BASE,
    frontendUrl: (s("FRONTEND_URL", env).split(",")[0] || "https://www.doctoresrd.com").trim().replace(/\/+$/, ""),
    publicApiUrl: (s("PUBLIC_API_URL", env) || "https://api.doctoresrd.com").replace(/\/+$/, ""),
  };
}

/** Problemas de configuración (nombres/códigos, nunca valores). Vacío = API lista. */
export function handypayConfigProblems(c: HandypayConfig = getHandypayConfig()): string[] {
  const p: string[] = [];
  if (!c.apiKey) p.push("HANDYPAY_API_KEY");
  else if (!c.keyMode) p.push("HANDYPAY_API_KEY_INVALID_PREFIX");
  else if (c.keyMode !== c.mode) p.push(c.keyMode === "live" ? "HANDYPAY_LIVE_KEY_IN_TEST_MODE" : "HANDYPAY_TEST_KEY_IN_LIVE_MODE");
  if (!c.webhookSecret) p.push("HANDYPAY_WEBHOOK_SECRET");
  return p;
}

/** La API puede llamarse (llave presente y del modo correcto). */
export function handypayApiReady(c: HandypayConfig = getHandypayConfig()): boolean {
  return !!c.apiKey && c.keyMode !== null && c.keyMode === c.mode;
}

/** Checkout permitido: API lista Y secreto de webhook (sin webhook no podríamos activar a nadie). */
export function handypayCheckoutReady(c: HandypayConfig = getHandypayConfig()): boolean {
  return handypayApiReady(c) && !!c.webhookSecret;
}

/** Path of the HandyPay webhook endpoint. */
export const HANDYPAY_WEBHOOK_PATH = "/billing/handypay/webhook";

/**
 * El webhook se monta siempre que haya secreto de firma, sea cual sea BILLING_MODE: verifica la firma y registra eventos
 * de forma idempotente; los de suscripciones desconocidas quedan aparcados y no activan nada. Sin secreto, no hay ruta.
 */
export function handypayWebhookConfigured(c: HandypayConfig = getHandypayConfig()): boolean {
  return !!c.webhookSecret;
}
