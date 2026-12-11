/**
 * Texts for calendar connection results.
 */
import type { DictKey } from "../i18n/dict";

/**
 * Map `?calendar=error&reason=…` (set by GET /auth/google/callback) to a
 * user-facing message key, so doctors see why the connection failed instead
 * of a generic error.
 */
export function calendarErrorKey(reason: string | null | undefined): DictKey {
  switch ((reason ?? "").trim()) {
    case "access_denied":
      return "calendarErrAccessDenied";
    case "invalid_state":
    case "missing_params":
      return "calendarErrInvalidState";
    case "scope_denied":
      return "calendarErrScopeDenied";
    case "no_refresh_token":
      return "calendarErrNoRefreshToken";
    case "exchange_failed":
      return "calendarErrExchange";
    case "not_configured":
      return "calendarNotConfigured";
    default:
      return "calendarErrGeneric";
  }
}
