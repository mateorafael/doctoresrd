/**
 * Shared helpers for the Vercel functions (apps/web/api). Kept dependency-free:
 * no @vercel/node types, global fetch (Node 18+).
 */
// Minimal Node shapes so this compiles without @types/node in the web workspace.
declare const process: { env: Record<string, string | undefined>; cwd(): string };

/** Minimal request type for the web worker handlers. */
export type Req = { url?: string; method?: string; headers: Record<string, string | string[] | undefined> };
/** Minimal response type. */
export type Res = {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
};

/** API base URL. */
export const API_URL = (
  process.env.SEO_API_URL ||
  process.env.VITE_API_URL ||
  "https://api.doctoresrd.com"
).replace(/\/+$/, "");

/** First value of a header. */
export function header(req: Req, name: string): string | undefined {
  const v = req.headers[name.toLowerCase()];
  return Array.isArray(v) ? v[0] : v;
}

/** Query parameters. */
export function query(req: Req): URLSearchParams {
  const u = req.url ?? "/";
  const i = u.indexOf("?");
  return new URLSearchParams(i >= 0 ? u.slice(i + 1) : "");
}

/** GET JSON with a timeout. */
export async function fetchJson<T>(
  url: string,
  timeoutMs = 6000
): Promise<{ status: number; data?: T }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { accept: "application/json" } });
    if (!r.ok) return { status: r.status };
    return { status: r.status, data: (await r.json()) as T };
  } finally {
    clearTimeout(timer);
  }
}

let shellCache: { html: string; at: number } | null = null;

/**
 * The SPA shell (dist/app.html, written by scripts/prerender.mjs): read from the
 * function bundle when included, else fetched from this deployment's static files.
 */
export async function loadShell(req: Req): Promise<string | null> {
  if (shellCache && Date.now() - shellCache.at < 5 * 60_000) return shellCache.html;
  let html: string | null = null;
  // Cloudflare Worker (worker/index.ts) reads the shell from its static assets.
  const hook = (globalThis as { __drdLoadShell?: () => Promise<string | null> }).__drdLoadShell;
  if (hook) html = await hook().catch(() => null);
  if (!html) try {
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    for (const p of [path.join(process.cwd(), "dist", "app.html"), path.join(process.cwd(), "app.html")]) {
      try {
        html = await fs.readFile(p, "utf8");
        break;
      } catch {
        /* next */
      }
    }
  } catch {
    /* no fs */
  }
  if (!html) {
    const host = header(req, "x-forwarded-host") || header(req, "host");
    const proto = header(req, "x-forwarded-proto") || "https";
    if (host) {
      try {
        const r = await fetch(`${proto}://${host}/app.html`);
        if (r.ok) html = await r.text();
      } catch {
        /* ignore */
      }
    }
  }
  if (html) shellCache = { html, at: Date.now() };
  return html;
}

/** Last-resort document when the shell is unavailable (content + head only). */
export function bareDocument(): string {
  return `<!doctype html><html lang="es-DO"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>DoctoresRD</title></head><body><div id="root"></div></body></html>`;
}
