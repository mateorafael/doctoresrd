/**
 * CIE-10 (Spanish, OMS/OPS) loader. The list is NOT bundled in this repository: the Spanish edition
 * of the CIE-10 (OPS Publicación Científica 544) is © OMS/OPS with no open licence (see ./data/README.md),
 * so the API reads the OPS public online tool (https://ais.paho.org/classifications/chapters/) at
 * runtime, keeps the parsed codes in memory (and in a local cache file) and never redistributes the
 * pages. Only leaf codes of 3 characters (categories without subdivisions) and 4 characters
 * (subcategories) are kept: the classification as published, no extra text.
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { isCie10Loaded, setCie10List, type Cie10Row } from "./search";

/** PAHO/WHO Spanish ICD-10 (CIE-10) chapters, the edition the Dominican Republic uses. */
export const PAHO_BASE_URL = "https://ais.paho.org/classifications/chapters/";
/** Number of CIE-10 chapters. */
export const PAHO_CHAPTERS = 22;
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const RETRY_AFTER_FAIL_MS = 5 * 60 * 1000;
const MIN_ROWS = 5000;
const FETCH_TIMEOUT_MS = 30_000;

const ENTITIES: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
/** Decodes the HTML entities used on the PAHO pages. */
function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** HTML fragment to plain text. */
function plain(fragment: string): string {
  // Inline tags can split a word ("mel</span>litus"): remove them without adding a space; <br> is a space.
  return decodeEntities(fragment.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]*>/g, ""))
    .replace(/[\u0096\u0097\u2011\u2013\u2014]/g, "-")
    .replace(/[\u0080-\u009f\u00ad\u2020\u2021]/g, "") // C1 controls / dagger marks left by the page's symbol font
    .replace(/[\s\u00a0]+/g, " ")
    .replace(/\s+([,.;:)\]])/g, "$1")
    .replace(/([([])\s+/g, "$1")
    .trim();
}

/** Removes the cross-reference the page appends to dagger/asterisk titles: "Meningitis tuberculosa (G01*)". */
function clean(title: string): string {
  let t = title.replace(/<!--.*$|-->|\/?span>/g, "").replace(/^[*\s-]+/, "").replace(/[:\s]+$/, "").trim();
  // trailing cross-references: "(G01*)", "(I41.2*, I98.1*)", "(C00-D48)", cut-off "(A18.0"
  const xref = /\s*\((?:[^()]*[A-Z]\d\d[^()]*)(?:\)|$)\s*$/;
  for (let i = 0; i < 4 && xref.test(t); i++) t = t.replace(xref, "").trim();
  return t;
}

/**
 * Parses one chapter page of the OPS online tool: `<p class=c>` = 3-character category ("A00 Cólera"),
 * `<p class=d>` = 4-character subcategory ("A00.0 Cólera debido a ..."). Returns leaf codes only
 * (flat, no dot): a category that has subcategories is not a codable leaf.
 */
export function parseChapterHtml(html: string): Cie10Row[] {
  const re = /<p(\s[^>]*)?>([\s\S]*?)(?=<\/p>|<p[\s>])/gi;
  type Cat = { code: string; title: string; subs: Cie10Row[]; sharedFourth: boolean; star: boolean };
  const cats: Cat[] = [];
  // Some blocks (E10-E14, K25-K28, O03-O06, ...) list the 4th-character subdivisions once, before the
  // categories ("[Para el cuarto carácter ver las subdivisiones antes de E10]"): ".0 Con coma", ".9 Sin mención...".
  let shared: Array<readonly [string, string]> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const cls = /class=["']?([\w-]+)/i.exec(m[1] ?? "")?.[1]?.toLowerCase() ?? "";
    const text = plain(m[2]!);
    // Shared 4th-character subdivision (".2 Con complicaciones renales"): any paragraph class.
    // The chapter table of contents ("tx" paragraphs) repeats single-code blocks: ignore it.
    const body = !/^(tx|a|b|b3|ct|cn)\d*$/.test(cls);
    const kind = /^\.\d[*]?\s/.test(text)
      ? "boldtext4"
      : body && /^[A-Za-z]\d\d\.\d[*]?\s/.test(text)
        ? "d"
        : body && /^[A-Za-z]\d\d[*]?\s+\S/.test(text)
          ? "c"
          : cls === "e"
            ? "e"
            : "";
    if (kind === "c") {
      const c = /^([A-Za-z]\d\d)([*]?)\s+(.+)$/.exec(text);
      if (c && /[A-Za-zÁ-ú]{3}/.test(clean(c[3]!))) cats.push({ code: c[1]!.toUpperCase(), title: clean(c[3]!), subs: [], sharedFourth: false, star: c[2] === "*" });
    } else if (kind === "boldtext4") {
      const sh = /^\.(\d)([*]?)\s+(.+)$/.exec(text);
      if (sh) {
        if (sh[1] === "0") shared = [];
        shared.push([sh[1]!, clean(sh[3]!)]);
      }
    } else if (kind === "d") {
      const d = /^([A-Za-z]\d\d)\.(\d)([*]?)\s+(.+)$/.exec(text);
      const cur = cats[cats.length - 1];
      if (d && cur && cur.code === d[1]!.toUpperCase() && d[3] !== "*") cur.subs.push([`${cur.code}${d[2]}`, clean(d[4]!)]);
    } else {
      const cur = cats[cats.length - 1];
      if (cur && !cur.subs.length && /cuarto car[aá]cter/i.test(text) && /subdivisiones/i.test(text)) cur.sharedFourth = true;
    }
  }
  const lower = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);
  const out: Cie10Row[] = [];
  for (const c of cats) {
    // Asterisk codes (manifestations "G01*") are never used on their own: not offered.
    if (c.star) continue;
    if (c.subs.length) out.push(...c.subs);
    else if (c.sharedFourth && shared.length) for (const [d, t] of shared) out.push([`${c.code}${d}`, `${c.title}, ${lower(t)}`]);
    else out.push([c.code, c.title]);
  }
  return out;
}

/** Downloads and parses one chapter. */
async function fetchChapter(n: number, fetchImpl: typeof fetch): Promise<Cie10Row[]> {
  const url = `${PAHO_BASE_URL}CAP${String(n).padStart(2, "0")}.html`;
  const res = await fetchImpl(url, {
    headers: { "user-agent": "DoctoresRD/1.0 (+https://www.doctoresrd.com) CIE-10 OPS reader" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`PAHO CAP${n}: HTTP ${res.status}`);
  const html = new TextDecoder("windows-1252").decode(await res.arrayBuffer());
  return parseChapterHtml(html);
}

/** Rejects an implausibly small download (keeps the bundled list instead). */
export function validateRows(rows: Cie10Row[], minRows = MIN_ROWS): Cie10Row[] {
  const seen = new Map<string, string>();
  for (const [c, t] of rows) if (/^[A-Z]\d\d[0-9]?$/.test(c) && t.length >= 3 && t.length < 400 && !seen.has(c)) seen.set(c, t);
  const out = [...seen.entries()] as Cie10Row[];
  if (out.length < minRows || !seen.has("I10") || !seen.has("J00")) throw new Error(`CIE-10 OPS: unexpected content (${out.length} codes)`);
  return out;
}

/** Downloads the full CIE-10 list from PAHO. */
export async function fetchOpsCie10(fetchImpl: typeof fetch = fetch, minRows = MIN_ROWS): Promise<Cie10Row[]> {
  const rows: Cie10Row[] = [];
  const queue = Array.from({ length: PAHO_CHAPTERS }, (_, i) => i + 1);
  const results = new Map<number, Cie10Row[]>();
  const worker = async () => {
    for (let n = queue.shift(); n !== undefined; n = queue.shift()) {
      let lastErr: unknown;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          results.set(n, await fetchChapter(n, fetchImpl));
          lastErr = null;
          break;
        } catch (e) {
          lastErr = e;
          await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
        }
      }
      if (lastErr) throw lastErr;
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  for (let n = 1; n <= PAHO_CHAPTERS; n++) rows.push(...(results.get(n) ?? []));
  return validateRows(rows, minRows);
}

/** Path of the local CIE-10 cache file. */
function cachePath(): string {
  return path.join(process.env.CIE10_CACHE_DIR?.trim() || os.tmpdir(), "doctoresrd-cie10-ops-v1.json");
}
/** Reads the cache and whether it is still fresh. */
async function readCache(): Promise<{ rows: Cie10Row[]; fresh: boolean } | null> {
  try {
    const j = JSON.parse(await fs.readFile(cachePath(), "utf8")) as { fetchedAt: number; rows: Cie10Row[] };
    return { rows: validateRows(j.rows), fresh: Date.now() - j.fetchedAt < CACHE_TTL_MS };
  } catch {
    return null;
  }
}
/** Writes the cache file. */
async function writeCache(rows: Cie10Row[]): Promise<void> {
  try {
    await fs.writeFile(cachePath(), JSON.stringify({ fetchedAt: Date.now(), rows }), "utf8");
  } catch {
    /* read-only filesystem: memory only */
  }
}

let inflight: Promise<void> | null = null;
let nextAttemptAt = 0;

/** Loads the OPS CIE-10 once (cache file, else the OPS site). Never throws; on failure the small built-in list stays. */
export function ensureCie10(): Promise<void> {
  if (isCie10Loaded()) return Promise.resolve();
  if (process.env.CIE10_REMOTE === "0" || Date.now() < nextAttemptAt) return Promise.resolve();
  inflight ??= (async () => {
    let stale: Cie10Row[] | null = null;
    try {
      const cached = await readCache();
      if (cached?.fresh) return void setCie10List(cached.rows);
      stale = cached?.rows ?? null;
      const rows = await fetchOpsCie10();
      setCie10List(rows);
      await writeCache(rows);
    } catch (e) {
      nextAttemptAt = Date.now() + RETRY_AFTER_FAIL_MS;
      if (stale) setCie10List(stale);
      console.warn(`[cie10] could not load the OPS list${stale ? " (using stale cache)" : " (using the built-in short list)"}: ${(e as Error).message}`);
    }
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

/** Wait for the list, but never block a request for long. */
export async function cie10Ready(timeoutMs = 25_000): Promise<void> {
  await Promise.race([ensureCie10(), new Promise<void>((r) => setTimeout(r, timeoutMs).unref?.())]);
}
