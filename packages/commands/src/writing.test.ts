import { children } from "@pagestead/doc";
import { type Document, emptyDocument } from "@pagestead/schema";
import { describe, expect, it } from "vitest";
import { createRegistry, type Permission } from "./index.ts";

const registry = createRegistry();
const EDITOR: ReadonlySet<Permission> = new Set<Permission>(["design.read", "content.write"]);

function run(doc: Document, name: string, input: unknown, permissions: typeof EDITOR | "*" = "*") {
  return registry.execute(name, input, {
    doc,
    actor: { kind: "user", id: "u1" },
    permissions,
  });
}

function pageWith(node: unknown): { doc: Document; id: string } {
  const page = run(emptyDocument(), "page.create", { path: "/", title: "Home" });
  const parentId = (page.result as { rootNodeId: string }).rootNodeId;
  const made = run(page.doc, "node.insert", { parentId, node });
  return { doc: made.doc, id: (made.result as { id: string }).id };
}

describe("node.setContent", () => {
  it("lets an editor change a picture, and drops the sizes of the old one", () => {
    const { doc, id } = pageWith({ tag: "img", props: { src: "/a.png", srcset: "/a2.png 2x" } });
    const next = run(doc, "node.setContent", { id, src: "/b.png", alt: "A boat" }, EDITOR).doc;
    expect(next.nodes[id]?.props).toEqual({ src: "/b.png", alt: "A boat" });
  });

  it("changes where a link goes, but only to an address that runs nothing", () => {
    const { doc, id } = pageWith({ tag: "a", props: { href: "/" }, text: "Go" });
    for (const href of ["/about", "#top", "https://a.test/x:y", "mailto:a@b.test", "tel:1"])
      expect(run(doc, "node.setContent", { id, href }, EDITOR).doc.nodes[id]?.props.href).toBe(
        href,
      );
    for (const href of ["javascript:x", " JaVa\nscript:x", "\u0001data:text/html,x", "vbscript:x"])
      expect(() => run(doc, "node.setContent", { id, href }, EDITOR)).toThrow("not allowed");
  });

  it("refuses everything that is design, and what an entry fills", () => {
    const { doc, id } = pageWith({ tag: "div" });
    expect(() => run(doc, "node.setContent", { id, src: "/x" }, EDITOR)).toThrow("no src");
    const image = pageWith({ tag: "img", props: { src: "/a.png" } });
    expect(() =>
      run(image.doc, "node.setContent", { id: image.id, onerror: "x" }, EDITOR),
    ).toThrow();
    expect(() => run(image.doc, "node.setContent", { id: image.id }, EDITOR)).toThrow("nothing");
    const bound = run(image.doc, "node.bind", { id: image.id, set: { src: "entry.cover" } }).doc;
    expect(() => run(bound, "node.setContent", { id: image.id, src: "/x" }, EDITOR)).toThrow(
      "entry",
    );
  });
});

describe("node.editText", () => {
  it("adds and removes line breaks with the content permission alone", () => {
    const { doc, id } = pageWith({ tag: "p", text: "One two" });
    const content = [
      { type: "text", text: "One" },
      { type: "break" },
      { type: "text", text: "two" },
    ];
    const done = run(doc, "node.editText", { id, content }, EDITOR);
    expect(children(done.doc, id).map((kid) => kid.text ?? kid.tag)).toEqual(["One", "br", "two"]);
    const back = run(done.doc, "node.editText", { id, content: [content[0]] }, EDITOR).doc;
    expect(children(back, id).map((kid) => kid.text ?? kid.tag)).toEqual(["One"]);
  });

  it("refuses content that names what is not there", () => {
    const { doc, id } = pageWith({ tag: "p", text: "One" });
    const content = [{ type: "element", id: "nope" }];
    expect(() => run(doc, "node.editText", { id, content }, EDITOR)).toThrow("no longer matches");
  });
});

describe("node.setText", () => {
  it("does not let an editor rewrite a script or a style sheet", () => {
    for (const tag of ["script", "style"]) {
      const { doc, id } = pageWith({ tag, text: "x" });
      const textId = children(doc, id)[0]!.id;
      for (const target of [id, textId])
        expect(() => run(doc, "node.setText", { id: target, text: "y" }, EDITOR)).toThrow("code");
      expect(children(run(doc, "node.setText", { id, text: "y" }).doc, id)[0]?.text).toBe("y");
    }
  });
});
