/**
 * Head management without a dependency:
 *  - on the server (prerender) the page's SeoMeta is captured in SeoServerContext;
 *  - in the browser the <head> tags marked data-seo are replaced on every page change.
 * Also exposes the page data embedded by the prerender (<script id="seo-data">).
 */
import { createContext, useContext, useEffect, useMemo, type ReactNode } from "react";
import { headTags, type SeoMeta } from "./meta";

/** SEO state collected during server render. */
export type SeoServerState = {
  meta?: SeoMeta;
  /** Data the page rendered with (embedded into the HTML for the client's first render). */
  data?: unknown;
};

const SeoServerContext = createContext<SeoServerState | null>(null);

/** Provides the SEO state on the server. */
export function SeoServerProvider({ state, children }: { state: SeoServerState; children: ReactNode }) {
  return <SeoServerContext.Provider value={state}>{children}</SeoServerContext.Provider>;
}

/** Updates the document head. */
function applyHead(meta: SeoMeta, doc: Document = document): void {
  doc.querySelectorAll("[data-seo]").forEach((el) => el.remove());
  for (const t of headTags(meta)) {
    if (t.tag === "title") {
      doc.title = t.text;
      continue;
    }
    const el = doc.createElement(t.tag);
    el.setAttribute("data-seo", "");
    for (const [k, v] of Object.entries(t.attrs)) el.setAttribute(k, v);
    if (t.tag === "script") el.textContent = t.text;
    doc.head.appendChild(el);
  }
}

/** Set the page's title/meta/canonical/JSON-LD. Pass null while data is loading. */
export function useSeo(meta: SeoMeta | null): void {
  const server = useContext(SeoServerContext);
  if (server && meta) server.meta = meta;
  const key = meta ? JSON.stringify(meta) : "";
  useEffect(() => {
    if (meta) applyHead(meta);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

let embedded: { path: string; data: unknown } | null | undefined;

/** Data embedded by the prerender. */
function readEmbedded(): { path: string; data: unknown } | null {
  if (embedded !== undefined) return embedded;
  embedded = null;
  try {
    const el = typeof document !== "undefined" ? document.getElementById("seo-data") : null;
    if (el?.textContent) embedded = JSON.parse(el.textContent);
  } catch {
    embedded = null;
  }
  return embedded ?? null;
}

/**
 * Data the page was prerendered with: on the server, what the prerender passed in;
 * in the browser, the embedded JSON when it belongs to the current path.
 */
export function useInitialSeoData<T>(path: string): T | undefined {
  const server = useContext(SeoServerContext);
  return useMemo(() => {
    if (server) return server.data as T | undefined;
    const e = readEmbedded();
    return e && e.path === path ? (e.data as T) : undefined;
  }, [server, path]);
}
