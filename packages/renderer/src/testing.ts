import { createRegistry, type NodeInput } from "@pagestead/commands";
import { apply } from "@pagestead/doc";
import { type Document, emptyDocument } from "@pagestead/schema";
import { Window } from "happy-dom";

/** Test support: build documents through the command layer, the way every real edit does. */

const registry = createRegistry();
const actor = { kind: "user", id: "test" } as const;

export interface Site {
  doc: Document;
  pageId: string;
  rootId: string;
}

export class SiteBuilder implements Site {
  doc: Document = emptyDocument();
  pageId: string;
  rootId: string;
  private next = 0;

  constructor(title = "Home") {
    const result = this.run("page.create", { path: "/", title }) as {
      pageId: string;
      rootNodeId: string;
    };
    this.pageId = result.pageId;
    this.rootId = result.rootNodeId;
  }

  /** Short sequential ids, so fixtures and failures are readable and stable. */
  run(name: string, input: unknown): unknown {
    const out = registry.execute(name, input, {
      doc: this.doc,
      actor,
      permissions: "*",
      newId: () => `n${++this.next}`,
    });
    this.doc = out.doc;
    return out.result;
  }

  insert(node: NodeInput, parentId: string = this.rootId): string {
    return (this.run("node.insert", { parentId, node }) as { id: string }).id;
  }

  /** There is no command that creates a class yet, so this one record is written directly. */
  addClass(id: string, name: string): this {
    this.doc = apply(this.doc, [
      { op: "put", table: "styleSources", id, value: { id, kind: "class", name } },
    ]);
    return this;
  }

  style(
    sourceId: string,
    declarations: Record<string, string>,
    breakpointId = "base",
    state = "",
  ): this {
    this.run("style.set", { sourceId, breakpointId, state, declarations });
    return this;
  }

  /** The node whose `id` attribute is `htmlId`. */
  find(htmlId: string): string {
    const node = Object.values(this.doc.nodes).find((n) => n.props.id === htmlId);
    if (!node) throw new Error(`no node with id="${htmlId}"`);
    return node.id;
  }
}

/** Parse a full HTML document with a real DOM implementation. */
export function parseHtml(html: string): Document_ {
  const window = new Window();
  window.document.write(html);
  return window.document as unknown as Document_;
}
type Document_ = globalThis.Document;

/** The markup between <body …> and </body>. */
export function bodyOf(html: string): string {
  const match = /<body[^>]*>([\s\S]*)<\/body>/.exec(html);
  if (!match) throw new Error("no body");
  return match[1]!;
}
