import { type Document, isId, PAGE_CUSTOM_CSS, SITE_ID } from "@pagestead/schema";
import { parse, walk } from "css-tree";
import { type CssMode, nodeSelector } from "./selector.ts";

/**
 * Custom CSS
 * ----------
 * CSS the model does not hold as declarations: the site's two blocks (after the
 * tokens, after the classes) and one per page (after that page's local rules). It
 * ships as written. Three things are done to it, none of which changes what a valid
 * sheet means:
 *
 * - `</style` gets a backslash, so the text cannot close the element it is inlined in.
 * - `[data-n="id"]` becomes the publish hook when publishing, because published markup
 *   carries no `data-n`. Both have the same specificity. This applies to the site's
 *   blocks as well as a page's: a site rule may name a node, and it must keep matching.
 * - Text that stops halfway (an open block, comment or string) is closed, so that
 *   whatever follows it in a joined sheet is not swallowed.
 */

interface NodeRef {
  id: string;
  start: number;
  end: number;
}

/** Every `[data-n="id"]` selector in the text, found by a CSS parser, in source order. */
function nodeRefs(css: string): NodeRef[] {
  if (!css.includes("data-n")) return [];
  const refs: NodeRef[] = [];
  // The parser recovers from anything; what it cannot read stays as raw text and is skipped.
  const ast = parse(css, { positions: true, parseValue: false, parseCustomProperty: false });
  walk(ast, (node) => {
    if (node.type !== "AttributeSelector" || node.name.name !== "data-n") return;
    if (node.matcher !== "=" || !node.value || node.flags || !node.loc) return;
    const id = node.value.type === "String" ? node.value.value : node.value.name;
    const { start, end } = node.loc;
    if (isId(id) && css[start.offset] === "[" && css[end.offset - 1] === "]")
      refs.push({ id, start: start.offset, end: end.offset });
  });
  return refs.sort((a, b) => a.start - b.start);
}

function publishSelectors(css: string): string {
  let out = "";
  let at = 0;
  for (const ref of nodeRefs(css)) {
    if (ref.start < at) continue;
    out += css.slice(at, ref.start) + nodeSelector(ref.id, "publish").selector;
    at = ref.end;
  }
  return out + css.slice(at);
}

const CLOSER: Record<string, string> = { "{": "}", "(": ")", "[": "]" };

/**
 * What to append so the text is a whole sheet on its own terms: nothing left open,
 * and no half-written rule waiting for a block. Follows CSS tokenization closely
 * enough for text a person would write; the published page and the canvas do not
 * depend on it, since both give each block its own <style> element.
 */
function closing(css: string): string {
  const open: string[] = [];
  // Whether top-level text since the last finished rule is still waiting for its block.
  let pending = false;
  let i = 0;
  const n = css.length;
  while (i < n) {
    const ch = css[i]!;
    if (ch === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      if (end < 0) return `*/${finish(open, pending)}`;
      i = end + 2;
      continue;
    }
    if (ch === " " || ch === "\n" || ch === "\t" || ch === "\r" || ch === "\f") {
      i++;
      continue;
    }
    if (open.length === 0) pending = true;
    if (ch === "\\") {
      // A backslash at the very end would escape the first character of what follows.
      if (i + 1 >= n) return `\n${finish(open, pending)}`;
      i += 2;
    } else if (ch === '"' || ch === "'") {
      i++;
      while (i < n && css[i] !== ch && css[i] !== "\n") i += css[i] === "\\" ? 2 : 1;
      if (i > n) return `\n${ch}${finish(open, pending)}`;
      if (i === n) return `${ch}${finish(open, pending)}`;
      i++;
    } else if (/^url\(\s*[^"'\s]/i.test(css.slice(i, i + 64)) && !/[\w-]/.test(css[i - 1] ?? "")) {
      // An unquoted url runs to its parenthesis whatever is inside.
      i += 4;
      while (i < n && css[i] !== ")") i += css[i] === "\\" ? 2 : 1;
      if (i >= n) return `${i > n ? "\n" : ""})${finish(open, pending)}`;
      i++;
    } else {
      if (ch === "{" || ch === "(" || ch === "[") open.push(ch);
      else if (open.length > 0 && CLOSER[open[open.length - 1]!] === ch) {
        open.pop();
        if (open.length === 0 && ch === "}") pending = false;
      } else if (ch === ";" && open.length === 0 && /^\s*@/.test(statement(css, i)))
        pending = false;
      i++;
    }
  }
  return finish(open, pending);
}

/** The top-level text of the statement that the semicolon at `end` would finish. */
function statement(css: string, end: number): string {
  const from = Math.max(css.lastIndexOf("}", end - 1), css.lastIndexOf(";", end - 1)) + 1;
  return css.slice(from, end).replace(/\/\*[\s\S]*?\*\//g, "");
}

function finish(open: readonly string[], pending: boolean): string {
  let out = "";
  for (let i = open.length - 1; i >= 0; i--) out += CLOSER[open[i]!];
  // An empty block ends a half-written rule; where nothing is waiting it is a rule
  // with no selector, which every browser drops.
  return open[0] === "{" || !pending ? out : `${out}{}`;
}

const cache = new Map<string, string>();
const CACHE_LIMIT = 64;

function prepared(css: string, rewrite: boolean): string {
  const key = (rewrite ? "p" : "c") + css;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  let out = rewrite ? publishSelectors(css) : css;
  out = out.replace(/<\/(?=style)/gi, "<\\/");
  out += closing(out);
  if (out !== "" && !out.endsWith("\n")) out += "\n";
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  cache.set(key, out);
  return out;
}

function pageCss(doc: Document, pageId: string): string {
  const page = Object.hasOwn(doc.pages, pageId) ? doc.pages[pageId] : undefined;
  const css = page && Object.hasOwn(page.meta, PAGE_CUSTOM_CSS) ? page.meta[PAGE_CUSTOM_CSS] : "";
  return typeof css === "string" ? css : "";
}

export type CustomCssPart = "tokens" | "classes" | { pageId: string };

/** One block of custom CSS as it is put in a sheet; "" when there is none. */
export function compileCustom(doc: Document, part: CustomCssPart, mode: CssMode): string {
  if (typeof part === "string") {
    const site = Object.hasOwn(doc.site, SITE_ID) ? doc.site[SITE_ID] : undefined;
    return prepared(site?.customCss[part] ?? "", mode === "publish");
  }
  return prepared(pageCss(doc, part.pageId), mode === "publish");
}

const refCache = new WeakMap<object, Set<string>>();
const siteRefCache = new WeakMap<object, Set<string>>();

function siteCssNodeIds(doc: Document): ReadonlySet<string> {
  const site = Object.hasOwn(doc.site, SITE_ID) ? doc.site[SITE_ID] : undefined;
  if (!site) return new Set();
  let ids = siteRefCache.get(site);
  if (!ids) {
    const css = `${site.customCss.tokens ?? ""}\n${site.customCss.classes ?? ""}`;
    ids = new Set(nodeRefs(css).map((ref) => ref.id));
    siteRefCache.set(site, ids);
  }
  return ids;
}

/**
 * Ids of the nodes that custom CSS (the page's or the site's) selects with
 * `[data-n="id"]`. The renderer
 * gives these the publish hook even when they have no local style of their own.
 */
export function customCssNodeIds(doc: Document, pageId: string): ReadonlySet<string> {
  const page = Object.hasOwn(doc.pages, pageId) ? doc.pages[pageId] : undefined;
  if (!page) return new Set();
  // `apply` keeps an untouched record identical, so the record is a sound cache key.
  let ids = refCache.get(page);
  if (!ids) {
    ids = new Set(nodeRefs(pageCss(doc, pageId)).map((ref) => ref.id));
    refCache.set(page, ids);
  }
  const fromSite = siteCssNodeIds(doc);
  return fromSite.size === 0 ? ids : new Set([...ids, ...fromSite]);
}
