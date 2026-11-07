/** Server-only key; raw tokens never appear in identifiers, logs or responses. */
import { createHash } from "node:crypto";
export const TOKEN_DELETE_PREFIX = "token-delete:";
export const tokenDeletionKey = (id: string, token: string) => `${TOKEN_DELETE_PREFIX}${id}:${createHash("sha256").update(token).digest("hex")}`;
