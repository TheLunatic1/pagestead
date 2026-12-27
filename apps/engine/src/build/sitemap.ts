import { pageAccess } from "@pagestead/doc";
import type { Page } from "@pagestead/schema";

/** `sitemap.xml` and `robots.txt`, the same text whether a build writes them or the server sends them. */

function xml(text: string): string {
  return text.replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** "https://example.com/" -> "https://example.com"; undefined stays undefined. */
export function siteBase(siteUrl: string | undefined): string | undefined {
  return siteUrl?.replace(/\/+$/, "") || undefined;
}

/**
 * True for a page whose settings keep it out of search engines (`meta.robots` with
 * "noindex"), or that is for members. Such a page is still published; it is only left out
 * of what tells others about it.
 */
export function isNoindex(page: { meta: Page["meta"] }): boolean {
  if (pageAccess(page)) return true;
  const robots = page.meta.robots;
  return typeof robots === "string" && /(^|[\s,])(noindex|none)([\s,]|$)/i.test(robots);
}

/** `paths` are page routes ("/", "/about"); without `base` they are listed as they are. */
export function sitemapXml(paths: readonly string[], base: string | undefined): string {
  const urls = paths.map(
    (path) => `  <url><loc>${xml(encodeURI(`${base ?? ""}${path}`))}</loc></url>\n`,
  );
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("")}</urlset>\n`;
}

export function robotsTxt(base: string | undefined): string {
  return `User-agent: *\nAllow: /\n${base ? `Sitemap: ${base}/sitemap.xml\n` : ""}`;
}
