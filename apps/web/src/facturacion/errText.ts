/**
 * User-facing text of an error.
 */
import { ApiError } from "../api/client";
/** Error message, or a generic one. */
export const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : "Ocurrió un error.");
