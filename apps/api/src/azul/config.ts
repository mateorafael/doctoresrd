/**
 * Configuración AZUL (solo servidor). Nunca registrar estos valores.
 * Payment Page: AZUL_MERCHANT_ID, AZUL_MERCHANT_NAME, AZUL_MERCHANT_TYPE, AZUL_AUTH_KEY.
 * Webservices (cobro por token, VerifyPayment, reembolsos, DataVault): AZUL_AUTH1, AZUL_AUTH2,
 * AZUL_CERT_PATH + AZUL_KEY_PATH (certificado cliente mTLS emitido por AZUL).
 * AZUL_ENV=test|prod (por defecto test).
 */
export type AzulEnv = "test" | "prod";

/** AZUL merchant configuration read from the environment. */
export type AzulConfig = {
  env: AzulEnv;
  merchantId: string;
  merchantName: string;
  merchantType: string;
  authKey: string;
  auth1: string;
  auth2: string;
  certPath: string;
  keyPath: string;
  paymentPageUrl: string;
  webservicesUrls: string[];
  returnBaseUrl: string;
  frontendUrl: string;
};

/** Trimmed environment variable ("" when unset). */
const s = (k: string) => (process.env[k] ?? "").trim();

/** Reads and validates the AZUL configuration. */
export function getAzulConfig(): AzulConfig {
  const env: AzulEnv = s("AZUL_ENV").toLowerCase() === "prod" ? "prod" : "test";
  return {
    env,
    merchantId: s("AZUL_MERCHANT_ID"),
    merchantName: s("AZUL_MERCHANT_NAME") || "DoctoresRD",
    merchantType: s("AZUL_MERCHANT_TYPE") || "E-Commerce",
    authKey: s("AZUL_AUTH_KEY"),
    auth1: s("AZUL_AUTH1"),
    auth2: s("AZUL_AUTH2"),
    certPath: s("AZUL_CERT_PATH"),
    keyPath: s("AZUL_KEY_PATH"),
    paymentPageUrl:
      env === "prod" ? "https://pagos.azul.com.do/PaymentPage/Default.aspx" : "https://pruebas.azul.com.do/PaymentPage/",
    webservicesUrls:
      env === "prod"
        ? ["https://pagos.azul.com.do/WebServices/JSON/Default.aspx", "https://contpagos.azul.com.do/Webservices/JSON/Default.aspx"]
        : ["https://pruebas.azul.com.do/WebServices/JSON/Default.aspx"],
    returnBaseUrl: (s("AZUL_RETURN_BASE_URL") || s("PUBLIC_API_URL") || "https://api.doctoresrd.com").replace(/\/+$/, ""),
    frontendUrl: (s("FRONTEND_URL") || "https://www.doctoresrd.com").replace(/\/+$/, ""),
  };
}

/** Nombres de variables faltantes (nunca valores). */
export function missingAzulEnv(c: AzulConfig = getAzulConfig()): string[] {
  const m: string[] = [];
  if (!c.merchantId) m.push("AZUL_MERCHANT_ID");
  if (!c.authKey) m.push("AZUL_AUTH_KEY");
  if (!c.auth1) m.push("AZUL_AUTH1");
  if (!c.auth2) m.push("AZUL_AUTH2");
  if (!c.certPath) m.push("AZUL_CERT_PATH");
  if (!c.keyPath) m.push("AZUL_KEY_PATH");
  return m;
}

/** True when the hosted Payment Page can be used. */
export function paymentPageReady(c: AzulConfig = getAzulConfig()): boolean {
  return !!(c.merchantId && c.authKey);
}
/** True when the web services (mTLS) are configured. */
export function webservicesReady(c: AzulConfig = getAzulConfig()): boolean {
  return !!(c.merchantId && c.auth1 && c.auth2 && c.certPath && c.keyPath);
}
