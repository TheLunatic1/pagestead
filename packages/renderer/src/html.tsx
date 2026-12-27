import { compileSheets } from "@pagestead/css";
import {
  entryData,
  entryPath,
  FORMS_PATH,
  formsUrl,
  getRecord,
  isHiddenSite,
  languageLinks,
  siteFeeds,
  siteForms,
  siteUrl,
} from "@pagestead/doc";
import type { Document, Entry, Page } from "@pagestead/schema";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { resolveProps } from "./attrs.ts";
import { interpolate, type RenderMode } from "./expr.ts";
import { pageImages } from "./images.ts";
import { pageLang } from "./lang.ts";
import {
  domProps,
  RenderContext,
  type RenderContextValue,
  type RenderOptions,
  renderChildren,
} from "./render.tsx";
import { createDocStore } from "./store.ts";
import { RUNTIME_CSS } from "./tags.ts";

const META_NAME = /^[A-Za-z0-9_:.-]+$/;

/** Page meta that is a `<link>` on the published page, not a `<meta>`. */
const CANONICAL = "canonical";
/** Key of `Page.meta` with markup the page adds to its <head>, verbatim. */
const PAGE_HEAD = "cms:head";
/** Key of the site's settings with the address of its icon. */
const FAVICON = "favicon";

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;

/**
 * What the page and site settings add to <head> beyond plain meta tags: the canonical
 * address, the site icon, the site's feeds, and the large card social networks need to
 * show the page's image.
 */
function settingTags(
  doc: Document,
  page: Page,
  mode: RenderMode,
  entry: Entry | undefined,
): ReactNode[] {
  const out: ReactNode[] = [];
  const canonical = text(page.meta[CANONICAL]);
  if (canonical) out.push(<link key="canonical" rel="canonical" href={canonical} />);
  if (mode === "publish")
    for (const { path, collection } of siteFeeds(doc))
      out.push(
        <link
          key={path}
          rel="alternate"
          type="application/rss+xml"
          title={collection.name}
          href={path}
        />,
      );
  if (text(page.meta["og:image"]) && page.meta["twitter:card"] === undefined)
    out.push(<meta key="twitter:card" name="twitter:card" content="summary_large_image" />);
  const settings = doc.site.site?.settings;
  const base = siteUrl(doc);
  // Search engines only take full addresses here, and only from pages they may list.
  if (
    mode === "publish" &&
    base &&
    page.path !== "/404" &&
    !/noindex/i.test(text(page.meta.robots) ?? "")
  ) {
    const links = languageLinks(doc, page, entry);
    for (const { code, path } of links)
      out.push(
        <link key={code} rel="alternate" hrefLang={code} href={encodeURI(`${base}${path}`)} />,
      );
    if (links[0])
      out.push(
        <link
          key="x-default"
          rel="alternate"
          hrefLang="x-default"
          href={encodeURI(`${base}${links[0].path}`)}
        />,
      );
  }
  const icon = settings && Object.hasOwn(settings, FAVICON) ? text(settings[FAVICON]) : undefined;
  if (icon) out.push(<link key="icon" rel="icon" href={icon} />);
  return out;
}

function metaTags(meta: Document["pages"][string]["meta"]): ReactNode[] {
  const out: ReactNode[] = [];
  for (const name of Object.keys(meta).sort()) {
    const value = meta[name];
    // "cms:" keys are the site format's own (custom CSS, head markup), not page metadata.
    if (name === "lang" || name === CANONICAL || name.startsWith("cms:") || !META_NAME.test(name))
      continue;
    if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean")
      continue;
    // Open Graph style keys ("og:title") are `property`; everything else is `name`.
    const key = name.includes(":") && !name.startsWith("twitter:") ? "property" : "name";
    out.push(createElement("meta", { key: name, [key]: name, content: String(value) }));
  }
  return out;
}

/**
 * A page made for entries, as the page of one: `{entry.title}` in its title and its meta
 * tags reads that entry. Not in `cms:` keys, which hold code, where braces are code.
 */
function filled(page: Page, data: Record<string, unknown> | undefined, mode: RenderMode): Page {
  const meta: Page["meta"] = {};
  for (const [name, value] of Object.entries(page.meta)) {
    if (typeof value !== "string" || name.startsWith("cms:")) meta[name] = value;
    else {
      const text = interpolate(value, data, mode).trim();
      // A tag that would be empty for this entry is left out, not published empty.
      if (text !== "" || value === "") meta[name] = text;
    }
  }
  return { ...page, title: interpolate(page.title, data, mode), meta };
}

/** Where the site's own forms are sent: to the site, or to the server a static copy names. */
function formActions(doc: Document): ReadonlyMap<string, string> | undefined {
  const forms = siteForms(doc);
  if (forms.length === 0) return undefined;
  const base = formsUrl(doc);
  return new Map(forms.map(({ id }) => [id, `${base}${FORMS_PATH}${encodeURIComponent(id)}`]));
}

/**
 * What a published page says about itself that follows from the site rather than from its
 * own settings. With the site's address known, the page names its one address and gives
 * social networks the full address of its image, which is all they accept.
 */
function published(doc: Document, page: Page, entry: Entry | undefined): Page {
  const meta: Page["meta"] = { ...page.meta };
  if (isHiddenSite(doc)) meta.robots = "noindex";
  const base = siteUrl(doc);
  // The page for missing addresses has none of its own.
  const path = entry ? entryPath(page.path, entry.slug) : page.path;
  if (base && page.path !== "/404" && !/[[\]]/.test(path)) {
    meta[CANONICAL] = text(meta[CANONICAL]) ?? encodeURI(`${base}${path}`);
    const image = text(meta["og:image"]);
    if (image && /^\/(?!\/)/.test(image)) meta["og:image"] = `${base}${image}`;
  }
  return { ...page, meta };
}

/**
 * Full HTML document: doctype, head (title, meta, viewport, inlined compiled CSS),
 * body. The CSS is one <style> for the generated rules up to each block of custom CSS,
 * and one for each such block, so custom CSS behaves like a file of its own. Used by the static build and the server.
 *
 * The page root node becomes the real <body>: its attributes, classes and selector
 * hook are written on the body tag, and its children are the body's content.
 * `options.head` is trusted markup placed at the end of <head> as-is, after the page's
 * own head markup (`meta["cms:head"]`), which is published the same way.
 *
 * The whole document is one React render, so React puts what belongs in <head>
 * there itself: <title>, <meta> and <link> nodes found in the page, and the image
 * preloads it adds for images that are not lazy.
 *
 * Each code component is rendered on its own, so one that throws costs only itself:
 * a card in canvas mode, nothing in publish mode. In publish mode a component is
 * marked up as an island for `hydrateIslands`.
 */
export function renderPageToHtml(
  doc: Document,
  pageId: string,
  options: RenderOptions & { head?: string },
): string {
  const designed = doc.pages[pageId];
  if (!designed) throw new Error(`page ${pageId} does not exist`);
  const { mode } = options;
  const lang = pageLang(designed, doc);
  const entry = options.entryId === undefined ? undefined : getRecord(doc.entries, options.entryId);
  const data = entry ? { ...options.data, entry: entryData(doc, entry, lang) } : options.data;
  const own = entry ? filled(designed, data, mode) : designed;
  const page = mode === "publish" ? published(doc, own, entry) : own;
  const store = createDocStore(doc);
  const forms = mode === "publish" ? formActions(doc) : undefined;
  const images =
    mode === "publish" && options.images ? pageImages(doc, pageId, options.images) : undefined;
  const ctx: RenderContextValue = {
    forms,
    images,
    store,
    mode,
    components: options.components ?? {},
    data,
    entryId: entry?.id,
    lang,
    // Islands are hydrated later, which needs React's text separators; canvas markup is not.
    renderIsolated: mode === "publish" ? renderToString : renderToStaticMarkup,
    onComponentError: options.onComponentError,
  };

  const root = store.getSnapshot(page.rootNodeId);
  const bodyProps = root
    ? domProps(ctx, root, "body", resolveProps(root.node, mode, data)).props
    : {};
  const sheets = compileSheets(doc, {
    mode,
    pageId,
    minify: mode === "publish",
    preamble: RUNTIME_CSS,
  });
  // The page's own head markup ships as written. The canvas leaves it out: it is the
  // person's code (scripts, embeds), and the page being edited is not the place to run it.
  const ownHead = page.meta[PAGE_HEAD];
  const pageHead = mode === "publish" && typeof ownHead === "string" ? ownHead : "";
  // Raw head markup cannot go through React. A marker no document can predict holds
  // its place and is swapped out afterwards, so the output itself stays deterministic.
  const marker = `cms-head-${crypto.randomUUID()}`;

  const html = renderToStaticMarkup(
    <RenderContext.Provider value={ctx}>
      <html lang={lang}>
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>{page.title}</title>
          {metaTags(page.meta)}
          {settingTags(doc, page, mode, entry)}
          {sheets.map((css, i) => (
            <style
              // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list, rendered once
              key={i}
              // biome-ignore lint/security/noDangerouslySetInnerHtml: compiled CSS, contained by @pagestead/css
              dangerouslySetInnerHTML={{ __html: css.replace(/<\/(?=style)/gi, "<\\/") }}
            />
          ))}
          <template data-cms-head={marker} />
        </head>
        {createElement("body", bodyProps, renderChildren(root?.childIds ?? []))}
      </html>
    </RenderContext.Provider>,
  );
  const document = html.replace(
    `<template data-cms-head="${marker}"></template>`,
    () => `${pageHead}${options.head ?? ""}`,
  );
  return `${document.startsWith("<!DOCTYPE") ? "" : "<!DOCTYPE html>"}${document}\n`;
}
