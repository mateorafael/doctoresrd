/**
 * Cliente de AZUL Webservices JSON (mTLS + Auth1/Auth2). El transporte es inyectable para pruebas.
 * Nunca se envían ni registran números de tarjeta: solo DataVaultToken.
 */
import { readFileSync } from "node:fs";
import { request } from "node:https";
import { getAzulConfig, type AzulConfig } from "./config";

/** Raw AZUL web-services response (all values are strings). */
export type AzulWsResponse = Record<string, string | null | undefined>;
type AzulTransport = (url: string, body: Record<string, unknown>, cfg: AzulConfig) => Promise<AzulWsResponse>;

/** Default transport: HTTPS POST with the merchant's client certificate (mTLS). */
const httpsTransport: AzulTransport = (url, body, cfg) =>
  new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const req = request(
      url,
      {
        method: "POST",
        timeout: 60_000,
        cert: readFileSync(cfg.certPath),
        key: readFileSync(cfg.keyPath),
        headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload), Auth1: cfg.auth1, Auth2: cfg.auth2 },
      },
      (res) => {
        let data = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (data += c));
        res.on("end", () => {
          if ((res.statusCode ?? 500) >= 400) return reject(new Error(`AZUL HTTP ${res.statusCode}`));
          try {
            resolve(JSON.parse(data) as AzulWsResponse);
          } catch {
            reject(new Error("AZUL: respuesta no JSON"));
          }
        });
      }
    );
    req.on("timeout", () => req.destroy(new Error("AZUL timeout")));
    req.on("error", reject);
    req.end(payload);
  });

let transport: AzulTransport = httpsTransport;
/** Test hook: replaces the HTTPS transport. */
export function setAzulTransportForTests(t: AzulTransport | null): void {
  transport = t ?? httpsTransport;
}

/** Calls one AZUL web-service operation with the configured credentials. */
async function call(op: string, body: Record<string, unknown>, cfg: AzulConfig = getAzulConfig()): Promise<AzulWsResponse> {
  let last: unknown;
  for (const base of cfg.webservicesUrls) {
    try {
      return await transport(`${base}?${op}`, body, cfg);
    } catch (e) {
      last = e; // probar endpoint secundario
    }
  }
  throw last instanceof Error ? last : new Error("AZUL no disponible");
}

/** AltMerchantName: máx. 25, sin comillas ni barra invertida. */
function altMerchantName(s: string): string {
  return s.replace(/["'\\]/g, "").slice(0, 25);
}

/** True when AZUL approved the operation (IsoCode "00"). */
export function isApproved(r: AzulWsResponse): boolean {
  return r.IsoCode === "00" && (r.ResponseMessage ?? "").toUpperCase().startsWith("APROBAD");
}

/** Cobro iniciado por el comercio con token (renovación). */
export function saleWithToken(a: { token: string; amountCents: number; itbisCents: number; customOrderId: string; altName?: string }) {
  const cfg = getAzulConfig();
  return call("ProcessPost", {
    Channel: "EC",
    Store: cfg.merchantId,
    PosInputMode: "E-Commerce",
    TrxType: "Sale",
    Amount: String(a.amountCents),
    Itbis: String(a.itbisCents),
    CurrencyPosCode: "$",
    Payments: "1",
    Plan: "0",
    AcquirerRefData: "1",
    CardNumber: "",
    Expiration: "",
    CVC: "",
    DataVaultToken: a.token,
    SaveToDataVault: "0",
    ForceNo3DS: "1",
    MerchantInitiatedIndicator: "1",
    CustomOrderId: a.customOrderId,
    OrderNumber: a.customOrderId.slice(-15),
    ECommerceUrl: cfg.frontendUrl.replace(/^https?:\/\//, ""),
    AltMerchantName: altMerchantName(a.altName ?? "DoctoresRD"),
  }, cfg);
}

/** Looks up a Payment Page transaction by our order id. */
export function verifyPayment(customOrderId: string) {
  const cfg = getAzulConfig();
  return call("VerifyPayment", { Channel: "EC", Store: cfg.merchantId, CustomOrderId: customOrderId }, cfg);
}

/** Refunds (or voids) a captured AZUL payment. */
export function refund(a: { azulOrderId: string; originalDate: string; amountCents: number; itbisCents: number; customOrderId: string }) {
  const cfg = getAzulConfig();
  return call("ProcessPost", {
    Channel: "EC",
    Store: cfg.merchantId,
    PosInputMode: "E-Commerce",
    TrxType: "Refund",
    Amount: String(a.amountCents),
    Itbis: String(a.itbisCents),
    CurrencyPosCode: "$",
    AzulOrderId: a.azulOrderId,
    OriginalDate: a.originalDate,
    CustomOrderId: a.customOrderId,
  }, cfg);
}

/** Deletes a stored card token at AZUL (DataVault). */
export function deleteToken(token: string) {
  const cfg = getAzulConfig();
  return call("ProcessDatavault", { Channel: "EC", Store: cfg.merchantId, TrxType: "DELETE", DataVaultToken: token }, cfg);
}
