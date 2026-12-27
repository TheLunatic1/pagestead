/** Reading the export file of WordPress (WXR): RSS with elements of its own. */

interface Xml {
  name: string;
  attrs: Record<string, string>;
  text: string;
  children: Xml[];
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decoded = (text: string) =>
  text.replace(/&(?:#x([\da-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi, (all, hex, dec, name) => {
    if (name) return NAMED[name.toLowerCase()] ?? all;
    const code = Number.parseInt(hex ?? dec, hex ? 16 : 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });

/**
 * Elements, attributes and text, which is all an export has. Forgiving, because old exports are
 * seldom quite right: an end tag without its start is ignored, what is left open ends with the file.
 */
function readXml(source: string): Xml {
  const root: Xml = { name: "", attrs: {}, text: "", children: [] };
  const open = [root];
  let at = 0;
  const upTo = (mark: string, from: number) => {
    const end = source.indexOf(mark, from);
    return end < 0 ? source.length : end;
  };
  while (at < source.length) {
    const here = open[open.length - 1]!;
    if (source[at] !== "<") {
      const end = upTo("<", at);
      here.text += decoded(source.slice(at, end));
      at = end;
    } else if (source.startsWith("<![CDATA[", at)) {
      const end = upTo("]]>", at);
      here.text += source.slice(at + 9, end);
      at = end + 3;
    } else if (source.startsWith("<!--", at)) at = upTo("-->", at) + 3;
    else if (source[at + 1] === "?" || source[at + 1] === "!") at = upTo(">", at) + 1;
    else {
      const end = upTo(">", at);
      const tag = source.slice(at + 1, end);
      at = end + 1;
      if (tag.startsWith("/")) {
        const name = tag.slice(1).trim();
        const found = open.findLastIndex((each) => each.name === name);
        if (found > 0) open.length = found;
        continue;
      }
      const name = /^[^\s/]+/.exec(tag)?.[0];
      if (!name) continue;
      const attrs: Record<string, string> = {};
      for (const [, key, double, single] of tag.matchAll(
        /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g,
      ))
        attrs[key!] = decoded(double ?? single ?? "");
      const element: Xml = { name, attrs, text: "", children: [] };
      here.children.push(element);
      if (!tag.endsWith("/")) open.push(element);
    }
  }
  return root;
}

export interface WordPressItem {
  id: string;
  type: string;
  status: string;
  title: string;
  /** Where it was on the old site. */
  link: string;
  slug: string;
  /** 2020-01-31, or nothing for a draft that never had a date. */
  date: string | undefined;
  author: string;
  html: string;
  excerpt: string;
  locked: boolean;
  terms: { slug: string; name: string }[];
  coverId: string | undefined;
  file: string | undefined;
  alt: string;
  comments: number;
}

export interface WordPressFile {
  title: string;
  url: string;
  authors: { login: string; name: string }[];
  items: WordPressItem[];
}

export class WordPressError extends Error {}

const child = (of: Xml, name: string) => of.children.find((each) => each.name === name);
const said = (of: Xml, name: string) => child(of, name)?.text.trim() ?? "";

export function readWordPress(source: string): WordPressFile {
  const rss = child(readXml(source), "rss");
  const channel = rss && child(rss, "channel");
  if (!channel || !said(channel, "wp:wxr_version"))
    throw new WordPressError(
      "This is not an export of WordPress. There, Tools > Export > All content makes the file.",
    );
  const meta = (item: Xml, key: string) =>
    said(
      item.children.find(
        (each) => each.name === "wp:postmeta" && said(each, "wp:meta_key") === key,
      ) ?? item,
      "wp:meta_value",
    );
  return {
    title: said(channel, "title"),
    url: (said(channel, "wp:base_blog_url") || said(channel, "link")).replace(/\/+$/, ""),
    authors: channel.children
      .filter((each) => each.name === "wp:author")
      .map((each) => {
        const login = said(each, "wp:author_login");
        return { login, name: said(each, "wp:author_display_name") || login };
      }),
    items: channel.children
      .filter((each) => each.name === "item")
      .map((item) => {
        const date = said(item, "wp:post_date").slice(0, 10);
        return {
          id: said(item, "wp:post_id"),
          type: said(item, "wp:post_type"),
          status: said(item, "wp:status"),
          title: said(item, "title"),
          link: said(item, "link"),
          slug: said(item, "wp:post_name"),
          date: /^[1-9]\d{3}-\d\d-\d\d$/.test(date) ? date : undefined,
          author: said(item, "dc:creator"),
          html: child(item, "content:encoded")?.text ?? "",
          excerpt: said(item, "excerpt:encoded"),
          locked: said(item, "wp:post_password") !== "",
          terms: item.children
            .filter(
              ({ name, attrs }) =>
                name === "category" && (attrs.domain === "category" || attrs.domain === "post_tag"),
            )
            .map(({ attrs, text }) => ({ slug: attrs.nicename ?? "", name: text.trim() }))
            .filter(({ slug, name }) => name !== "" && slug !== "uncategorized"),
          coverId: meta(item, "_thumbnail_id") || undefined,
          file: said(item, "wp:attachment_url") || undefined,
          alt: meta(item, "_wp_attachment_image_alt"),
          comments: item.children.filter((each) => each.name === "wp:comment").length,
        };
      }),
  };
}

const BLOCKS =
  /^<(?:!--|\/?(?:address|article|aside|blockquote|details|div|dl|fieldset|figure|footer|form|h[1-6]|header|hr|iframe|li|main|nav|ol|p|pre|section|table|ul)\b)/i;

/**
 * What the text of a post is once WordPress shows it: the old editor stored paragraphs as empty
 * lines, and pictures with a caption, galleries and embedded pages are codes in brackets.
 */
export function shownHtml(html: string, fileOf: (id: string) => string | undefined): string {
  let text = html
    .replace(/\r\n?/g, "\n")
    .replace(
      /\[caption[^\]]*\]\s*((?:<a\b[^>]*>\s*)?<img\b[^>]*>(?:\s*<\/a>)?)([\s\S]*?)\[\/caption\]/gi,
      (_, image: string, words: string) =>
        `\n\n<p>${image}</p>${words.trim() ? `<p><em>${words.trim()}</em></p>` : ""}\n\n`,
    )
    .replace(/\[gallery\b[^\]]*?\bids="([\d,\s]*)"[^\]]*\]/gi, (_, ids: string) =>
      ids
        .split(",")
        .map((id) => fileOf(id.trim()))
        .filter((file) => file !== undefined)
        .map((file) => `\n\n<p><img src="${file.replaceAll('"', "&quot;")}" alt=""></p>\n\n`)
        .join(""),
    )
    .replace(/\[embed[^\]]*\]\s*(\S+?)\s*\[\/embed\]/gi, "\n\n$1\n\n")
    // An address alone on its line was shown as what is there.
    .replace(/^[ \t]*(https?:\/\/[^\s<>"]+)[ \t]*$/gm, '<p><a href="$1">$1</a></p>');
  if (!/<!-- wp:|<p[\s>]/i.test(html))
    text = text
      .split(/(<pre\b[\s\S]*?<\/pre>)|\n\s*\n/i)
      .filter((part) => part?.trim())
      .map((part) => part.trim())
      .map((part) => (BLOCKS.test(part) ? part : `<p>${part.replace(/\n/g, "<br>\n")}</p>`))
      .join("\n");
  return text;
}
