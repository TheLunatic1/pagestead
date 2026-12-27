import {
  entryPath,
  pageAccess,
  queryEntries,
  siteVersions,
  slugAt,
  versionFor,
} from "@pagestead/doc";
import { renderPageToHtml } from "@pagestead/renderer";
import type { Document, Entry, Page } from "@pagestead/schema";
import { completePage } from "./complete.ts";
import type { PublishKit } from "./components/index.ts";
import { type Encoded, encodedBody } from "./http.ts";
import { type ImageSet, NO_IMAGES } from "./images.ts";

/** Where a missing page is designed, if the site has one. */
export const NOT_FOUND_PATH = "/404";

const FALLBACK_404 = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/><title>Page not found</title><style>body{font:16px/1.5 system-ui,sans-serif;margin:15vh auto;max-width:32rem;padding:0 1.5rem;color:#222}h1{font-size:1.5rem}</style></head><body><h1>Page not found</h1><p>There is no page at this address.</p></body></html>
`;

/** A route with a parameter (`/blog/[slug]`) is a page for each entry of a collection. */
export function isDynamic(path: string): boolean {
  return /[[\]*]/.test(path);
}

export type Resolved =
  /** `doc` is the site in the language of the address. */
  | { kind: "page"; doc: Document; page: Page; entry?: Entry }
  | { kind: "redirect"; location: string }
  | { kind: "none" };

/**
 * Which page a URL path names. URLs are clean: `/about`, never `/about/` or
 * `/about/index.html`; those redirect so every page has one address.
 */
export function resolveRoute(site: Document, pathname: string): Resolved {
  let path: string;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    return { kind: "none" };
  }
  if (!path.startsWith("/") || path.includes("\0")) return { kind: "none" };
  if (path.length > 1 && path.endsWith("/")) {
    // Collapsing every trailing slash also keeps "//evil.example" from becoming a
    // redirect to another site.
    const trimmed = pathname.replace(/\/+$/, "");
    return {
      kind: "redirect",
      location: trimmed.startsWith("//") || trimmed === "" ? "/" : trimmed,
    };
  }
  const doc = versionFor(site, path);
  if (path === NOT_FOUND_PATH) return { kind: "none" };
  for (const page of Object.values(doc.pages))
    if (page.path === path && !isDynamic(page.path)) return { kind: "page", doc, page };
  for (const page of Object.values(doc.pages)) {
    if (page.collectionId === undefined) continue;
    const slug = slugAt(page, path);
    if (slug === undefined) continue;
    const entry = Object.values(doc.entries ?? {}).find(
      (candidate) => candidate.slug === slug && candidate.collectionId === page.collectionId,
    );
    if (entry?.status === "published") return { kind: "page", doc, page, entry };
  }
  return { kind: "none" };
}

// Documents are immutable values, and so are the components a kit stands for and a set of
// images, so a rendered page stays right for as long as all three live; the cache empties
// itself when one is replaced.
const rendered = new WeakMap<
  Document,
  WeakMap<object, WeakMap<ImageSet, Map<string, RenderedPage>>>
>();
const NO_COMPONENTS = {};
const MAX_KEPT = 500;

/** The tags of the code components on a page that `kit` can render, sorted. */
export function componentTags(doc: Document, pageId: string, kit: PublishKit): string[] {
  const tags = new Set<string>();
  for (const node of Object.values(doc.nodes))
    if (
      node.pageId === pageId &&
      node.kind === "code-component" &&
      node.tag !== undefined &&
      Object.hasOwn(kit.components, node.tag)
    )
      tags.add(node.tag);
  return [...tags].sort();
}

/** A rendered page with its HTML as text and as a body ready to send. */
export interface RenderedPage extends Encoded {
  readonly html: string;
}

const FALLBACK_RENDERED: RenderedPage = { html: FALLBACK_404, ...encodedBody(FALLBACK_404) };

/**
 * The published HTML of a page: what the build writes and what the server sends.
 *
 * With `kit`, code components are rendered on the server and marked up as islands, and
 * a page that contains one gets the script that hydrates them. A page without any gets
 * no script at all.
 */
export function renderPage(
  doc: Document,
  pageId: string,
  kit?: PublishKit,
  entryId?: string,
  images: ImageSet = NO_IMAGES,
): string {
  return renderedPage(doc, pageId, kit, entryId, images).html;
}

/**
 * `renderPage`, with the response body and its validator. Rendering happens on the first
 * request after the document or the components changed; the result is keyed by those
 * objects and the site's images, so a change of any is all the invalidation there is.
 */
export function renderedPage(
  doc: Document,
  pageId: string,
  kit?: PublishKit,
  entryId?: string,
  images: ImageSet = NO_IMAGES,
): RenderedPage {
  let kits = rendered.get(doc);
  if (!kits) {
    kits = new WeakMap();
    rendered.set(doc, kits);
  }
  let sets = kits.get(kit ?? NO_COMPONENTS);
  if (!sets) {
    sets = new WeakMap();
    kits.set(kit ?? NO_COMPONENTS, sets);
  }
  let pages = sets.get(images);
  if (!pages) {
    pages = new Map();
    sets.set(images, pages);
  }
  // Neither kind of id holds a space.
  const key = entryId === undefined ? pageId : `${pageId} ${entryId}`;
  let page = pages.get(key);
  if (page === undefined) {
    const tags = kit ? componentTags(doc, pageId, kit) : [];
    const drawn =
      kit && tags.length > 0
        ? renderPageToHtml(doc, pageId, {
            mode: "publish",
            entryId,
            images,
            components: kit.components,
            head: kit.assets(tags).head,
            onComponentError: kit.onError,
          })
        : renderPageToHtml(doc, pageId, { mode: "publish", entryId, images });
    const html = completePage(
      doc,
      doc.pages[pageId]!,
      entryId === undefined ? undefined : doc.entries?.[entryId],
      drawn,
    );
    page = { html, ...encodedBody(html) };
    // A site can have thousands of entries; the oldest page makes room.
    if (pages.size >= MAX_KEPT) pages.delete(pages.keys().next().value!);
    pages.set(key, page);
  }
  return page;
}

export function notFoundPage(doc: Document): Page | undefined {
  return Object.values(doc.pages).find((candidate) => candidate.path === NOT_FOUND_PATH);
}

export function renderNotFound(doc: Document, kit?: PublishKit, images?: ImageSet): string {
  return renderedNotFound(doc, kit, images).html;
}

export function renderedNotFound(doc: Document, kit?: PublishKit, images?: ImageSet): RenderedPage {
  const page = notFoundPage(doc);
  return page ? renderedPage(doc, page.id, kit, undefined, images) : FALLBACK_RENDERED;
}

/** Paths of the pages with a parameter that no collection fills, sorted: nothing shows them. */
export function dynamicPages(doc: Document): string[] {
  return Object.values(doc.pages)
    .filter((page) => isDynamic(page.path) && page.collectionId === undefined)
    .map((page) => page.path)
    .sort();
}

/** One address of the published site: a page, or a page showing one entry. */
export interface Route {
  path: string;
  /** The site in the language of the address. */
  doc: Document;
  page: Page;
  entry?: Entry;
}

/** Every address a build writes out and the sitemap lists, in every language of the site. */
export const publishableRoutes = (doc: Document): Route[] => siteVersions(doc).flatMap(routesOf);

/**
 * Every address a build has for one language, in path order. A page designed
 * at an address keeps it: an entry with the same one is not reachable, here or on a server.
 * Pages for members are not among them: only the server can tell who asks.
 */
export function routesOf(doc: Document): Route[] {
  const routes = new Map<string, Route>();
  for (const page of publishablePages(doc).filter((page) => !pageAccess(page)))
    routes.set(page.path, { path: page.path, doc, page });
  for (const page of Object.values(doc.pages)) {
    if (page.collectionId === undefined || !isDynamic(page.path) || pageAccess(page)) continue;
    for (const entry of queryEntries(doc, page.collectionId)) {
      const path = entryPath(page.path, entry.slug);
      if (path !== NOT_FOUND_PATH && !routes.has(path))
        routes.set(path, { path, doc, page, entry });
    }
  }
  return [...routes.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

function publishablePages(doc: Document): Page[] {
  return Object.values(doc.pages).filter(
    (page) => !isDynamic(page.path) && page.path !== NOT_FOUND_PATH,
  );
}
