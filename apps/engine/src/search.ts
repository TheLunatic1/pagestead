import type { Document } from "@pagestead/schema";
import { type DefaultTreeAdapterTypes, defaultTreeAdapter, parse } from "parse5";
import { isNoindex } from "./build/sitemap.ts";
import { attr, clone, detach, type Element, elements, setAttr, setText } from "./finish.ts";
import { type Route, routesOf } from "./preview.ts";

/**
 * Search in the site itself. A page shows results where it has
 *
 *   data-search-results           its first element is the design of one result
 *     data-result="link|title|text"
 *   data-search-empty             only there when nothing was found
 *
 * The server fills it in without a script, from `?q=`. A static copy has no server, so there
 * the same is done in the browser, by a small script over a list the build writes.
 */

const RESULTS = "data-search-results";
const EMPTY = "data-search-empty";
const RESULT = "data-result";

export const isSearchPage = (html: string): boolean => html.includes(` ${RESULTS}`);

export const INDEX_FILE = "search.json";
export const SCRIPT_FILE = "search.js";

export interface SearchPage {
  url: string;
  title: string;
  text: string;
  /** The language it is in. A search finds pages in the language of the page it is on. */
  lang?: string;
}

export type SearchResult = SearchPage;

/**
 * Finds pages by words. Also sent to browsers as text, so it may use nothing from outside.
 * Every word has to be there, or begin a word that is. The title counts most.
 */
export function createSearch() {
  const fold = (text: string) =>
    text
      .normalize("NFD")
      .replace(/\p{M}+/gu, "")
      .toLowerCase();
  const wordsOf = (text: string) => fold(text).match(/[\p{L}\p{N}]+/gu) ?? [];

  const score = (words: string[], asked: string) => {
    let sum = 0;
    for (const word of words)
      if (word === asked) sum += 3;
      else if (word.startsWith(asked)) sum += 1;
    return sum;
  };

  /** The part of the text where the words are. */
  const excerpt = (text: string, asked: string[]) => {
    const size = 170;
    if (text.length <= size) return text;
    const plain = fold(text);
    // Folding can change the length; then the place is only about right, which is enough.
    const found = asked.map((word) => plain.indexOf(word)).filter((at) => at >= 0);
    let start = Math.max(0, Math.min(...(found.length > 0 ? found : [0])) - 50);
    if (start > 0) start = text.indexOf(" ", start) + 1;
    const cut = text.slice(start, start + size);
    const end = start + size < text.length ? cut.lastIndexOf(" ") : cut.length;
    return `${start > 0 ? "… " : ""}${cut.slice(0, end > 0 ? end : cut.length)}${start + size < text.length ? " …" : ""}`;
  };

  return function search(
    pages: { url: string; title: string; text: string }[],
    query: string,
    most = 30,
  ) {
    const asked = [...new Set(wordsOf(query.slice(0, 200)))].slice(0, 8);
    if (asked.length === 0) return [];
    const found = [];
    for (const page of pages) {
      const title = wordsOf(page.title);
      const body = wordsOf(page.text);
      let total = 0;
      for (const word of asked) {
        const points = score(title, word) * 10 + Math.min(score(body, word), 12);
        if (points === 0) {
          total = 0;
          break;
        }
        total += points;
      }
      if (total > 0) found.push({ page, total });
    }
    return found
      .sort((a, b) => b.total - a.total || (a.page.url < b.page.url ? -1 : 1))
      .slice(0, most)
      .map(({ page }) => ({
        url: page.url,
        title: page.title,
        text: excerpt(page.text, asked),
      }));
  };
}

const search = createSearch();
export const searchPages = (pages: SearchPage[], query: string): SearchResult[] =>
  search(pages, query);

const SILENT = new Set(["script", "style", "template", "noscript", "nav", "svg", "select"]);
/** What a browser of a static copy has to load; a server reads everything. */
const STATIC_TEXT = 6000;

function textOf(node: DefaultTreeAdapterTypes.ParentNode, out: string[]): void {
  for (const child of node.childNodes) {
    if (child.nodeName === "#text") out.push((child as DefaultTreeAdapterTypes.TextNode).value);
    else if ("tagName" in child && !SILENT.has(child.tagName)) {
      textOf(child, out);
      out.push(" ");
    }
  }
}

function read(url: string, html: string): SearchPage {
  const page = parse(html);
  let title = "";
  let main: Element | undefined;
  let body: Element | undefined;
  for (const element of elements(page)) {
    if (element.tagName === "title" && !title) {
      const out: string[] = [];
      textOf(element, out);
      title = out.join("").trim();
    }
    if (element.tagName === "main") main ??= element;
    if (element.tagName === "body") body ??= element;
  }
  const out: string[] = [];
  const lang = [...elements(page)].find(({ tagName }) => tagName === "html");
  const root = main ?? body;
  if (root) textOf(root, out);
  return {
    url,
    title: title || url,
    text: out.join("").replace(/\s+/g, " ").trim(),
    lang: lang && attr(lang, "lang"),
  };
}

/** Every page visitors can find. Not those for members, nor what search engines may not list. */
export function searchIndex(
  routes: readonly Route[],
  render: (route: Route) => string,
): SearchPage[] {
  return routes
    .filter(({ page }) => !isNoindex(page))
    .map((route) => ({ url: encodeURI(route.path), html: render(route) }))
    .filter(({ html }) => !isSearchPage(html))
    .map(({ url, html }) => read(url, html));
}

const indexes = new WeakMap<Document, SearchPage[]>();

/** The same, read once for as long as the document stays as it is. */
export function indexOf(doc: Document, render: (route: Route) => string): SearchPage[] {
  let index = indexes.get(doc);
  if (!index) {
    index = searchIndex(routesOf(doc), render);
    indexes.set(doc, index);
  }
  return index;
}

export function finishSearch(
  page: DefaultTreeAdapterTypes.Document,
  query: string,
  find: (query: string) => SearchResult[],
): void {
  const asked = query.trim() !== "";
  const results = asked ? find(query) : [];
  for (const element of elements(page)) {
    if (element.tagName === "input" && asked && attr(element, "name") === "q")
      setAttr(element, "value", query);
    if (attr(element, EMPTY) !== undefined && (!asked || results.length > 0)) detach(element);
    if (attr(element, RESULTS) === undefined) continue;
    const design = element.childNodes.find((node): node is Element => "tagName" in node);
    for (const child of [...element.childNodes]) detach(child);
    setAttr(element, RESULTS, undefined);
    if (!design) continue;
    for (const result of results) {
      const copy = clone(design);
      fill(copy, result);
      for (const inner of elements(copy)) fill(inner, result);
      defaultTreeAdapter.appendChild(element, copy);
    }
  }
}

function fill(element: Element, result: SearchResult): void {
  const part = attr(element, RESULT);
  if (element.tagName === "a" && (part !== undefined || attr(element, "href") === "#"))
    setAttr(element, "href", result.url);
  if (part === "title" || part === "text") setText(element, result[part]);
  setAttr(element, RESULT, undefined);
}

/** Runs in the browser of a static copy. Sent as text: nothing from outside. */
function searchInBrowser(find: ReturnType<typeof createSearch>, file: string) {
  const query = new URLSearchParams(location.search).get("q") ?? "";
  const lists = [...document.querySelectorAll("[data-search-results]")];
  const designs = lists.map((list) => list.firstElementChild);
  const empty = [...document.querySelectorAll<HTMLElement>("[data-search-empty]")];
  for (const list of lists) list.replaceChildren();
  for (const each of empty) each.hidden = true;
  if (!query.trim()) return;
  for (const input of document.querySelectorAll<HTMLInputElement>('input[name="q"]'))
    input.value = query;
  void fetch(file)
    .then((answer) => answer.json())
    .then((pages: { url: string; title: string; text: string; lang?: string }[]) => {
      const { lang } = document.documentElement;
      const results = find(
        pages.filter((page) => page.lang === lang),
        query,
      );
      for (const each of empty) each.hidden = results.length > 0;
      lists.forEach((list, i) => {
        for (const result of results) {
          const copy = designs[i]?.cloneNode(true);
          if (!copy) return;
          const node = copy as HTMLElement;
          node.removeAttribute("id");
          for (const part of [node, ...node.querySelectorAll<HTMLElement>("*")]) {
            const what = part.getAttribute("data-result");
            if (part.tagName === "A" && (what !== null || part.getAttribute("href") === "#"))
              part.setAttribute("href", result.url);
            if (what === "title" || what === "text") part.textContent = result[what];
          }
          list.append(node);
        }
      });
    });
}

/** What a static build writes for its search page. */
export function staticSearch(index: SearchPage[]): Map<string, string> {
  const pages = index.map((page) => ({ ...page, text: page.text.slice(0, STATIC_TEXT) }));
  return new Map([
    [INDEX_FILE, JSON.stringify(pages)],
    [
      SCRIPT_FILE,
      `(${searchInBrowser.toString()})((${createSearch.toString()})(), "/${INDEX_FILE}");\n`,
    ],
  ]);
}

export const withSearchScript = (html: string): string =>
  html.replace("</body>", `<script src="/${SCRIPT_FILE}" defer></script></body>`);
