/**
 * Reading a site's content from another program: an app, a script, a second site.
 *
 * ```ts
 * import { createContent } from "@pagestead/sdk/content";
 * import type { Content } from "./content-types.ts"; // pagestead types --out content-types.ts
 *
 * const content = createContent<Content>({ url: "https://example.com" });
 * const posts = await content.list("posts");
 * ```
 *
 * Without a token it reads the collections that are open, which works wherever the site is
 * hosted. With one it asks the site's server, which also gives the others, and drafts.
 */

export interface ContentItem<Values> {
  id: string;
  slug: string;
  title: string;
  /** The path of its page on the site, when it has one. */
  url: string | null;
  /** Only when drafts were asked for. */
  status?: "draft" | "published";
  values: Values;
}

export interface ContentOptions {
  /** The address of the site. */
  url: string;
  /** A token of the site's server. Never put one in a page: anybody could read it there. */
  token?: string;
  /** Also what is not published yet. Needs a token. */
  drafts?: boolean;
  fetch?: (url: string, init?: { headers: Record<string, string> }) => Promise<Response>;
}

export interface ContentClient<Content> {
  /** Every entry, in the order the collection has. */
  list<Name extends keyof Content & string>(name: Name): Promise<ContentItem<Content[Name]>[]>;
  /** One entry by the last part of its address, or undefined. */
  entry<Name extends keyof Content & string>(
    name: Name,
    slug: string,
  ): Promise<ContentItem<Content[Name]> | undefined>;
}

export function createContent<Content = Record<string, Record<string, unknown>>>(
  options: ContentOptions,
): ContentClient<Content> {
  const { token, drafts = false } = options;
  if (drafts && !token) throw new Error("drafts can only be read with a token");
  const base = options.url.replace(/\/+$/, "");
  const get = options.fetch ?? fetch;
  const list: ContentClient<Content>["list"] = async (name) => {
    const id = encodeURIComponent(name);
    const url = token
      ? `${base}/_api/content/${id}${drafts ? "?drafts=1" : ""}`
      : `${base}/_content/${id}.json`;
    const response = await get(url, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!response.ok)
      throw new Error(`${name} cannot be read from ${base} (${response.status} at ${url})`);
    return ((await response.json()) as { entries: ContentItem<Content[typeof name]>[] }).entries;
  };
  return {
    list,
    entry: async (name, slug) => (await list(name)).find((item) => item.slug === slug),
  };
}
