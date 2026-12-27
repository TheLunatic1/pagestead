import { apply, validate } from "@pagestead/doc";
import { type Document, emptyDocument } from "@pagestead/schema";
import { describe, expect, it } from "vitest";
import { createRegistry } from "./index.ts";

const registry = createRegistry();
const opts = { actor: { kind: "user", id: "t" }, permissions: "*" } as const;

function fixture(): { doc: Document; root: string; box: string; text: string } {
  let doc = registry.execute("page.create", { path: "/" }, { doc: emptyDocument(), ...opts }).doc;
  const root = Object.values(doc.pages)[0]!.rootNodeId;
  const made = registry.execute(
    "node.insert",
    {
      parentId: root,
      node: { tag: "div", props: { id: "intro" }, styles: { color: "red" }, text: "Hello" },
    },
    { doc, ...opts },
  );
  doc = made.doc;
  const box = (made.result as { id: string }).id;
  const text = Object.values(doc.nodes).find((node) => node.parentId === box)!.id;
  return { doc, root, box, text };
}

describe("node.setTag", () => {
  it("changes the element and nothing else, and undo restores it", () => {
    const { doc, box } = fixture();
    const done = registry.execute("node.setTag", { id: box, tag: "section" }, { doc, ...opts });
    expect(done.doc.nodes[box]).toEqual({ ...doc.nodes[box]!, tag: "section" });
    expect(done.doc.styles).toEqual(doc.styles);
    expect(validate(done.doc)).toEqual([]);
    expect(apply(done.doc, done.inverse)).toEqual(doc);
  });

  it("is a no-op for the tag the node already has", () => {
    const { doc, box } = fixture();
    const done = registry.execute("node.setTag", { id: box, tag: "div" }, { doc, ...opts });
    expect(done.doc).toEqual(doc);
  });

  it("refuses the page root, text, and tags that are not page elements", () => {
    const { doc, root, box, text } = fixture();
    const run = (id: string, tag: string) => () =>
      registry.execute("node.setTag", { id, tag }, { doc, ...opts });
    expect(run(root, "div")).toThrow(/always <body>/);
    expect(run(text, "span")).toThrow(/no tag/);
    expect(run(box, "script")).toThrow(/cannot be placed/);
    expect(run(box, "body")).toThrow(/cannot be placed/);
    expect(run(box, "Div")).toThrow();
    expect(run(box, "c-hero")).toThrow();
    expect(run(box, "div onclick=x")).toThrow();
    expect(run("missing", "div")).toThrow(/does not exist/);
  });

  it("refuses a void element for a node that holds content", () => {
    const { doc, root, box } = fixture();
    expect(() =>
      registry.execute("node.setTag", { id: box, tag: "img" }, { doc, ...opts }),
    ).toThrow(/cannot hold content/);
    const empty = registry.execute(
      "node.insert",
      { parentId: root, node: { tag: "div" } },
      { doc, ...opts },
    );
    const id = (empty.result as { id: string }).id;
    const done = registry.execute("node.setTag", { id, tag: "hr" }, { doc: empty.doc, ...opts });
    expect(done.doc.nodes[id]!.tag).toBe("hr");
  });

  it("needs the right to design", () => {
    const { doc, box } = fixture();
    expect(() =>
      registry.execute(
        "node.setTag",
        { id: box, tag: "section" },
        { doc, actor: { kind: "user", id: "t" }, permissions: new Set(["content.write"] as const) },
      ),
    ).toThrow();
  });
});
