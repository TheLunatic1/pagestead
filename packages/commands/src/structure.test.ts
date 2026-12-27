import { apply, children, validate } from "@pagestead/doc";
import { type Document, emptyDocument } from "@pagestead/schema";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createRegistry } from "./index.ts";

const registry = createRegistry();
const opts = { actor: { kind: "user", id: "t" }, permissions: "*" } as const;

function page(count: number): { doc: Document; root: string; ids: string[] } {
  let doc = registry.execute("page.create", { path: "/" }, { doc: emptyDocument(), ...opts }).doc;
  const root = Object.values(doc.pages)[0]!.rootNodeId;
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const done = registry.execute(
      "node.insert",
      { parentId: root, node: { tag: "p", text: `p${i}`, styles: { color: "red" } } },
      { doc, ...opts },
    );
    doc = done.doc;
    ids.push((done.result as { id: string }).id);
  }
  return { doc, root, ids };
}

const order = (doc: Document, parentId: string) => children(doc, parentId).map((n) => n.id);

describe("node.wrap and node.unwrap", () => {
  it("wraps several nodes where the first one was, keeping their order", () => {
    const { doc, root, ids } = page(5);
    const done = registry.execute("node.wrap", { ids: [ids[3], ids[1]] }, { doc, ...opts });
    const wrapper = (done.result as { id: string }).id;
    expect(order(done.doc, root)).toEqual([ids[0], wrapper, ids[2], ids[4]]);
    expect(order(done.doc, wrapper)).toEqual([ids[1], ids[3]]);
    expect(done.doc.nodes[wrapper]!.tag).toBe("div");
    expect(validate(done.doc)).toEqual([]);
    expect(apply(done.doc, done.inverse)).toEqual(doc);
  });

  it("unwraps back to the same order and drops the wrapper's own styles", () => {
    const { doc, root, ids } = page(4);
    const wrapped = registry.execute("node.wrap", { ids: [ids[1], ids[2]] }, { doc, ...opts });
    const wrapper = (wrapped.result as { id: string }).id;
    const styled = registry.execute(
      "style.set",
      { sourceId: wrapper, declarations: { padding: "8px" } },
      { doc: wrapped.doc, ...opts },
    ).doc;
    const done = registry.execute("node.unwrap", { id: wrapper }, { doc: styled, ...opts });
    expect(order(done.doc, root)).toEqual(ids);
    expect(done.doc.nodes[wrapper]).toBeUndefined();
    expect(Object.values(done.doc.styles).some((d) => d.sourceId === wrapper)).toBe(false);
    expect(validate(done.doc)).toEqual([]);
    expect(apply(done.doc, done.inverse)).toEqual(styled);
  });

  it("refuses the page root, and text for unwrap", () => {
    const { doc, root, ids } = page(1);
    expect(() => registry.execute("node.wrap", { ids: [root] }, { doc, ...opts })).toThrow(/root/);
    expect(() => registry.execute("node.unwrap", { id: root }, { doc, ...opts })).toThrow(/root/);
    const text = children(doc, ids[0]!)[0]!.id;
    expect(() => registry.execute("node.unwrap", { id: text }, { doc, ...opts })).toThrow(
      /nothing inside/,
    );
  });

  it("wrap then unwrap restores the sibling order for any choice of nodes", async () => {
    await fc.assert(
      fc.property(fc.subarray([0, 1, 2, 3, 4, 5], { minLength: 1 }), (picks) => {
        const { doc, root, ids } = page(6);
        const wrapped = registry.execute(
          "node.wrap",
          { ids: picks.map((i) => ids[i]) },
          { doc, ...opts },
        );
        expect(validate(wrapped.doc)).toEqual([]);
        expect(apply(wrapped.doc, wrapped.inverse)).toEqual(doc);
        const wrapper = (wrapped.result as { id: string }).id;
        const back = registry.execute(
          "node.unwrap",
          { id: wrapper },
          { doc: wrapped.doc, ...opts },
        );
        expect(validate(back.doc)).toEqual([]);
        // The wrapped nodes come back together, where the first of them was.
        const first = Math.min(...picks);
        const rest = ids.filter((_, i) => !picks.includes(i));
        const expected = [...rest];
        expected.splice(
          rest.filter((id) => ids.indexOf(id) < first).length,
          0,
          ...picks.map((i) => ids[i]!),
        );
        expect(order(back.doc, root)).toEqual(expected);
      }),
      { numRuns: 40 },
    );
  });
});
