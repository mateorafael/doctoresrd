/** AuthHash de AZUL Payment Page: HMAC-SHA512 (clave = AuthKey en UTF-8, como el ejemplo PHP de AZUL) sobre la cadena en UTF-16LE (Unicode), hex minúsculas. */
import { createHmac, timingSafeEqual } from "node:crypto";

/** HMAC-SHA512 over the concatenated fields, as AZUL specifies. */
function azulHmac(parts: Array<string | number | undefined | null>, authKey: string): string {
  const data = parts.map((p) => (p === undefined || p === null ? "" : String(p))).join("") + authKey;
  return createHmac("sha512", Buffer.from(authKey, "utf8")).update(Buffer.from(data, "utf16le")).digest("hex");
}

/** Fields posted to the AZUL Payment Page. */
export type PaymentPageRequest = {
  MerchantId: string;
  MerchantName: string;
  MerchantType: string;
  CurrencyCode: string;
  OrderNumber: string;
  Amount: string;
  ITBIS: string;
  ApprovedUrl: string;
  DeclinedUrl: string;
  CancelUrl: string;
  UseCustomField1: string;
  CustomField1Label: string;
  CustomField1Value: string;
  UseCustomField2: string;
  CustomField2Label: string;
  CustomField2Value: string;
};

/** AuthHash for a Payment Page request. */
export function requestHash(r: PaymentPageRequest, authKey: string): string {
  return azulHmac(
    [r.MerchantId, r.MerchantName, r.MerchantType, r.CurrencyCode, r.OrderNumber, r.Amount, r.ITBIS, r.ApprovedUrl, r.DeclinedUrl, r.CancelUrl,
      r.UseCustomField1, r.CustomField1Label, r.CustomField1Value, r.UseCustomField2, r.CustomField2Label, r.CustomField2Value],
    authKey
  );
}

/** Query parameters AZUL sends back to the return URL. */
export type PaymentPageResponse = Record<string, string | undefined>;

/** Expected AuthHash of a Payment Page response. */
export function responseHash(q: PaymentPageResponse, authKey: string): string {
  return azulHmac(
    [q.OrderNumber, q.Amount, q.AuthorizationCode, q.DateTime, q.ResponseCode, q.IsoCode, q.ResponseMessage, q.ErrorDescription, q.RRN],
    authKey
  );
}

/** Constant-time check of the response AuthHash (rejects forged returns). */
export function verifyResponseHash(q: PaymentPageResponse, authKey: string): boolean {
  const got = (q.AuthHash ?? "").trim().toLowerCase();
  if (!/^[0-9a-f]{128}$/.test(got) || !authKey) return false;
  const want = responseHash(q, authKey);
  return timingSafeEqual(Buffer.from(got), Buffer.from(want));
}
