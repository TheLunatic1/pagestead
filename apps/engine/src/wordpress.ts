import { slugify } from "@pagestead/commands";
import {
  collectionOf,
  entryPage,
  entryPath,
  markdown,
  REDIRECTS_SETTING,
  redirectProblem,
  siteRedirects,
} from "@pagestead/doc";
import { token } from "@pagestead/library";
import { importHtml, insertImported, runAtomic } from "@pagestead/mcp";
import type { Entry } from "@pagestead/schema";
import { type DefaultTreeAdapterTypes as Dom, parseFragment } from "parse5";
import type { EnginePrincipal } from "./auth.ts";
import { fetchOutside } from "./fetch-outside.ts";
import { MAX_MEDIA_BYTES, storeUploadedImage } from "./media.ts";
import { htmlToMarkdown } from "./page-markdown.ts";
import type { Site } from "./site.ts";
import {
  readWordPress,
  shownHtml,
  WordPressError,
  type WordPressFile,
  type WordPressItem,
} from "./wordpress-file.ts";

/** What of a file is taken over, and what is not: told before and after. */
export interface WordPressView {
  title: string;
  posts: number;
  drafts: number;
  pages: number;
  images: number;
  /** Things that stay behind, by what WordPress calls them. */
  left: Record<string, number>;
}

export interface WordPressReport {
  posts: number;
  pages: number;
  images: number;
  redirects: number;
  /** Already on the site, so left as they are. */
  skipped: number;
  /** Pictures that could not be fetched: the pages still show them from the old site. */
  missing: { url: string; why: string }[];
  /** Titles of what uses codes in brackets, which belong to a plugin of WordPress. */
  codes: string[];
}

const DRAFTS = new Set(["draft", "pending", "future", "private"]);
const SILENT = new Set(["attachment", "nav_menu_item", "revision", "custom_css", "oembed_cache"]);
const MAX_IMAGES = 5000;
const AT_ONCE = 6;

const isPost = (item: WordPressItem) =>
  item.type === "post" && (item.status === "publish" || DRAFTS.has(item.status));
const isPage = (item: WordPressItem) =>
  item.type === "page" && item.status === "publish" && !item.locked;

const wordsOf = (html: string): string => {
  const read = (nodes: Dom.ChildNode[]): string =>
    nodes
      .map((node) =>
        "value" in node ? node.value : "childNodes" in node ? read(node.childNodes) : "",
      )
      .join("");
  return read(parseFragment(html).childNodes).replace(/\s+/g, " ").trim();
};

/** Two addresses of one picture: with and without https, a query, or the size WordPress adds. */
const pictureKey = (url: string) =>
  url
    .replace(/^https?:\/\//i, "")
    .replace(/[?#].*$/, "")
    .replace(/(?:-\d+x\d+|-scaled)(?=\.\w+$)/, "");

class Pictures {
  private readonly files = new Map<string, WordPressItem>();
  private readonly byKey = new Map<string, WordPressItem>();
  /** Address to fetch -> where it is on this site. */
  readonly wanted = new Map<string, string | undefined>();

  constructor(file: WordPressFile) {
    for (const item of file.items)
      if (
        item.type === "attachment" &&
        item.file &&
        /\.(png|jpe?g|webp|gif|avif|svg)$/i.test(item.file)
      ) {
        this.files.set(item.id, item);
        this.byKey.set(pictureKey(item.file), item);
      }
  }

  ofId = (id: string | undefined) => (id === undefined ? undefined : this.files.get(id)?.file);
  alt = (id: string | undefined) => (id === undefined ? "" : (this.files.get(id)?.alt ?? ""));

  /** The original of a picture, when the export knows it: pages often show a smaller copy. */
  private original(url: string): string | undefined {
    if (!/^https?:\/\//i.test(url)) return undefined;
    return (
      this.byKey.get(pictureKey(url))?.file ??
      (/\.(png|jpe?g|webp|gif|avif|svg)(\?|$)/i.test(url) ? url : undefined)
    );
  }

  want(url: string | undefined): void {
    const file = url && this.original(url);
    if (file) this.wanted.set(file, undefined);
  }

  placed(url: string): string | undefined {
    const file = this.original(url);
    return file && this.wanted.get(file);
  }
}

export function lookAtWordPress(source: string): WordPressView {
  const file = readWordPress(source);
  const left: Record<string, number> = {};
  const leave = (what: string, count = 1) => {
    if (count > 0) left[what] = (left[what] ?? 0) + count;
  };
  for (const item of file.items) {
    if (item.type === "page" && !isPage(item) && item.status !== "trash") leave("draft pages");
    else if (item.type !== "post" && item.type !== "page" && !SILENT.has(item.type))
      leave(item.type);
    leave("comments", item.comments);
    if (item.type === "nav_menu_item") leave("menu links");
  }
  const posts = file.items.filter(isPost);
  return {
    title: wordsOf(file.title),
    posts: posts.length,
    drafts: posts.filter((post) => post.status !== "publish").length,
    pages: file.items.filter(isPage).length,
    images: file.items.filter((item) => item.type === "attachment").length,
    left,
  };
}

const PAGE_STYLES = {
  main: {
    padding: `${token("section-y")} ${token("gutter")}`,
    "font-family": token("font-body"),
    "background-color": token("color-bg"),
    color: token("color-text"),
  },
  article: {
    "max-width": "44rem",
    margin: "0 auto",
    "font-size": token("text-lg"),
    "line-height": token("leading-normal"),
    "overflow-wrap": "anywhere",
  },
  h1: {
    "font-family": token("font-heading"),
    "font-size": token("text-4xl"),
    "line-height": token("leading-tight"),
  },
};

/**
 * Take over a WordPress site: posts into a collection with their authors, tags, dates and
 * pictures; pages as pages; and a redirect from every old address. The words come as they are,
 * the old design does not. All of it is one change, so one undo takes it back.
 */
export async function importWordPress(
  site: Site,
  principal: EnginePrincipal,
  source: string,
  collectionId: string,
  onProgress: (done: number, of: number) => void = () => {},
  allowPrivate?: boolean,
): Promise<WordPressReport> {
  const file = readWordPress(source);
  const posts = file.items.filter(isPost);
  const pages = file.items.filter(isPage);
  if (posts.length + pages.length === 0)
    throw new WordPressError("There are no posts and no pages in this file.");
  const pictures = new Pictures(file);
  const oldHost = /^https?:\/\/([^/]+)/i.exec(file.url)?.[1]?.replace(/^www\./, "");
  const pathOf = (link: string): string | undefined => {
    try {
      const url = new URL(link);
      if (url.host.replace(/^www\./, "") !== oldHost || url.search) return undefined;
      const base = file.url ? new URL(file.url).pathname.replace(/\/+$/, "") : "";
      const path = decodeURIComponent(url.pathname);
      return (path.startsWith(base) ? path.slice(base.length) : path).replace(/\/+$/, "") || "/";
    } catch {
      return undefined;
    }
  };

  // First what the pages show, so the pictures are here before anything refers to them.
  const htmlOf = new Map(
    [...posts, ...pages].map((item) => [item, shownHtml(item.html, pictures.ofId)]),
  );
  for (const html of htmlOf.values())
    htmlToMarkdown(html, {
      address(value) {
        pictures.want(value);
        return undefined;
      },
    });
  for (const post of posts) pictures.want(pictures.ofId(post.coverId));
  const missing: WordPressReport["missing"] = [];
  const queue = [...pictures.wanted.keys()].slice(0, MAX_IMAGES);
  let done = 0;
  onProgress(0, queue.length);
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let url = queue.shift(); url; url = queue.shift()) {
        try {
          const bytes = await fetchOutside(url, MAX_MEDIA_BYTES, allowPrivate);
          const name = decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "");
          pictures.wanted.set(url, (await storeUploadedImage(site.dir, name, bytes)).url);
        } catch (error) {
          missing.push({ url, why: error instanceof Error ? error.message : String(error) });
        }
        onProgress(++done, pictures.wanted.size);
      }
    }),
  );

  const report: WordPressReport = {
    posts: 0,
    pages: 0,
    images: pictures.wanted.size - missing.length,
    redirects: 0,
    skipped: 0,
    missing,
    codes: [],
  };
  runAtomic(
    {
      getDoc: () => site.server.doc,
      registry: site.registry,
      permissions: principal.permissions,
      site: { name: site.name },
      components: () => [],
      execute: (name, input) => site.server.execute(principal, name, input),
      executeBatch: (steps, ids) => site.server.executeBatch(principal, steps, ids),
    },
    (exec) => {
      const run = <T>(name: string, input: unknown) => exec.execute(name, input).result as T;
      const collection = collectionOf(exec.getDoc(), collectionId);
      if (!collection) throw new WordPressError("There is no such collection for the posts.");
      const has = (name: string, type: string) =>
        collection.fields.some((field) => field.name === name && field.type === type);
      const refers = (name: string, type: string) =>
        collection.fields.find((field) => field.name === name && field.type === type)?.collection;

      // An author or a tag that is there already is the same one.
      const known = new Map<string, string>();
      const entryNamed = (into: string, slug: string, name: string): string => {
        const key = `${into}/${slug}`;
        let id = known.get(key);
        id ??= Object.values(exec.getDoc().entries).find(
          (entry) => entry.collectionId === into && entry.slug === slug,
        )?.id;
        id ??= run<{ id: string }>("entry.create", {
          collectionId: into,
          slug,
          status: "published",
          values: { name },
        }).id;
        known.set(key, id);
        return id;
      };

      const slugs = new Map(
        Object.values(exec.getDoc().entries)
          .filter((entry: Entry) => entry.collectionId === collectionId)
          .map((entry) => [entry.slug, "before"]),
      );
      const postPage = entryPage(exec.getDoc(), collectionId);
      /** Decided for all of them first, because they link to each other. */
      const newPath = new Map<string, string>();
      const slugOf = new Map<WordPressItem, string>();
      const free = (wanted: string, taken: (slug: string) => boolean) => {
        let slug = wanted;
        for (let n = 2; taken(slug); n++) slug = `${wanted}-${n}`;
        return slug;
      };
      const plainSlug = (item: WordPressItem) => {
        let slug = item.slug;
        try {
          slug = decodeURIComponent(slug);
        } catch {
          // Not encoded, then.
        }
        return slugify(slug) || slugify(wordsOf(item.title)) || item.type;
      };
      const newPosts = posts.filter((post) => {
        const wanted = plainSlug(post);
        if (slugs.get(wanted) === "before") {
          report.skipped++;
          return false;
        }
        const slug = free(wanted, (each) => slugs.has(each));
        slugs.set(slug, "now");
        slugOf.set(post, slug);
        const from = pathOf(post.link);
        if (from && from !== "/" && postPage && post.status === "publish")
          newPath.set(from, entryPath(postPage.path, slug));
        return true;
      });
      const paths = new Set(Object.values(exec.getDoc().pages).map((page) => page.path));
      const pathFor = new Map<WordPressItem, string>();
      const newPages = pages.filter((page) => {
        const from = pathOf(page.link);
        const path = `/${
          (from && from !== "/" ? from.split("/") : [plainSlug(page)])
            .map((part) => slugify(part))
            .filter(Boolean)
            .join("/") || plainSlug(page)
        }`;
        if (paths.has(path)) {
          report.skipped++;
          return false;
        }
        paths.add(path);
        pathFor.set(page, path);
        if (from) newPath.set(from, path);
        return true;
      });
      const address = (value: string): string | undefined => {
        const picture = pictures.placed(value);
        if (picture) return picture;
        const path = pathOf(value.replace(/#.*$/, ""));
        const hash = /#.*$/.exec(value)?.[0] ?? "";
        if (path === undefined) return undefined;
        if (path === "/") return `/${hash}`;
        const to = newPath.get(path);
        return to && `${to}${hash}`;
      };
      const wordsIn = (item: WordPressItem) => {
        const html = htmlOf.get(item) ?? "";
        if (
          /\[[a-z][\w-]*(?:\s+[\w-]+=[^\]]*)?\][\s\S]*?\[\/[a-z]|\[[a-z][\w-]*\s+[\w-]+=/i.test(
            html,
          )
        )
          report.codes.push(wordsOf(item.title));
        return htmlToMarkdown(html, { address });
      };

      const authors = refers("author", "reference");
      const tags = refers("tags", "references");
      const names = new Map(file.authors.map((author) => [author.login, author.name]));
      const textField = collection.fields.find((field) => field.type === "richtext")?.name;
      const titleName = collection.titleField ?? collection.fields[0]?.name ?? "title";
      for (const post of newPosts) {
        const excerpt = wordsOf(post.excerpt);
        const cover = pictures.ofId(post.coverId);
        const author = names.get(post.author) ?? post.author;
        const values: Record<string, unknown> = {
          [titleName]: wordsOf(post.title) || slugOf.get(post),
          ...(post.date && has("date", "date") ? { date: post.date } : {}),
          ...(excerpt && has("excerpt", "longtext") ? { excerpt } : {}),
          ...(cover && has("cover", "image")
            ? { cover: { src: pictures.placed(cover) ?? cover, alt: pictures.alt(post.coverId) } }
            : {}),
          ...(textField ? { [textField]: wordsIn(post) } : {}),
        };
        if (authors && author)
          values.author = entryNamed(
            authors,
            slugify(post.author) || slugify(author) || "author",
            author,
          );
        if (tags && post.terms.length > 0)
          values.tags = [
            ...new Set(
              post.terms.map(({ slug, name }) =>
                entryNamed(tags, slugify(name) || slugify(slug) || "tag", wordsOf(name)),
              ),
            ),
          ];
        run("entry.create", {
          collectionId,
          slug: slugOf.get(post),
          status: post.status === "publish" && !post.locked ? "published" : "draft",
          values,
        });
        report.posts++;
      }

      for (const page of newPages) {
        const title = wordsOf(page.title) || pathFor.get(page)!.slice(1);
        const { rootNodeId } = run<{ rootNodeId: string }>("page.create", {
          path: pathFor.get(page),
          title,
        });
        const main = run<{ id: string }>("node.insert", {
          parentId: rootNodeId,
          node: { tag: "main", styles: PAGE_STYLES.main },
        });
        const article = run<{ id: string }>("node.insert", {
          parentId: main.id,
          node: {
            tag: "article",
            styles: PAGE_STYLES.article,
            children: [
              {
                tag: "h1",
                styles: PAGE_STYLES.h1,
                children: [{ kind: "text", text: title }],
              },
            ],
          },
        });
        const { roots } = importHtml(markdown(wordsIn(page)).html, exec.getDoc());
        if (roots.length > 0)
          insertImported(
            exec,
            { roots, classes: [], siteClasses: new Map() },
            article.id,
            undefined,
          );
        report.pages++;
      }

      // In one step: a blog of ten years has a thousand of them.
      const redirects = siteRedirects(exec.getDoc());
      const there = new Set(redirects.map((redirect) => redirect.from));
      const added = [...newPath]
        .map(([from, to]) => ({ from, to }))
        .filter(
          (redirect) =>
            redirect.from !== redirect.to &&
            !there.has(redirect.from) &&
            !paths.has(redirect.from) &&
            redirectProblem(redirect) === undefined,
        );
      if (added.length > 0)
        run("site.update", { set: { [REDIRECTS_SETTING]: [...redirects, ...added] } });
      report.redirects = added.length;
    },
  );
  return report;
}
