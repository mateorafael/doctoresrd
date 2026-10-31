import { ApiError } from "../api/client";
export const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : "Ocurrió un error.");
