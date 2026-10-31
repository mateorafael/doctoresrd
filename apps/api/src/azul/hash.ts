/** AuthHash de AZUL Payment Page: HMAC-SHA512 (clave = AuthKey en UTF-8, como el ejemplo PHP de AZUL) sobre la cadena en UTF-16LE (Unicode), hex minúsculas. */
import { createHmac, timingSafeEqual } from "node:crypto";

export function azulHmac(parts: Array<string | number | undefined | null>, authKey: string): string {
  const data = parts.map((p) => (p === undefined || p === null ? "" : String(p))).join("") + authKey;
  return createHmac("sha512", Buffer.from(authKey, "utf8")).update(Buffer.from(data, "utf16le")).digest("hex");
}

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

export function requestHash(r: PaymentPageRequest, authKey: string): string {
  return azulHmac(
    [r.MerchantId, r.MerchantName, r.MerchantType, r.CurrencyCode, r.OrderNumber, r.Amount, r.ITBIS, r.ApprovedUrl, r.DeclinedUrl, r.CancelUrl,
      r.UseCustomField1, r.CustomField1Label, r.CustomField1Value, r.UseCustomField2, r.CustomField2Label, r.CustomField2Value],
    authKey
  );
}

export type PaymentPageResponse = Record<string, string | undefined>;

export function responseHash(q: PaymentPageResponse, authKey: string): string {
  return azulHmac(
    [q.OrderNumber, q.Amount, q.AuthorizationCode, q.DateTime, q.ResponseCode, q.IsoCode, q.ResponseMessage, q.ErrorDescription, q.RRN],
    authKey
  );
}

export function verifyResponseHash(q: PaymentPageResponse, authKey: string): boolean {
  const got = (q.AuthHash ?? "").trim().toLowerCase();
  if (!/^[0-9a-f]{128}$/.test(got) || !authKey) return false;
  const want = responseHash(q, authKey);
  return timingSafeEqual(Buffer.from(got), Buffer.from(want));
}
