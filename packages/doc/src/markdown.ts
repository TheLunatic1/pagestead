import { Marked, type Tokens } from "marked";

/**
 * Rich text of an entry: Markdown in the file, HTML on the page. What comes out is safe
 * by construction. Raw HTML in the text is shown as the text it is, and an address with a
 * scheme that can run code is dropped, so an editor of content can never publish a script.
 */
export class RichHtml {
  constructor(
    readonly html: string,
    readonly text: string,
  ) {}
}

const escapeHtml = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The address when a page may point at it, else undefined. */
export function safeUrl(url: string): string | undefined {
  // A browser skips control characters and white space while it reads a scheme.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: that is the point
  const bare = url.replace(/[\u0000-\u0020\u007f]/g, "");
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(bare)?.[1]?.toLowerCase();
  if (scheme === undefined || ["http", "https", "mailto", "tel"].includes(scheme)) return url;
  return undefined;
}

const marked = new Marked({
  gfm: true,
  renderer: {
    html({ text }: Tokens.HTML | Tokens.Tag) {
      return escapeHtml(text);
    },
    link({ href, title, tokens }: Tokens.Link) {
      const inner = this.parser.parseInline(tokens);
      const url = safeUrl(href);
      if (url === undefined) return inner;
      return `<a href="${escapeHtml(url)}"${title ? ` title="${escapeHtml(title)}"` : ""}>${inner}</a>`;
    },
    image({ href, title, text }: Tokens.Image) {
      const url = safeUrl(href);
      if (url === undefined) return escapeHtml(text);
      return `<img src="${escapeHtml(url)}" alt="${escapeHtml(text)}"${title ? ` title="${escapeHtml(title)}"` : ""} loading="lazy">`;
    },
  },
});

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"' };

const cache = new Map<string, RichHtml>();
const CACHE_MAX = 500;

/** Markdown as HTML for the page, and as plain text for an excerpt or a description. */
export function markdown(source: string): RichHtml {
  const known = cache.get(source);
  if (known) return known;
  const html = (marked.parse(source, { async: false }) as string).trim();
  const text = html
    .replace(/<[^>]*>/g, (tag) =>
      /^<(?:\/(?:p|h[1-6]|li|tr|blockquote|pre)|br|hr)/.test(tag) ? " " : "",
    )
    .replace(/&(amp|lt|gt|quot|#39);/g, (_, name: string) => NAMED[name] ?? "'")
    .replace(/\s+/g, " ")
    .trim();
  const made = new RichHtml(html, text);
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(source, made);
  return made;
}
