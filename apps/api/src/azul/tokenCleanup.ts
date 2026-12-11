/** Server-only key; raw tokens never appear in identifiers, logs or responses. */
import { createHash } from "node:crypto";
/** Prefix of the keys that queue card-token deletions. */
export const TOKEN_DELETE_PREFIX = "token-delete:";
/** Queue key for one token deletion (the token itself is only stored hashed). */
export const tokenDeletionKey = (id: string, token: string) => `${TOKEN_DELETE_PREFIX}${id}:${createHash("sha256").update(token).digest("hex")}`;
