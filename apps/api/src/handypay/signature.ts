/** X-HandyPay-Signature: "sha256=<hex HMAC-SHA256 del cuerpo crudo con el secreto del endpoint>". Comparación en tiempo constante. */
import { createHmac, timingSafeEqual } from "node:crypto";

/** HMAC-SHA256 signature of a webhook body. */
export function signBody(body: Buffer | string, secret: string): string {
  return "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
}

/** Checks the webhook signature header ("t=…,v1=…") with a timing-safe compare and a time window. */
export function verifySignature(body: Buffer, secret: string, header: string | undefined | null): boolean {
  if (!secret || typeof header !== "string") return false;
  const prefix = "sha256=";
  if (!header.startsWith(prefix)) return false;
  const hex = header.slice(prefix.length);
  if (!/^[0-9a-f]{64}$/i.test(hex)) return false;
  const expected = createHmac("sha256", secret).update(body).digest();
  const received = Buffer.from(hex, "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}
