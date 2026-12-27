import { isHiddenSite, siteFeeds, siteRedirects, siteUrl } from "@pagestead/doc";
import type { Document } from "@pagestead/schema";
import { type DefaultTreeAdapterTypes as Dom, parse, defaultTreeAdapter as tree } from "parse5";
import { isNoindex } from "./build/sitemap.ts";
import { NOT_FOUND_PATH, type Route, resolveRoute, routesOf } from "./preview.ts";

/**
 * What a search engine and a visitor would stumble over, read from the published pages
 * themselves, so nothing is reported that does not go out.
 */
export const AUDIT_CODES = [
  "no-address",
  "hidden",
  "title-missing",
  "title-long",
  "title-twice",
  "description-missing",
  "description-long",
  "description-twice",
  "h1-missing",
  "h1-many",
  "heading-skipped",
  "alt-missing",
  "link-broken",
  "link-empty",
  "social-image",
  "no-404",
] as const;
export type AuditCode = (typeof AUDIT_CODES)[number];

export interface AuditIssue {
  code: AuditCode;
  /** `problem`: something does not work. `advice`: it would do better. */
  level: "problem" | "advice";
  /** Page record and address; missing for what concerns the whole site. */
  pageId?: string;
  path?: string;
  /** What it is about: an address, a heading, a picture. */
  detail?: string;
}

const TITLE_MAX = 65;
const DESCRIPTION_MAX = 170;
/** Pages for entries are alike; a few of them say what is wrong with all. */
const MAX_ENTRIES_OF_PAGE = 20;
const MAX_ISSUES = 500;

const attr = (element: Dom.Element, name: string) =>
  element.attrs.find((each) => each.name === name)?.value;

function* elements(node: Dom.ParentNode): Generator<Dom.Element> {
  for (const child of node.childNodes) {
    if (!tree.isElementNode(child)) continue;
    yield child;
    yield* elements(child);
  }
}

const textOf = (node: Dom.ParentNode): string =>
  node.childNodes
    .map((child) =>
      tree.isTextNode(child) ? child.value : tree.isElementNode(child) ? textOf(child) : "",
    )
    .join("")
    .replace(/\s+/g, " ")
    .trim();

function named(link: Dom.Element): boolean {
  if (attr(link, "aria-label")?.trim() || attr(link, "title")?.trim() || textOf(link)) return true;
  for (const inner of elements(link))
    if (attr(inner, "alt")?.trim() || attr(inner, "aria-label")?.trim()) return true;
  return attr(link, "aria-hidden") === "true";
}

export function auditSite(
  doc: Document,
  htmlOf: (route: Route) => string,
  /** Whether an address that is no page is answered all the same: a file, a function. */
  answered: (pathname: string) => boolean,
): AuditIssue[] {
  const issues: AuditIssue[] = [];
  const known = new Map<string, boolean>();
  const redirects = new Set(siteRedirects(doc).map(({ from }) => from));
  const feeds = new Set(siteFeeds(doc).map(({ path }) => path));
  const works = (pathname: string): boolean => {
    let found = known.get(pathname);
    if (found === undefined) {
      found =
        resolveRoute(doc, pathname).kind !== "none" ||
        redirects.has(pathname) ||
        feeds.has(pathname) ||
        ["/sitemap.xml", "/robots.txt", "/llms.txt"].includes(pathname) ||
        answered(pathname);
      known.set(pathname, found);
    }
    return found;
  };

  const site = (code: AuditCode, level: AuditIssue["level"]) => issues.push({ code, level });
  if (!siteUrl(doc)) site("no-address", "advice");
  if (isHiddenSite(doc)) site("hidden", "problem");
  if (!Object.values(doc.pages).some(({ path }) => path === NOT_FOUND_PATH))
    site("no-404", "advice");

  const titles = new Map<string, AuditIssue>();
  const descriptions = new Map<string, AuditIssue>();
  const perPage = new Map<string, number>();
  for (const route of routesOf(doc)) {
    const { path, page } = route;
    const seen = perPage.get(page.id) ?? 0;
    perPage.set(page.id, seen + 1);
    if (seen >= MAX_ENTRIES_OF_PAGE) continue;
    const add = (code: AuditCode, level: AuditIssue["level"], detail?: string): AuditIssue => {
      const issue = { code, level, pageId: page.id, path, ...(detail ? { detail } : {}) };
      if (issues.length < MAX_ISSUES) issues.push(issue);
      return issue;
    };
    const all = [...elements(parse(htmlOf(route)))];
    const meta = (name: string) =>
      all
        .find(
          (each) =>
            each.tagName === "meta" &&
            (attr(each, "name") === name || attr(each, "property") === name),
        )
        ?.attrs.find((each) => each.name === "content")
        ?.value.trim();

    if (!isNoindex(page)) {
      const heading = all.find((each) => each.tagName === "title");
      const title = heading ? textOf(heading) : "";
      const twice = (map: Map<string, AuditIssue>, text: string, code: AuditCode) => {
        const first = map.get(text);
        if (first) add(code, "advice", first.path);
        else map.set(text, { code, level: "advice", path });
      };
      if (!title) add("title-missing", "problem");
      else {
        if (title.length > TITLE_MAX) add("title-long", "advice", title);
        twice(titles, title, "title-twice");
      }
      const description = meta("description");
      if (!description) add("description-missing", "advice");
      else {
        if (description.length > DESCRIPTION_MAX) add("description-long", "advice", description);
        twice(descriptions, description, "description-twice");
      }
      if (!meta("og:image")) add("social-image", "advice");
    }

    const headings = all.filter(({ tagName }) => /^h[1-6]$/.test(tagName));
    const firsts = headings.filter(({ tagName }) => tagName === "h1");
    if (firsts.length === 0) add("h1-missing", "advice");
    if (firsts.length > 1) add("h1-many", "advice", firsts.map(textOf).join(" · ").slice(0, 200));
    let level = 0;
    for (const heading of headings) {
      const now = Number(heading.tagName[1]);
      if (level > 0 && now > level + 1) {
        add("heading-skipped", "advice", textOf(heading).slice(0, 120));
        break;
      }
      level = now;
    }

    const told = new Set<string>();
    for (const element of all) {
      if (element.tagName === "img" && attr(element, "alt") === undefined) {
        const src = attr(element, "src") ?? "";
        if (!told.has(`img ${src}`)) add("alt-missing", "problem", src.slice(0, 200));
        told.add(`img ${src}`);
      }
      if (element.tagName !== "a") continue;
      const href = attr(element, "href");
      if (href === undefined) continue;
      if (!named(element) && !told.has(`empty ${href}`)) {
        add("link-empty", "problem", href.slice(0, 200));
        told.add(`empty ${href}`);
      }
      let to: URL;
      try {
        to = new URL(href, `http://site.invalid${encodeURI(path)}`);
      } catch {
        if (!told.has(href)) add("link-broken", "problem", href.slice(0, 200));
        told.add(href);
        continue;
      }
      if (to.host !== "site.invalid" || !/^https?:$/.test(to.protocol)) continue;
      if (!told.has(href) && !works(to.pathname)) add("link-broken", "problem", href.slice(0, 200));
      told.add(href);
    }
  }
  return issues.sort((a, b) => Number(a.level === "advice") - Number(b.level === "advice"));
}

/** One line for an AI. */
export const auditLine = ({ code, level, path, detail }: AuditIssue) =>
  `${level}: ${code}${path ? ` on ${path}` : ""}${detail ? `: ${detail}` : ""}`;
