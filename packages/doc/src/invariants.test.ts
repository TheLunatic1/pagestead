import { type Document, emptyDocument, type Node } from "@pagestead/schema";
import { describe, expect, it } from "vitest";
import { apply, getRecord, validate } from "./index.ts";

function node(id: string, extra: Partial<Node> = {}): Node {
  return {
    id,
    pageId: "p1",
    parentId: "root",
    order: "a0",
    kind: "element",
    tag: "div",
    props: {},
    bindings: {},
    classes: [],
    ...extra,
  };
}

function site(): Document {
  const doc = emptyDocument();
  doc.pages.p1 = { id: "p1", path: "/", title: "Home", meta: {}, rootNodeId: "root" };
  doc.nodes.root = node("root", { parentId: null, tag: "body" });
  return doc;
}

const messages = (doc: Document) =>
  validate(doc).map((issue) => `${issue.table}: ${issue.message}`);

describe("the site record", () => {
  it("is part of an empty document, which is valid", () => {
    const doc = emptyDocument();
    expect(Object.keys(doc.site)).toEqual(["site"]);
    expect(doc.site.site).toEqual({
      id: "site",
      name: "",
      settings: {},
      customCss: {},
      config: {},
    });
    expect(validate(doc)).toEqual([]);
    expect(validate(site())).toEqual([]);
  });

  it("must be there, and be the only one", () => {
    const none = site();
    delete none.site.site;
    expect(messages(none).some((m) => m.startsWith("site:"))).toBe(true);

    const two = site();
    two.site.other = { ...two.site.site!, id: "other" as "site" };
    expect(messages(two).some((m) => m.startsWith("site:"))).toBe(true);

    const noTable = site() as Partial<Document>;
    delete noTable.site;
    expect(validate(noTable as Document).length).toBeGreaterThan(0);
  });

  it("keeps config keys that have a meaning of their own out of the free ones", () => {
    for (const key of ["version", "name", "settings", "breakpoints", "customCss"]) {
      const doc = site();
      doc.site.site!.config[key] = 1;
      expect(
        messages(doc).some((m) => m.startsWith("site:") && m.includes(key)),
        key,
      ).toBe(true);
    }
    const fine = site();
    fine.site.site!.config.siteName = "Acme";
    expect(validate(fine)).toEqual([]);
  });
});

describe("ids", () => {
  it("a node and a class cannot share one", () => {
    const doc = site();
    doc.nodes.n1 = node("n1");
    doc.styleSources.n1 = { id: "n1", kind: "class", name: "card" };
    expect(messages(doc)).toContainEqual(expect.stringContaining("a class has the same id"));
    delete doc.styleSources.n1;
    doc.styleSources.c1 = { id: "c1", kind: "class", name: "card" };
    expect(validate(doc)).toEqual([]);
  });

  it("names of members every object has are not records", () => {
    const doc = site();
    for (const table of ["site", "pages", "nodes", "styleSources", "styles", "tokens"] as const)
      for (const key of ["__proto__", "constructor", "toString", "hasOwnProperty"])
        expect(
          getRecord(doc[table] as Record<string, unknown>, key),
          `${table}/${key}`,
        ).toBeUndefined();
    expect(getRecord(doc.nodes, "root")).toBe(doc.nodes.root);

    // A change aimed at such a key must not reach the prototype, or anything else.
    const before = structuredClone(doc);
    const after = apply(doc, [
      { op: "patch", table: "nodes", id: "__proto__", set: { polluted: true }, unset: [] },
      { op: "del", table: "nodes", id: "constructor" },
      { op: "patch", table: "nodes", id: "root", set: { "props.__proto__": "x" }, unset: [] },
    ]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(doc).toEqual(before);
    expect(Object.getPrototypeOf(after.nodes.root!.props)).toBe(Object.prototype);
    expect(Object.hasOwn(after.nodes.root!.props, "__proto__")).toBe(true);
  });
});

describe("text and comments", () => {
  it("need their text and cannot have children", () => {
    for (const kind of ["text", "comment"] as const) {
      const doc = site();
      doc.nodes.leaf = node("leaf", { kind, tag: undefined, text: "x" });
      expect(validate(doc)).toEqual([]);
      doc.nodes.kid = node("kid", { parentId: "leaf" });
      expect(validate(doc).length, kind).toBeGreaterThan(0);
      delete doc.nodes.kid;
      delete doc.nodes.leaf.text;
      expect(validate(doc).length, kind).toBeGreaterThan(0);
    }
  });
});

describe("components", () => {
  /** A site with a component `card` (frame > box > [title, slot]) and one instance of it. */
  function withCard(): Document {
    const doc = site();
    const m = (id: string, extra: Partial<Node> = {}) => node(id, { pageId: "card", ...extra });
    doc.nodes.frame = m("frame", { parentId: null, tag: "body" });
    doc.nodes.box = m("box", { parentId: "frame" });
    doc.nodes.title = m("title", { parentId: "box" });
    doc.nodes.hole = m("hole", { parentId: "box", order: "a1" });
    doc.components.card = {
      id: "card",
      name: "Card",
      rootNodeId: "frame",
      props: [{ name: "heading", type: "text" }],
      variants: [{ id: "dark", name: "Dark", group: "Style", props: {} }],
      slots: [{ name: "body", nodeId: "hole" }],
    };
    doc.nodes.i1 = node("i1", { kind: "component", tag: "x-card" });
    doc.nodes.f1 = node("f1", {
      parentId: "i1",
      kind: "slot",
      tag: undefined,
      props: { name: "body" },
    });
    doc.nodes.c1 = node("c1", { parentId: "f1" });
    const id = "box.dark|base||color";
    doc.styles[id] = {
      id,
      sourceId: "box.dark",
      breakpointId: "base",
      state: "",
      property: "color",
      value: "white",
    };
    return doc;
  }

  it("accepts a component, an instance, slot content and a variant's styles", () => {
    expect(messages(withCard())).toEqual([]);
  });

  it("reads a document without the table as one without components", () => {
    const { components: _, ...old } = site();
    expect(validate(old as Document)).toEqual([]);
  });

  it("an instance must name a component that exists", () => {
    const doc = withCard();
    doc.nodes.i2 = node("i2", { kind: "component", tag: "x-gone", order: "a5" });
    expect(messages(doc)).toEqual(["nodes: component x-gone is missing"]);
    // A node of that kind with any other tag is not an instance and never was.
    doc.nodes.i2 = node("i2", { kind: "component", tag: "div", order: "a5" });
    expect(messages(doc)).toEqual([]);
  });

  it("slot content must name a slot, once", () => {
    const doc = withCard();
    doc.nodes.f2 = node("f2", {
      parentId: "i1",
      kind: "slot",
      props: { name: "nope" },
      order: "a1",
    });
    doc.nodes.f3 = node("f3", {
      parentId: "i1",
      kind: "slot",
      props: { name: "body" },
      order: "a2",
    });
    doc.nodes.f4 = node("f4", { parentId: "i1", order: "a3" });
    expect(messages(doc)).toEqual([
      "nodes: the component has no slot nope",
      "nodes: slot body is filled twice",
      "nodes: what an instance holds must be in one of its slots",
    ]);
  });

  it("a slot is an element of its own master, and names are unique", () => {
    const doc = withCard();
    doc.components.card = {
      ...doc.components.card!,
      props: [
        { name: "heading", type: "text" },
        { name: "heading", type: "link" },
      ],
      variants: [
        { id: "dark", name: "Dark", group: "Style", props: {} },
        { id: "dark", name: "Again", group: "Style", props: {} },
      ],
      slots: [
        { name: "body", nodeId: "hole" },
        { name: "body", nodeId: "title" },
        { name: "other", nodeId: "c1" },
        { name: "frame", nodeId: "frame" },
      ],
    };
    expect(messages(doc)).toEqual([
      "components: prop heading is listed twice",
      "components: variant dark is listed twice",
      "components: slot body is listed twice",
      "components: slot other is not an element of this component",
      "components: slot frame is not an element of this component",
    ]);
  });

  it("a component has one root element, a root of its own, and an id no page has", () => {
    let doc = withCard();
    doc.nodes.second = node("second", { pageId: "card", parentId: "frame", order: "a1" });
    expect(messages(doc)).toEqual(["components: a component has exactly one root element"]);
    doc = withCard();
    doc.components.card = { ...doc.components.card!, rootNodeId: "root" };
    expect(messages(doc)).toContain("components: root node does not belong to this component");
    doc = withCard();
    doc.pages.card = { id: "card", path: "/card", title: "", meta: {}, rootNodeId: "root" };
    expect(messages(doc)).toContain("components: a page has the same id");
  });

  it("a component cannot contain itself, directly or through another", () => {
    const inCard = (id: string, tag: string) =>
      node(id, { pageId: "card", parentId: "title", kind: "component", tag });
    const direct = withCard();
    direct.nodes.self = inCard("self", "x-card");
    expect(messages(direct)).toEqual(["components: the component contains itself"]);

    const withOuter = () => {
      const doc = withCard();
      doc.nodes.oframe = node("oframe", { pageId: "outer", parentId: null, tag: "body" });
      doc.nodes.obox = node("obox", {
        pageId: "outer",
        parentId: "oframe",
        kind: "component",
        tag: "x-card",
      });
      doc.components.outer = {
        id: "outer",
        name: "Outer",
        rootNodeId: "oframe",
        props: [],
        variants: [],
        slots: [],
      };
      return doc;
    };
    expect(messages(withOuter())).toEqual([]);
    const loop = withOuter();
    loop.nodes.back = inCard("back", "x-outer");
    expect(messages(loop)).toEqual([
      "components: the component contains itself",
      "components: the component contains itself",
    ]);
  });

  it("a style needs a source: a variant that is gone is not one", () => {
    const doc = withCard();
    doc.components.card = { ...doc.components.card!, variants: [] };
    expect(messages(doc)).toEqual(["styles: style source is missing"]);
  });
});
