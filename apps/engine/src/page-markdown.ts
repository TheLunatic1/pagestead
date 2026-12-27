import type { Document } from "@pagestead/schema";
import {
  type DefaultTreeAdapterTypes as Dom,
  parse,
  parseFragment,
  defaultTreeAdapter as tree,
} from "parse5";
import { isNoindex } from "./build/sitemap.ts";
import type { Route } from "./preview.ts";

/**
 * Pages as plain Markdown, and `llms.txt`, the list of them: what AI search and assistants
 * read instead of picking a page's words out of its markup.
 */

/** "/" -> "/index.md", "/about" -> "/about.md". */
export const markdownPath = (path: string) => (path === "/" ? "/index.md" : `${path}.md`);

/** The page an address of a Markdown copy is of, or undefined when it is no such address. */
export function pageOfMarkdown(pathname: string): string | undefined {
  if (!pathname.endsWith(".md")) return undefined;
  return pathname === "/index.md" ? "/" : pathname.slice(0, -3);
}

const SKIP = new Set([
  "script",
  "style",
  "template",
  "noscript",
  "svg",
  "iframe",
  "form",
  "dialog",
]);
/** What is the same on every page says nothing about this one. */
const FURNITURE = new Set(["nav", "footer"]);
const INLINE = new Set(
  "a abbr b bdi bdo cite code del dfn em i ins kbd label mark q s samp small span strong sub sup time u var br img button".split(
    " ",
  ),
);

const attr = (element: Dom.Element, name: string) =>
  element.attrs.find((each) => each.name === name)?.value;
const plain = (text: string) => text.replace(/([\\`*_[\]<>])/g, "\\$1");

interface Reading {
  /** Where an address in the page leads, for a page that is moving. */
  address?(value: string): string | undefined;
  /** Keep what says nothing to a reader of words: pictures without an alt text, frames as links. */
  everything?: boolean;
}

class Writer {
  constructor(
    private readonly base: string,
    private readonly reading: Reading = {},
  ) {}

  private address(value: string): string | undefined {
    const moved = this.reading.address?.(value);
    if (moved !== undefined) return moved;
    if (/^\/(?!\/)/.test(value)) return `${this.base}${value}`;
    return /^(https?:|mailto:|tel:)/i.test(value) ? value : undefined;
  }

  inline(nodes: readonly Dom.ChildNode[]): string {
    return nodes
      .map((node) => {
        if (tree.isTextNode(node)) return plain(node.value.replace(/\s+/g, " "));
        if (!tree.isElementNode(node) || SKIP.has(node.tagName)) return "";
        if (attr(node, "aria-hidden") === "true" || attr(node, "hidden") !== undefined) return "";
        const inner = this.inline(node.childNodes);
        const words = inner.trim();
        const around = (mark: string) => {
          // "** bold **" is not bold: the spaces belong outside.
          const [start, end] = [/^\s*/.exec(inner)![0], /\s*$/.exec(inner)![0]];
          return words === "" ? inner : `${start}${mark}${words}${mark}${end}`;
        };
        switch (node.tagName) {
          case "br":
            return "\n";
          case "b":
          case "strong":
            return around("**");
          case "i":
          case "em":
            return around("*");
          case "code":
            return words === "" ? "" : `\`${words.replace(/\\(.)/g, "$1")}\``;
          case "a": {
            const to = this.address(attr(node, "href") ?? "");
            const said = words || plain(attr(node, "aria-label") ?? "");
            return to && said ? `[${said.replace(/\s*\n\s*/g, " ")}](${to})` : inner;
          }
          case "img": {
            const alt = attr(node, "alt")?.trim();
            const src = this.address(attr(node, "src") ?? "");
            return src && (alt || this.reading.everything) ? `![${plain(alt ?? "")}](${src})` : "";
          }
          default:
            return INLINE.has(node.tagName) ? inner : ` ${inner} `;
        }
      })
      .join("");
  }

  private tidy(text: string): string {
    return text
      .split("\n")
      .map((line) => line.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .join("  \n");
  }

  blocks(nodes: readonly Dom.ChildNode[]): string[] {
    const out: string[] = [];
    let run: Dom.ChildNode[] = [];
    const flush = () => {
      const text = this.tidy(this.inline(run));
      if (text) out.push(text);
      run = [];
    };
    for (const node of nodes) {
      if (tree.isTextNode(node) || (tree.isElementNode(node) && this.isInline(node))) {
        run.push(node);
        continue;
      }
      if (!tree.isElementNode(node)) continue;
      if (this.reading.everything && node.tagName === "iframe") {
        flush();
        const to = this.address(attr(node, "src") ?? "");
        if (to) out.push(`[${plain(attr(node, "title")?.trim() || to)}](${to})`);
        continue;
      }
      if (SKIP.has(node.tagName)) continue;
      if (FURNITURE.has(node.tagName) && !this.reading.everything) continue;
      if (attr(node, "aria-hidden") === "true" || attr(node, "hidden") !== undefined) continue;
      flush();
      out.push(...this.block(node));
    }
    flush();
    return out;
  }

  /** `<a>` around a whole card is a block; `<span>` in a sentence is not. */
  private isInline(element: Dom.Element): boolean {
    return (
      INLINE.has(element.tagName) &&
      element.childNodes.every((child) => !tree.isElementNode(child) || this.isInline(child))
    );
  }

  private block(node: Dom.Element): string[] {
    const heading = /^h([1-6])$/.exec(node.tagName);
    if (heading) {
      const text = this.tidy(this.inline(node.childNodes)).replace(/\s*\n/g, " ");
      return text ? [`${"#".repeat(Number(heading[1]))} ${text}`] : [];
    }
    switch (node.tagName) {
      case "hr":
        return ["---"];
      case "pre": {
        const text = (function all(at: Dom.ParentNode): string {
          return at.childNodes
            .map((child) =>
              tree.isTextNode(child) ? child.value : tree.isElementNode(child) ? all(child) : "",
            )
            .join("");
        })(node).replace(/\n$/, "");
        const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map(([ticks]) => ticks.length));
        const fence = "`".repeat(longest + 1);
        return [`${fence}\n${text}\n${fence}`];
      }
      case "blockquote":
        return [this.blocks(node.childNodes).join("\n\n").replace(/^/gm, "> ")];
      case "ul":
      case "ol": {
        let number = 0;
        const items = node.childNodes.flatMap((child) => {
          if (!tree.isElementNode(child)) return [];
          const text = this.blocks([child]).join("\n\n");
          const mark = node.tagName === "ol" ? `${++number}. ` : "- ";
          return text ? [`${mark}${text.replace(/\n(?=.)/g, `\n${" ".repeat(mark.length)}`)}`] : [];
        });
        return items.length > 0 ? [items.join("\n")] : [];
      }
      case "table": {
        const rows: string[][] = [];
        const walk = (at: Dom.ParentNode) => {
          for (const child of at.childNodes) {
            if (!tree.isElementNode(child)) continue;
            if (child.tagName !== "tr") {
              walk(child);
              continue;
            }
            rows.push(
              child.childNodes.flatMap((cell) =>
                tree.isElementNode(cell)
                  ? [
                      this.tidy(this.inline(cell.childNodes))
                        .replace(/\s*\n/g, " ")
                        .replaceAll("|", "\\|"),
                    ]
                  : [],
              ),
            );
          }
        };
        walk(node);
        const [head, ...body] = rows;
        if (!head) return [];
        const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
        return [[line(head), line(head.map(() => "---")), ...body.map(line)].join("\n")];
      }
      default:
        return this.blocks(node.childNodes);
    }
  }
}

const elements = (at: Dom.ParentNode, name: string): Dom.Element[] =>
  at.childNodes.flatMap((child) =>
    tree.isElementNode(child)
      ? [...(child.tagName === name ? [child] : []), ...elements(child, name)]
      : [],
  );

function read(html: string) {
  const document = parse(html);
  const [title] = elements(document, "title");
  const first = title?.childNodes[0];
  const description = elements(document, "meta").find(
    (meta) => attr(meta, "name") === "description",
  );
  return {
    body: elements(document, "body")[0],
    title: first && tree.isTextNode(first) ? first.value.trim() : "",
    description: (description && attr(description, "content")?.trim()) ?? "",
  };
}

/** The words of a published page. `base` is the site's address, for links that still work elsewhere. */
export function pageMarkdown(html: string, base = ""): string {
  const { body, title } = read(html);
  const blocks = body ? new Writer(base).blocks(body.childNodes) : [];
  // A page whose design has no main heading still says what it is.
  if (title && !blocks.some((block) => block.startsWith("# "))) blocks.unshift(`# ${plain(title)}`);
  return `${blocks.join("\n\n")}\n`;
}

/** HTML written elsewhere, as Markdown. */
export const htmlToMarkdown = (html: string, reading: Reading): string =>
  new Writer("", { ...reading, everything: true })
    .blocks(parseFragment(html).childNodes)
    .join("\n\n");

/** Pages with a Markdown copy: the same ones search engines are told about. */
export const readable = (routes: readonly Route[]) => routes.filter(({ page }) => !isNoindex(page));

export function llmsTxt(
  doc: Document,
  routes: readonly Route[],
  render: (route: Route) => string,
  base = "",
): string {
  const pages = readable(routes).map((route) => ({ route, ...read(render(route)) }));
  const home = pages.find(({ route }) => route.path === "/");
  const line = ({ route, title, description }: (typeof pages)[number]) =>
    `- [${plain(title || route.path)}](${base}${encodeURI(markdownPath(route.path))})${description ? `: ${description.replace(/\s+/g, " ")}` : ""}`;
  const groups = new Map<string, string[]>();
  for (const page of pages) {
    const { collectionId } = page.route.page;
    const name = (page.route.entry && doc.collections[collectionId ?? ""]?.name) || "Pages";
    groups.set(name, [...(groups.get(name) ?? []), line(page)]);
  }
  return `${[
    `# ${plain(doc.site.site?.name || home?.title || "Site")}`,
    ...(home?.description ? [`> ${home.description.replace(/\s+/g, " ")}`] : []),
    ...[...groups].map(([name, lines]) => `## ${name}\n\n${lines.join("\n")}`),
  ].join("\n\n")}\n`;
}
