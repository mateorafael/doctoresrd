/**
 * Message for admin login errors.
 */
import type { DictKey } from "../i18n/dict";

/**
 * Message for a failed admin login typed in the /doctor portal (no "@" in the
 * username): a lockout (429) keeps the API's message; anything else is
 * "wrong admin username or password" — never the doctor "unknown email" text.
 */
export function adminLoginErrorMessage(err: { status: number; message: string }, t: (k: DictKey) => string): string {
  if (err.status === 429 && err.message) return err.message;
  return t("adminLoginInvalid");
}
