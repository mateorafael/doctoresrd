/**
 * DoctoresRD web on Cloudflare Workers Free (static assets + the 4 former Vercel functions).
 * vercel.json stays the single source of routing truth: headers, redirects, then static
 * files, then rewrites (Vercel's order). Static asset requests are free and unmetered.
 */
import { match } from "path-to-regexp";
import vercel from "../vercel.json";
import doctor from "../api/doctor";
import gone from "../api/gone";
import notFound from "../api/not-found";
import sitemapDoctores from "../api/sitemap-doctores";
import type { Req, Res } from "../api/_lib";

type Env = { ASSETS: Fetcher; SITE_HOST?: string };
type Cond = { type: string; key?: string; value?: string };
type Rule = { source: string; destination?: string; has?: Cond[]; missing?: Cond[]; statusCode?: number; permanent?: boolean; headers?: { key: string; value: string }[] };

const FUNCTIONS: Record<string, (req: Req, res: Res) => unknown> = {
  "/api/doctor": doctor,
  "/api/gone": gone,
  "/api/not-found": notFound,
  "/api/sitemap-doctores": sitemapDoctores,
};

const APEX = "doctoresrd.com";

const matchers = new Map<string, ReturnType<typeof match>>();
/** Matches a vercel.json route pattern and returns its params. */
function matchPath(source: string, path: string): Record<string, string> | null {
  let m = matchers.get(source);
  if (!m) matchers.set(source, (m = match(source, { decode: decodeURIComponent })));
  const r = m(path);
  if (!r) return null;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(r.params)) out[k] = Array.isArray(v) ? v.join("/") : String(v ?? "");
  return out;
}
let siteHost = "";
/** On *.workers.dev (before DNS) host rules see SITE_HOST, the hostname this copy will serve. */
function hostOf(req: Request): string {
  const h = new URL(req.url).hostname;
  return siteHost && h.endsWith(".workers.dev") ? siteHost : h;
}
/** Whether a rule's has/missing conditions hold. */
function condOk(rule: Rule, req: Request): boolean {
  const test = (c: Cond) => {
    const v = c.type === "host" ? hostOf(req) : c.type === "header" ? req.headers.get(c.key ?? "") : null;
    return v != null && (c.value === undefined || new RegExp(`^(?:${c.value})$`).test(v));
  };
  return (rule.has ?? []).every(test) && !(rule.missing ?? []).some(test);
}
/** Fills params into a destination. */
function fill(dest: string, params: Record<string, string>): string {
  return dest.replace(/:([A-Za-z_]\w*)/g, (s, k) => (k in params ? encodeURIComponent(params[k]).replace(/%2F/g, "/") : s));
}
/** First matching rule. */
function first(rules: Rule[] | undefined, req: Request, path: string): [Rule, Record<string, string>] | null {
  for (const r of rules ?? []) {
    const p = matchPath(r.source, path);
    if (p && condOk(r, req)) return [r, p];
  }
  return null;
}

/** Runs an api/* handler with a Node-like req/res. */
async function runFunction(fn: (req: Req, res: Res) => unknown, req: Request, target: URL): Promise<Response> {
  const headers: Record<string, string> = {};
  req.headers.forEach((v, k) => (headers[k] = v));
  headers["x-forwarded-host"] = new URL(req.url).host;
  headers["x-forwarded-proto"] = "https";
  let status = 200;
  let body = "";
  const out = new Headers();
  const res: Res = {
    get statusCode() { return status; },
    set statusCode(v: number) { status = v; },
    setHeader: (k, v) => out.set(k, v),
    end: (b?: string) => { body = b ?? ""; },
  };
  await fn({ url: target.pathname + target.search, method: req.method, headers }, res);
  return new Response(req.method === "HEAD" || body === "" ? null : body, { status, headers: out });
}

/** Static asset, if one exists. */
async function asset(env: Env, req: Request, path: string): Promise<Response | null> {
  const u = new URL(req.url);
  const get = (pathname: string) => {
    const t = new URL(u);
    t.pathname = pathname;
    t.search = "";
    return env.ASSETS.fetch(new Request(t, { method: req.method === "HEAD" ? "HEAD" : "GET", headers: req.headers }));
  };
  const r = await get(path.endsWith("/") ? path + "index.html" : path);
  if (r.status !== 404) return r;
  // Vercel served <dir>/index.html for the clean URL "/<dir>" (no trailing slash).
  // With html_handling "none" the assets binding does not, so prerendered pages such as
  // /terminos, /precios or /clinicas fell through to the noindex SPA shell. Mirror Vercel.
  const last = path.slice(path.lastIndexOf("/") + 1);
  if (path !== "/" && !path.endsWith("/") && !last.includes(".")) {
    const idx = await get(path + "/index.html");
    if (idx.status !== 404) return idx;
  }
  return null;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    siteHost = env.SITE_HOST ?? "";
    const url = new URL(request.url);
    const path = url.pathname;
    // Apex → www, 308 with path and query (what Vercel's domain redirect does today).
    if (url.hostname === APEX) return new Response(null, { status: 308, headers: { location: `https://www.${APEX}${path}${url.search}` } });
    (globalThis as { __drdLoadShell?: () => Promise<string | null> }).__drdLoadShell = async () => {
      const r = await asset(env, request, "/app.html");
      return r ? r.text() : null;
    };
    const extra = new Headers();
    for (const h of (vercel.headers as Rule[]) ?? []) if (matchPath(h.source, path) && condOk(h, request)) for (const kv of h.headers ?? []) extra.set(kv.key, kv.value);

    let res: Response | null = null;
    const red = first(vercel.redirects as Rule[], request, path);
    if (red) {
      // Like Vercel: plain-text body, and config headers are not added to redirects.
      const dest = fill(red[0].destination!, red[1]);
      return new Response("Redirecting...\n", { status: red[0].statusCode ?? (red[0].permanent === false ? 307 : 308), headers: { location: dest + (dest.includes("?") ? "" : url.search), "content-type": "text/plain" } });
    }
    let fromFunction = false;
    if (!path.startsWith("/api/")) res = await asset(env, request, path);
    if (!res) {
      const rw = first(vercel.rewrites as Rule[], request, path);
      if (rw) {
        const dest = new URL(fill(rw[0].destination!, rw[1]), url);
        for (const [k, v] of url.searchParams) if (!dest.searchParams.has(k)) dest.searchParams.set(k, v);
        const fn = FUNCTIONS[dest.pathname];
        fromFunction = !!fn;
        res = fn ? await runFunction(fn, request, dest) : await asset(env, request, dest.pathname);
      }
    }
    if (!res && FUNCTIONS[path]) {
      fromFunction = true;
      res = await runFunction(FUNCTIONS[path], request, url);
    }
    res ??= new Response("Not found", { status: 404 });
    if ([...extra.keys()].length) {
      res = new Response(res.body, res);
      // Vercel: config headers override static files, but a function's own header wins.
      extra.forEach((v, k) => {
        if (!fromFunction || !res!.headers.has(k)) res!.headers.set(k, v);
      });
    }
    return res;
  },
} satisfies ExportedHandler<Env>;
