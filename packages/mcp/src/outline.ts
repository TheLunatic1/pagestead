import { children, subtree } from "@pagestead/doc";
import type { Document, Node, Page } from "@pagestead/schema";
import { ToolError } from "./host.ts";

const PREVIEW = 60;

export function preview(text: string, max = PREVIEW): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return JSON.stringify(flat.length > max ? `${flat.slice(0, max)}…` : flat);
}

/** A page by id or by path. With no reference: the only page, or the home page. */
export function resolvePage(doc: Document, ref: string | undefined): Page {
  const pages = Object.values(doc.pages);
  if (ref !== undefined) {
    const page = doc.pages[ref] ?? pages.find((p) => p.path === ref);
    if (!page)
      throw new ToolError(
        `No page has the id or path "${ref}". Call get_site_overview to list the pages.`,
      );
    return page;
  }
  if (pages.length === 1) return pages[0]!;
  const home = pages.find((p) => p.path === "/");
  if (home) return home;
  throw new ToolError(
    pages.length === 0
      ? "This site has no pages yet. Call create_page first."
      : "Say which page: pass `page` as a page id or path (get_site_overview lists them).",
  );
}

export function requireNode(doc: Document, id: string): Node {
  const node = doc.nodes[id];
  if (!node)
    throw new ToolError(`Node ${id} does not exist. Call get_page_outline to see current ids.`);
  return node;
}

function label(doc: Document, node: Node): string {
  if (node.kind === "text") return `${node.id} ${preview(node.text ?? "")}`;
  const classes = node.classes.map((id) => `.${doc.styleSources[id]?.name ?? id}`).join("");
  const htmlId = typeof node.props.id === "string" && node.props.id ? `#${node.props.id}` : "";
  const kind = node.kind === "element" ? "" : `[${node.kind}] `;
  return `${node.id} ${kind}${node.tag ?? ""}${classes}${htmlId}`;
}

export interface Outline {
  text: string;
  /** Nodes the outline accounts for, including text folded onto its element's line. */
  shown: number;
  total: number;
  truncated: boolean;
}

/**
 * An indented outline of a subtree, one line per node: `id tag.class "text preview"`.
 * An element whose only content is one piece of text carries that text on its own line.
 */
export function outline(
  doc: Document,
  rootId: string,
  options: { depth: number; limit: number },
): Outline {
  const lines: string[] = [];
  let shown = 0;
  let truncated = false;

  const visit = (node: Node, depth: number): void => {
    if (lines.length >= options.limit) {
      truncated = true;
      return;
    }
    const kids = children(doc, node.id);
    const only = kids.length === 1 && kids[0]!.kind === "text" ? kids[0]! : undefined;
    let line = `${"  ".repeat(depth)}${label(doc, node)}`;
    shown++;
    if (only) {
      line += ` ${preview(only.text ?? "")}`;
      shown++;
    } else if (kids.length > 0 && depth >= options.depth) {
      line += ` (+${subtree(doc, node.id).length - 1} inside)`;
    }
    lines.push(line);
    if (only || depth >= options.depth) return;
    for (const kid of kids) {
      if (truncated) return;
      visit(kid, depth + 1);
    }
  };

  visit(requireNode(doc, rootId), 0);
  return { text: lines.join("\n"), shown, total: subtree(doc, rootId).length, truncated };
}
