/**
 * Page metadata model + serializer to <head> HTML. Used by the client (useSeo),
 * the build-time prerender and the Vercel doctor-profile function.
 */
import {
  absoluteUrl,
  OG_IMAGE_HEIGHT,
  OG_IMAGE_PATH,
  OG_IMAGE_WIDTH,
  SITE_LANG,
  SITE_LOCALE,
  SITE_NAME,
} from "./site.js";

/** JSON-LD object. */
export type JsonLd = Record<string, unknown>;

/** Page meta (title, description, canonical, robots, JSON-LD). */
export type SeoMeta = {
  title: string;
  description: string;
  /** Path ("/especialidades/neurologia") or absolute URL; "" = no canonical (SPA shell). */
  canonical: string;
  /** Defaults to "index,follow". */
  robots?: string;
  ogType?: "website" | "profile" | "article";
  /** Path or absolute URL; defaults to the brand OG image. */
  image?: string;
  imageAlt?: string;
  /** geo.placename / geo.position for city & doctor pages. */
  geo?: { placename: string; lat?: number; lng?: number };
  jsonLd?: JsonLd[];
};

/** Robots value for indexable pages. */
export const INDEX_ROBOTS = "index,follow,max-image-preview:large,max-snippet:-1";
/** Robots value for non-indexable pages. */
export const NOINDEX_ROBOTS = "noindex,follow";

/** HTML-escapes text. */
export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** JSON for a <script type="application/ld+json"> block (safe against </script>). */
export function jsonForScript(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/** Truncate to ~max chars on a word boundary (meta descriptions). */
export function clip(s: string, max = 158): string {
  const t = s.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > 80 ? cut.slice(0, sp) : cut).replace(/[\s,.;:–-]+$/, "")}…`;
}

/** Ordered list of head tags as [tag, attributes, text?] triples. */
type HeadTag =
  | { tag: "title"; text: string }
  | { tag: "meta"; attrs: Record<string, string> }
  | { tag: "link"; attrs: Record<string, string> }
  | { tag: "script"; attrs: Record<string, string>; text: string };

/** Head tags for a page. */
export function headTags(meta: SeoMeta): HeadTag[] {
  const canonical = meta.canonical ? absoluteUrl(meta.canonical) : "";
  const image = absoluteUrl(meta.image ?? OG_IMAGE_PATH);
  const robots = meta.robots ?? INDEX_ROBOTS;
  const tags: HeadTag[] = [
    { tag: "title", text: meta.title },
    { tag: "meta", attrs: { name: "description", content: meta.description } },
    { tag: "meta", attrs: { name: "robots", content: robots } },
    ...(canonical
      ? [
          { tag: "link" as const, attrs: { rel: "canonical", href: canonical } },
          // Spanish (Dominican Republic) is the only indexed version; x-default points to it too.
          { tag: "link" as const, attrs: { rel: "alternate", hreflang: SITE_LANG, href: canonical } },
          { tag: "link" as const, attrs: { rel: "alternate", hreflang: "x-default", href: canonical } },
        ]
      : []),
    { tag: "meta", attrs: { property: "og:site_name", content: SITE_NAME } },
    { tag: "meta", attrs: { property: "og:locale", content: SITE_LOCALE } },
    { tag: "meta", attrs: { property: "og:type", content: meta.ogType ?? "website" } },
    { tag: "meta", attrs: { property: "og:title", content: meta.title } },
    { tag: "meta", attrs: { property: "og:description", content: meta.description } },
    ...(canonical ? [{ tag: "meta" as const, attrs: { property: "og:url", content: canonical } }] : []),
    { tag: "meta", attrs: { property: "og:image", content: image } },
    { tag: "meta", attrs: { property: "og:image:alt", content: meta.imageAlt ?? SITE_NAME } },
  ];
  if (!meta.image) {
    tags.push(
      { tag: "meta", attrs: { property: "og:image:width", content: String(OG_IMAGE_WIDTH) } },
      { tag: "meta", attrs: { property: "og:image:height", content: String(OG_IMAGE_HEIGHT) } }
    );
  }
  tags.push(
    { tag: "meta", attrs: { name: "twitter:card", content: meta.image ? "summary" : "summary_large_image" } },
    { tag: "meta", attrs: { name: "twitter:title", content: meta.title } },
    { tag: "meta", attrs: { name: "twitter:description", content: meta.description } },
    { tag: "meta", attrs: { name: "twitter:image", content: image } },
    { tag: "meta", attrs: { name: "geo.region", content: "DO" } },
    { tag: "meta", attrs: { name: "geo.placename", content: meta.geo?.placename ?? "República Dominicana" } }
  );
  if (meta.geo?.lat != null && meta.geo?.lng != null) {
    const pos = `${meta.geo.lat.toFixed(4)};${meta.geo.lng.toFixed(4)}`;
    tags.push(
      { tag: "meta", attrs: { name: "geo.position", content: pos } },
      { tag: "meta", attrs: { name: "ICBM", content: pos.replace(";", ", ") } }
    );
  }
  for (const block of meta.jsonLd ?? []) {
    tags.push({ tag: "script", attrs: { type: "application/ld+json" }, text: jsonForScript(block) });
  }
  return tags;
}

/** Serialize for the static HTML head. Each tag carries data-seo so the client can replace it. */
export function renderHeadHtml(meta: SeoMeta): string {
  return headTags(meta)
    .map((t) => {
      if (t.tag === "title") return `<title>${escapeHtml(t.text)}</title>`;
      const attrs = Object.entries(t.attrs)
        .map(([k, v]) => ` ${k}="${escapeHtml(v)}"`)
        .join("");
      if (t.tag === "script") return `<script data-seo${attrs}>${t.text}</script>`;
      return `<${t.tag} data-seo${attrs}>`;
    })
    .join("\n    ");
}

/** Remove the template's default <title> and any data-seo tags, then insert the page head. */
export function injectHead(templateHtml: string, meta: SeoMeta): string {
  const cleaned = templateHtml
    .replace(/<title>[\s\S]*?<\/title>\s*/i, "")
    .replace(/<(meta|link)\b[^>]*\bdata-seo\b[^>]*>\s*/gi, "")
    .replace(/<script\b[^>]*\bdata-seo\b[^>]*>[\s\S]*?<\/script>\s*/gi, "");
  return cleaned.replace(/<\/head>/i, `    ${renderHeadHtml(meta)}\n  </head>`);
}

/** Put prerendered markup inside <div id="root"></div>. */
export function injectRoot(templateHtml: string, bodyHtml: string): string {
  return templateHtml.replace(/<div id="root"><\/div>/, `<div id="root">${bodyHtml}</div>`);
}

/** Embed page data for the client as a non-executable JSON block (allowed by the CSP). */
export function seoDataScript(path: string, data: unknown): string {
  return `<script type="application/json" id="seo-data">${jsonForScript({ path, data })}</script>`;
}
