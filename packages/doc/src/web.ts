import type { Collection, Document, Entry, Field, JsonValue, Page } from "@pagestead/schema";
import { getRecord } from "./apply.ts";
import { entryPage, entryPath, entryTitle, fieldOf, queryEntries } from "./content.ts";
import { pageAccess } from "./members.ts";

/**
 * How a site presents itself to the web around it: its address, where old addresses lead,
 * its feeds, and whether search engines may list it. All of it is site settings, which a
 * hand-edited file can fill with anything, so every reader here drops what it cannot use.
 */

/** Keys of `site.settings`. */
export const SITE_URL_SETTING = "siteUrl";
export const REDIRECTS_SETTING = "redirects";
export const HIDDEN_SETTING = "hideFromSearch";

const setting = (doc: Pick<Document, "site">, key: string): JsonValue | undefined =>
  getRecord(doc.site.site?.settings ?? {}, key);

/** "https://example.com/" as the site is called everywhere: no slash, query or fragment. */
export function cleanSiteUrl(text: string): string | undefined {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return undefined;
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) return undefined;
  // A site is served from the root of its address; a path would make every link wrong.
  return url.pathname === "/" && !url.search && !url.hash ? url.origin : undefined;
}

/** The public address of the site, when somebody has said what it is. */
export function siteUrl(doc: Pick<Document, "site">): string | undefined {
  const value = setting(doc, SITE_URL_SETTING);
  return typeof value === "string" ? cleanSiteUrl(value) : undefined;
}

/** True while the whole site asks search engines to stay away: before launch, say. */
export function isHiddenSite(doc: Pick<Document, "site">): boolean {
  return setting(doc, HIDDEN_SETTING) === true;
}

// ---- Redirects -------------------------------------------------------------------

export interface Redirect {
  /** A path of the site. Ending in "/*" it stands for everything below. */
  from: string;
  /** A path of the site or a web address. A "*" at its end is what the "*" of `from` was. */
  to: string;
  /** Sent as "for now": browsers and search engines keep the old address. */
  temporary?: boolean;
}

const MAX_LENGTH = 1000;

// Spaces and control characters would end the line or the header a redirect is written in.
const hasBlank = (text: string) =>
  [...text].some((char) => char.charCodeAt(0) <= 0x20 || char.charCodeAt(0) === 0x7f);

/** Why a redirect cannot be used, or undefined when it can. */
export function redirectProblem({ from, to }: Redirect): string | undefined {
  if (from.length > MAX_LENGTH || to.length > MAX_LENGTH) return "the address is too long";
  if (!from.startsWith("/") || from.startsWith("//")) return "the old address starts with /";
  if (from.startsWith("/_")) return "addresses starting with /_ are reserved";
  if (hasBlank(from) || hasBlank(to)) return "an address has no spaces";
  if (/[?#\\]/.test(from)) return "the old address cannot contain ?, # or \\";
  const wild = from.endsWith("/*");
  if ((wild ? from.slice(0, -1) : from).includes("*")) return "* can only stand at the end, as /*";
  if (from.length > 1 && from.endsWith("/")) return "the old address does not end with /";
  const local = /^\/(?![/\\])/.test(to);
  if (!local) {
    let url: URL;
    try {
      url = new URL(to);
    } catch {
      return "the new address is a path starting with / or a full web address";
    }
    if (!/^https?:$/.test(url.protocol)) return "the new address is a path or a web address";
  }
  const star = to.indexOf("*");
  if (star >= 0 && (!wild || star !== to.length - 1 || !to.endsWith("/*")))
    return "the new address can end in /* only when the old one does";
  if (from === to) return "both addresses are the same";
  // "/a/*" to "/a/b/*" would lead to itself for ever.
  if (wild && local && `${to}/`.startsWith(from.slice(0, -1)))
    return "the new address is itself below the old one";
  return undefined;
}

/** The site's redirects, in the order they are tried. */
export function siteRedirects(doc: Pick<Document, "site">): Redirect[] {
  const value = setting(doc, REDIRECTS_SETTING);
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.flatMap((item): Redirect[] => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) return [];
    const { from, to, temporary } = item;
    if (typeof from !== "string" || typeof to !== "string") return [];
    const redirect: Redirect = { from, to, ...(temporary === true ? { temporary } : {}) };
    if (redirectProblem(redirect) !== undefined || seen.has(from)) return [];
    seen.add(from);
    return [redirect];
  });
}

/**
 * Where a decoded path leads, if a redirect covers it. An exact address goes before a
 * pattern, and a longer pattern before a shorter one, whatever order they were added in.
 */
export function redirectFor(
  redirects: readonly Redirect[],
  path: string,
): { to: string; temporary: boolean } | undefined {
  let best: Redirect | undefined;
  for (const redirect of redirects) {
    if (redirect.from === path) return { to: redirect.to, temporary: redirect.temporary === true };
    if (
      redirect.from.endsWith("/*") &&
      path.startsWith(redirect.from.slice(0, -1)) &&
      redirect.from.length > (best?.from.length ?? 0)
    )
      best = redirect;
  }
  if (!best) return undefined;
  const rest = path.slice(best.from.length - 1);
  // The rest is what a visitor typed; encoded, it can only ever be a path.
  const encoded = rest.split("/").map(encodeURIComponent).join("/");
  // "/*" to "/*" with a rest of "/evil.example" must not become "//evil.example".
  const to = best.to.endsWith("*")
    ? `${best.to.slice(0, -1)}${encoded.replace(/^\/+/, "")}`
    : best.to;
  return { to, temporary: best.temporary === true };
}

/**
 * The redirects after the thing at `from` moved to `to`. What led to the old address now
 * leads straight to the new one, and nothing leads away from an address in use again.
 */
export function movedRedirects(
  redirects: readonly Redirect[],
  from: string,
  to: string,
): Redirect[] {
  const kept = redirects
    .filter((redirect) => redirect.from !== from && redirect.from !== to)
    .map((redirect) => (redirect.to === from ? { ...redirect, to } : redirect));
  return [...kept, { from, to }].filter((redirect) => redirectProblem(redirect) === undefined);
}

/**
 * The address of a page as a redirect names it: "/blog/[slug]" is "/blog/*". Undefined for
 * a page whose parameter is not the last part, which a redirect cannot follow.
 */
export function redirectPath(path: string): string | undefined {
  const plain = path.replace(/\/\[[^\]/]+\]$/, "/*");
  return /[[\]]/.test(plain) ? undefined : plain;
}

// ---- Feeds -----------------------------------------------------------------------

export interface Feed {
  /** "/blog/rss.xml" */
  path: string;
  collection: Collection;
  page: Page;
  /** The field that says when an entry was made. */
  date: Field;
}

const isDate = (field: Field | undefined): field is Field =>
  field?.type === "date" || field?.type === "datetime";

/**
 * The site's feeds: one for every collection whose entries have pages and a date, beside
 * those pages. Nothing to set up, and nothing in them that is not on the site already.
 */
export function siteFeeds(doc: Document): Feed[] {
  const feeds = new Map<string, Feed>();
  for (const id of Object.keys(doc.collections ?? {}).sort()) {
    const collection = getRecord(doc.collections, id)!;
    const page = entryPage(doc, id);
    const sorted = fieldOf(collection, (collection.sort ?? "").replace(/^-/, ""));
    const date = isDate(sorted) ? sorted : collection.fields.find(isDate);
    if (!page || !date || pageAccess(page)) continue;
    const path = `${page.path.slice(0, page.path.indexOf("[")).replace(/[^/]*$/, "")}rss.xml`;
    if (!feeds.has(path)) feeds.set(path, { path, collection, page, date });
  }
  return [...feeds.values()];
}

/** The text that introduces an entry: a field called so, else its first longer text. */
function summary(collection: Collection, entry: Entry): string {
  const field =
    ["summary", "excerpt", "description", "intro"]
      .map((name) => fieldOf(collection, name))
      .find((candidate) => candidate?.type === "text" || candidate?.type === "longtext") ??
    collection.fields.find((candidate) => candidate.type === "longtext");
  const value = field && getRecord(entry.values, field.name);
  return typeof value === "string" ? value : "";
}

const NAMED = { "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" } as const;

/** Text for XML: escaped, and without the characters XML 1.0 cannot hold at all. */
export function xmlText(text: string): string {
  return (
    text
      // biome-ignore lint/suspicious/noControlCharactersInRegex: these are the ones to remove
      .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, "")
      .replace(/[<>&"']/g, (char) => NAMED[char as keyof typeof NAMED])
  );
}

const FEED_LENGTH = 50;

/** A feed as RSS 2.0. `base` is the site's address: a feed is read away from the site. */
export function feedXml(doc: Document, feed: Feed, base: string): string {
  const { collection, page, date } = feed;
  const siteName = doc.site.site?.name || new URL(base).host;
  const home = feed.path.replace(/\/rss\.xml$/, "");
  const listed = Object.values(doc.pages).some((candidate) => candidate.path === home);
  const items = queryEntries(doc, collection.id, { sort: `-${date.name}`, limit: FEED_LENGTH });
  const lines = items.map((entry) => {
    const url = xmlText(encodeURI(`${base}${entryPath(page.path, entry.slug)}`));
    const when = new Date(String(getRecord(entry.values, date.name) ?? ""));
    const about = summary(collection, entry);
    return [
      "    <item>",
      `      <title>${xmlText(entryTitle(doc, entry))}</title>`,
      `      <link>${url}</link>`,
      `      <guid isPermaLink="true">${url}</guid>`,
      ...(Number.isNaN(when.getTime()) ? [] : [`      <pubDate>${when.toUTCString()}</pubDate>`]),
      ...(about ? [`      <description>${xmlText(about)}</description>`] : []),
      "    </item>\n",
    ].join("\n");
  });
  const title = `${siteName}: ${collection.name}`;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    `    <title>${xmlText(title)}</title>`,
    `    <link>${xmlText(encodeURI(`${base}${listed ? home : "/"}`))}</link>`,
    `    <description>${xmlText(title)}</description>`,
    `    <atom:link href="${xmlText(encodeURI(`${base}${feed.path}`))}" rel="self" type="application/rss+xml"/>`,
    `${lines.join("")}  </channel>`,
    "</rss>\n",
  ].join("\n");
}

/** Settings key: the branch of the site's repo that holds the finished site, for static hosts. */
export const STATIC_BRANCH_SETTING = "staticBranch";
const BRANCH = /^(?!.*(?:\.\.|\/\/|\.lock$|\/$|\.$))[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/;

export function staticBranch(doc: Pick<Document, "site">): string | undefined {
  const value = getRecord(doc.site.site?.settings ?? {}, STATIC_BRANCH_SETTING);
  return typeof value === "string" && staticBranchName(value) ? value : undefined;
}

export const staticBranchName = (name: string): boolean => BRANCH.test(name);
