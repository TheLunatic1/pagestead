import { canDrop, isSamePlace, moveIndex } from "@pagestead/canvas-protocol";
import { createRegistry } from "@pagestead/commands";
import { children, validate } from "@pagestead/doc";
import { type Document, emptyDocument } from "@pagestead/schema";
import { describe, expect, it } from "vitest";
import { flattenTree, layerDrop } from "./layers-tree.ts";

const registry = createRegistry();

function build(): { doc: Document; root: string; ids: Record<string, string> } {
  let doc = emptyDocument();
  const run = (name: string, input: unknown) => {
    const result = registry.execute(name, input, {
      doc,
      actor: { kind: "system", id: "test" },
      permissions: "*",
    });
    doc = result.doc;
    return result.result as Record<string, string>;
  };
  const root = run("page.create", { path: "/" }).rootNodeId!;
  const section = run("node.insert", { parentId: root, node: { tag: "section" } }).id!;
  const heading = run("node.insert", { parentId: section, node: { tag: "h1", text: "Hello" } }).id!;
  const box = run("node.insert", { parentId: section, node: { tag: "div" } }).id!;
  const image = run("node.insert", { parentId: box, node: { tag: "img" } }).id!;
  const footer = run("node.insert", { parentId: root, node: { tag: "footer" } }).id!;
  return { doc, root, ids: { section, heading, box, image, footer } };
}

describe("drop validity", () => {
  const { doc, root, ids } = build();
  const text = children(doc, ids.heading!)[0]!.id;
  it("refuses a node's own subtree", () => {
    expect(canDrop(doc, ids.section!, ids.section!)).toBe(false);
    expect(canDrop(doc, ids.section!, ids.box!)).toBe(false);
    expect(canDrop(doc, ids.box!, ids.section!)).toBe(true);
  });
  it("refuses text nodes, void elements and text elements as parents", () => {
    expect(canDrop(doc, ids.footer!, text)).toBe(false);
    expect(canDrop(doc, ids.footer!, ids.image!)).toBe(false);
    expect(canDrop(doc, ids.footer!, ids.heading!)).toBe(false);
    expect(canDrop(doc, null, ids.image!)).toBe(false);
    expect(canDrop(doc, null, root)).toBe(true);
  });
  it("never moves the page root", () => {
    expect(canDrop(doc, root, ids.box!)).toBe(false);
  });
  it("knows when a move changes nothing, and converts indexes for node.move", () => {
    expect(isSamePlace(doc, ids.heading!, ids.section!, 0)).toBe(true);
    expect(isSamePlace(doc, ids.heading!, ids.section!, 1)).toBe(true);
    expect(isSamePlace(doc, ids.heading!, ids.section!, 2)).toBe(false);
    expect(moveIndex(doc, ids.heading!, ids.section!, 2)).toBe(1);
    expect(moveIndex(doc, ids.box!, ids.section!, 0)).toBe(0);
    expect(moveIndex(doc, ids.heading!, root, 2)).toBe(2);
  });
});

describe("flattenTree", () => {
  const { doc, root, ids } = build();
  it("lists rows depth first and hides lone text children", () => {
    const rows = flattenTree(doc, root, new Set());
    expect(rows.map((r) => r.id)).toEqual([
      root,
      ids.section,
      ids.heading,
      ids.box,
      ids.image,
      ids.footer,
    ]);
    expect(rows.map((r) => r.depth)).toEqual([0, 1, 2, 2, 3, 1]);
    expect(rows[2]!.expandable).toBe(false);
  });
  it("skips collapsed subtrees", () => {
    const rows = flattenTree(doc, root, new Set([ids.section!]));
    expect(rows.map((r) => r.id)).toEqual([root, ids.section, ids.footer]);
  });
});

describe("layerDrop", () => {
  const { doc, root, ids } = build();
  it("drops inside containers from the middle of a row", () => {
    expect(layerDrop(doc, ids.heading!, ids.box!, 0.5)).toEqual({
      target: { parentId: ids.box, index: 1 },
      rowId: ids.box,
      mode: "inside",
    });
    expect(layerDrop(doc, ids.heading!, root, 0.1)?.target).toEqual({ parentId: root, index: 2 });
  });
  it("drops beside leaves and at row edges", () => {
    expect(layerDrop(doc, ids.footer!, ids.heading!, 0.5)?.target).toEqual({
      parentId: ids.section,
      index: 1,
    });
    expect(layerDrop(doc, ids.footer!, ids.heading!, 0.2)?.target).toEqual({
      parentId: ids.section,
      index: 0,
    });
    expect(layerDrop(doc, ids.footer!, ids.box!, 0.9)?.target).toEqual({
      parentId: ids.section,
      index: 2,
    });
  });
  it("refuses invalid and pointless drops", () => {
    expect(layerDrop(doc, ids.section!, ids.box!, 0.5)).toBeNull();
    expect(layerDrop(doc, ids.section!, ids.section!, 0.5)).toBeNull();
    expect(layerDrop(doc, ids.heading!, ids.box!, 0.1)).toBeNull();
    expect(layerDrop(doc, ids.footer!, ids.image!, 0.5)?.target).toEqual({
      parentId: ids.box,
      index: 1,
    });
  });
  it("produces moves the command layer accepts", () => {
    const drop = layerDrop(doc, ids.footer!, ids.box!, 0.5)!;
    const result = registry.execute(
      "node.move",
      {
        id: ids.footer,
        parentId: drop.target.parentId,
        index: moveIndex(doc, ids.footer!, drop.target.parentId, drop.target.index),
      },
      { doc, actor: { kind: "system", id: "test" }, permissions: "*" },
    );
    expect(validate(result.doc)).toEqual([]);
    expect(children(result.doc, ids.box!).map((n) => n.id)).toEqual([ids.image, ids.footer]);
  });
});
