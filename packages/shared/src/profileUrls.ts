/**
 * Doctor profile links (sitio web, publicaciones, Instagram): doctors can type
 * "miclinica.com", "www.miclinica.com", "@usuario" or a full http(s) URL and we
 * store one canonical, clickable URL.
 *
 * Canonical source: packages/shared/src/profileUrls.ts
 * Web mirror:       apps/web/src/utils/profileUrls.ts (byte-identical copy;
 *                   a web test fails if the two drift apart).
 *
 * Rules:
 *  - trim; empty → undefined (clears the field).
 *  - no scheme → prepend "https://"; an explicit http:// or https:// is kept.
 *  - bare domain without "www." ("miclinica.com", "miclinica.com.do") → add "www.";
 *    subdomains ("blog.miclinica.com") and short/social hosts that don't use www
 *    (x.com, wa.me, linktr.ee, orcid.org…) are left alone.
 *  - Instagram: "@usuario" / "usuario" / any instagram.com link →
 *    "https://www.instagram.com/usuario".
 *  - obviously invalid (spaces, no dot in the host, other schemes) → INVALID_URL.
 *
 * Pure TypeScript, no imports: keep it that way so the mirror stays trivial.
 */

export type ProfileUrlField = "websiteUrl" | "publicationsUrl" | "instagramUrl";

/** Every free-text link field in the doctor profile editor. */
export const PROFILE_URL_FIELDS: readonly ProfileUrlField[] = ["websiteUrl", "publicationsUrl", "instagramUrl"];

/** Link kind. */
export type ProfileUrlKind = "website" | "instagram";

/** Link error. */
export type ProfileUrlErrorCode = "INVALID_URL";

/** Normalization result. */
export type NormalizeProfileUrlResult =
  | { ok: true; value: string | undefined }
  | { ok: false; code: ProfileUrlErrorCode };

/** Max link length. */
export const PROFILE_URL_MAX_LENGTH = 2048;

/** Kind of a link field. */
export function profileUrlKind(field: ProfileUrlField): ProfileUrlKind {
  return field === "instagramUrl" ? "instagram" : "website";
}

/**
 * Second-level labels used under country-code TLDs ("com.do", "gob.do", "co.uk"):
 * "miclinica.com.do" is still a bare domain, so it gets "www." too.
 */
const CC_SECOND_LEVEL = [
  "com", "net", "org", "edu", "gov", "gob", "mil", "int", "info", "biz",
  "co", "ac", "or", "ne", "go", "web", "nom", "art", "sld", "med",
];

/** Hosts that live without "www." (short links, social apps, identifiers). */
const NO_WWW_HOSTS = [
  "x.com", "t.co", "t.me", "wa.me", "wa.link", "m.me", "fb.me", "ig.me",
  "youtu.be", "linktr.ee", "lnkd.in", "bit.ly", "goo.gl", "g.co", "tinyurl.com",
  "orcid.org", "doi.org", "github.com", "medium.com", "bsky.app", "threads.net",
  "calendly.com",
];

const INSTAGRAM_HOSTS = ["instagram.com", "www.instagram.com", "m.instagram.com", "instagr.am", "www.instagr.am"];

const INSTAGRAM_BASE = "https://www.instagram.com";

/** Instagram usernames: letters, digits, "." and "_", up to 30 chars. */
const INSTAGRAM_USER_RE = /^[A-Za-z0-9._]{1,30}$/;

const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD_RE = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

/** Invalid result. */
function invalid(): NormalizeProfileUrlResult {
  return { ok: false, code: "INVALID_URL" };
}

/** Valid public hostname. */
function isValidHostname(host: string): boolean {
  if (host.length > 253) return false;
  const labels = host.split(".");
  if (labels.length < 2) return false;
  if (!labels.every((l) => LABEL_RE.test(l))) return false;
  return TLD_RE.test(labels[labels.length - 1]);
}

/**
 * True for a registrable domain with no subdomain: "miclinica.com",
 * "clinica.do", "miclinica.com.do", "miclinica.co.uk".
 */
export function isBareDomain(host: string): boolean {
  const labels = host.toLowerCase().split(".");
  if (labels.length === 2) return true;
  if (labels.length === 3) {
    const [, second, tld] = labels;
    return tld.length === 2 && CC_SECOND_LEVEL.includes(second);
  }
  return false;
}

/** Adds www. to bare two-label domains. */
function shouldAddWww(host: string): boolean {
  if (host.startsWith("www.")) return false;
  if (NO_WWW_HOSTS.includes(host)) return false;
  return isBareDomain(host);
}

/** Removes trailing slashes. */
function stripTrailingSlashes(path: string): string {
  return path.replace(/\/+$/, "");
}

/** Instagram URL from a username. */
function instagramFromUser(user: string): NormalizeProfileUrlResult {
  if (!INSTAGRAM_USER_RE.test(user) || user.startsWith(".") || user.endsWith(".")) return invalid();
  return { ok: true, value: `${INSTAGRAM_BASE}/${user}` };
}

/**
 * Normalize one profile link. `kind: "instagram"` also accepts a bare
 * username ("@usuario" or "usuario").
 */
export function normalizeProfileUrl(raw: unknown, kind: ProfileUrlKind = "website"): NormalizeProfileUrlResult {
  if (raw === undefined || raw === null) return { ok: true, value: undefined };
  if (typeof raw !== "string") return invalid();
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: undefined };
  if (trimmed.length > PROFILE_URL_MAX_LENGTH) return invalid();
  if (/\s/.test(trimmed)) return invalid();

  if (kind === "instagram") {
    if (trimmed.startsWith("@")) return instagramFromUser(trimmed.slice(1));
    const looksLikeLink = trimmed.includes("/") || /instagr(?:\.am|am\.com)/i.test(trimmed);
    if (!looksLikeLink) return instagramFromUser(trimmed);
  }

  let candidate = trimmed.replace(/^\/\//, "");
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(candidate);
  if (scheme) {
    const s = scheme[1].toLowerCase();
    if (s !== "http" && s !== "https") return invalid();
  } else {
    // "mailto:x", "javascript:…", "tel:…" have no "//" but are schemes too.
    if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(candidate)) return invalid();
    candidate = `https://${candidate}`;
  }

  let u: URL;
  try {
    u = new URL(candidate);
  } catch {
    return invalid();
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return invalid();
  if (u.username || u.password) return invalid();
  let host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (!isValidHostname(host)) return invalid();

  if (INSTAGRAM_HOSTS.includes(host)) {
    const path = stripTrailingSlashes(u.pathname);
    if (!path) return kind === "instagram" ? invalid() : { ok: true, value: INSTAGRAM_BASE };
    return { ok: true, value: `${INSTAGRAM_BASE}${path}` };
  }

  if (shouldAddWww(host)) host = `www.${host}`;
  const port = u.port ? `:${u.port}` : "";
  // Drop the lone "/" of a bare host ("https://www.miclinica.com"), keep it before ?query/#hash.
  const path = u.pathname === "/" && !u.search && !u.hash ? "" : u.pathname;
  return { ok: true, value: `${u.protocol}//${host}${port}${path}${u.search}${u.hash}` };
}

/** Normalize the value of one profile link field (Instagram accepts usernames). */
export function normalizeProfileUrlField(field: ProfileUrlField, raw: unknown): NormalizeProfileUrlResult {
  return normalizeProfileUrl(raw, profileUrlKind(field));
}

/** Clickable href for the public profile, or null when empty / unusable. */
export function profileLinkHref(raw: unknown, kind: ProfileUrlKind = "website"): string | null {
  const r = normalizeProfileUrl(raw, kind);
  return r.ok && r.value ? r.value : null;
}

/**
 * Text shown inside an editor input that already has a fixed "https://"
 * prefix: the URL without "https://" (http:// links keep their scheme).
 * Instagram profile links read back as "@usuario".
 */
export function profileUrlInputText(url: string | undefined | null, kind: ProfileUrlKind = "website"): string {
  if (!url) return "";
  const text = String(url).trim();
  if (kind === "instagram") {
    const m = /^https?:\/\/(?:www\.)?instagram\.com\/([A-Za-z0-9._]{1,30})\/?$/i.exec(text);
    if (m) return `@${m[1]}`;
  }
  return text.replace(/^https:\/\//i, "");
}

/** True when the doctor typed their own scheme, so a fixed "https://" prefix would be misleading. */
export function hasExplicitScheme(text: string | undefined | null): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(String(text ?? "").trim());
}
