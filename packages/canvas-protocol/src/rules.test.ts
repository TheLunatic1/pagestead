import { createRegistry, type NodeInput } from "@pagestead/commands";
import { children } from "@pagestead/doc";
import { type Document, emptyDocument } from "@pagestead/schema";
import { describe, expect, it } from "vitest";
import { acceptsChildren, editedField, isTextEditable } from "./index.ts";

const registry = createRegistry();
let doc: Document;
function run(name: string, input: unknown): Record<string, string> {
  const done = registry.execute(name, input, {
    doc,
    actor: { kind: "system", id: "test" },
    permissions: "*",
  });
  doc = done.doc;
  return done.result as Record<string, string>;
}

/** The id of an element put into the design of a list of posts. */
function inList(node: NodeInput): string {
  doc = emptyDocument();
  const page = run("page.create", { path: "/", title: "Home" });
  run("collection.create", {
    name: "Posts",
    fields: [
      { name: "title", type: "text" },
      { name: "date", type: "date" },
    ],
  });
  run("node.insert", {
    parentId: page.rootNodeId,
    node: { kind: "collection-list", tag: "div", props: { collection: "posts" }, children: [node] },
  });
  const list = children(doc, page.rootNodeId!)[0]!;
  return children(doc, list.id)[0]!.id;
}

describe("text that comes from an entry", () => {
  it("is edited on the page only when the element shows one text field and nothing else", () => {
    const title = inList({ tag: "h3", text: "{entry.title}" });
    expect(editedField(doc, title)).toBe("title");
    expect(isTextEditable(doc, title)).toBe(true);
    // Written over, these would lose what they show: the design, not the entry, has them.
    for (const text of ["By {entry.title}", "{entry.date}", "{entry.nothing}"]) {
      const id = inList({ tag: "h3", text });
      expect(editedField(doc, id), text).toBeUndefined();
      expect(isTextEditable(doc, id), text).toBe(false);
    }
    const own = inList({ tag: "h3", text: "Read more" });
    expect(isTextEditable(doc, own)).toBe(true);
  });
});

describe("a list", () => {
  it("takes one design and no more", () => {
    const card = inList({ tag: "article" });
    const list = doc.nodes[card]!.parentId!;
    expect(acceptsChildren(doc, list)).toBe(false);
    expect(acceptsChildren(doc, card)).toBe(true);
    run("node.remove", { id: card });
    expect(acceptsChildren(doc, list)).toBe(true);
  });
});

describe("node.bind", () => {
  it("sets, replaces and takes away bindings, and undoes in one step", () => {
    const id = inList({ tag: "a", bindings: { title: "entry.title" } });
    const before = doc;
    run("node.bind", { id, set: { href: "entry.url", title: null } });
    expect(doc.nodes[id]!.bindings).toEqual({ href: "entry.url" });
    expect(before.nodes[id]!.bindings).toEqual({ title: "entry.title" });
  });
});
