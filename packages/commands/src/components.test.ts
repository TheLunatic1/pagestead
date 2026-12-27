import {
  apply,
  children,
  componentOf,
  componentRoot,
  instancesOf,
  slotFills,
  subtree,
  validate,
} from "@pagestead/doc";
import { type Document, emptyDocument, variantSourceId } from "@pagestead/schema";
import { canonicalize, parseSite, serializeSite } from "@pagestead/source";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { CommandError, createRegistry, type ExecuteResult } from "./index.ts";

const registry = createRegistry();
const actor = { kind: "user", id: "test" } as const;

function run(doc: Document, name: string, input: unknown): ExecuteResult {
  const result = registry.execute(name, input, { doc, actor, permissions: "*" });
  // Every command is undone exactly by its inverse.
  expect(apply(result.doc, result.inverse)).toEqual(doc);
  return result;
}

const idOf = (r: ExecuteResult, key = "id") => (r.result as Record<string, string>)[key]!;

/** A page with a card: `section > (h3 > text, div.body > p > text, a > text)`. */
function site() {
  let r = run(emptyDocument(), "page.create", { path: "/", title: "Home" });
  const root = (r.result as { rootNodeId: string }).rootNodeId;
  r = run(r.doc, "node.insert", {
    parentId: root,
    node: {
      tag: "section",
      styles: { padding: "24px", background: "white" },
      styleRules: [{ breakpointId: "mobile", declarations: { padding: "8px" } }],
      children: [
        { tag: "h3", text: "Title" },
        { tag: "div", children: [{ tag: "p", text: "Body" }] },
        { tag: "a", props: { href: "/more" }, text: "More" },
      ],
    },
  });
  const section = idOf(r);
  const [h3, body, link] = children(r.doc, section).map((n) => n.id) as [string, string, string];
  return { doc: r.doc, root, section, h3, body, link };
}

function card() {
  const s = site();
  let r = run(s.doc, "component.create", { name: "Card", nodeId: s.section });
  const first = idOf(r, "instanceId");
  r = run(r.doc, "component.bindProp", {
    id: "card",
    nodeId: s.h3,
    target: "text",
    prop: { name: "heading", type: "text" },
  });
  r = run(r.doc, "component.bindProp", {
    id: "card",
    nodeId: s.link,
    target: "href",
    prop: { name: "link", type: "link" },
  });
  r = run(r.doc, "component.addSlot", { id: "card", nodeId: s.body, name: "body" });
  r = run(r.doc, "component.addVariant", { id: "card", name: "Featured" });
  r = run(r.doc, "style.set", {
    sourceId: variantSourceId(s.section, "featured"),
    declarations: { background: "black" },
  });
  return { ...s, doc: r.doc, first };
}

function roundTrips(doc: Document): void {
  expect(validate(doc)).toEqual([]);
  const files = serializeSite(doc);
  const back = parseSite(files);
  expect(back).toEqual(canonicalize(doc));
  expect(serializeSite(back)).toEqual(files);
}

describe("component commands", () => {
  it("saves a selection as a component: it becomes the first instance", () => {
    const s = site();
    const r = run(s.doc, "component.create", { name: "Card", nodeId: s.section });
    expect(r.result).toMatchObject({ id: "card", rootId: s.section });
    const component = r.doc.components.card!;
    expect(componentRoot(r.doc, component)?.id).toBe(s.section);
    const instance = r.doc.nodes[idOf(r, "instanceId")]!;
    expect(instance).toMatchObject({ kind: "component", tag: "x-card", parentId: s.root });
    expect(componentOf(r.doc, instance)?.id).toBe("card");
    // The nodes moved with their styles; nothing was copied.
    expect(subtree(r.doc, s.section).every((n) => n.pageId === "card")).toBe(true);
    expect(Object.values(r.doc.styles).filter((d) => d.sourceId === s.section)).toHaveLength(3);
    roundTrips(r.doc);
  });

  it("creates an empty component, and ids avoid pages and each other", () => {
    let r = run(site().doc, "component.create", { name: "Index" });
    expect(idOf(r)).toBe("index");
    r = run(r.doc, "component.create", { name: "Index" });
    expect(idOf(r)).toBe("index-2");
    expect(() => run(r.doc, "component.create", { name: "Again", id: "index" })).toThrow(
      /already in use/,
    );
    r = run(r.doc, "component.create", { name: "Ünïcode & more!" });
    expect(idOf(r)).toBe("unicode-more");
    roundTrips(r.doc);
  });

  it("refuses a page root, text and slot content", () => {
    const c = card();
    expect(() => run(c.doc, "component.create", { name: "X", nodeId: c.root })).toThrow(
      CommandError,
    );
    // The instance that was there when the slot was made got its copy of the content.
    expect(slotFills(c.doc, c.first).get("body")).toBeDefined();
    const placed = run(c.doc, "instance.insert", { componentId: "card", parentId: c.root });
    const slot = slotFills(placed.doc, idOf(placed)).get("body")!;
    expect(() => run(placed.doc, "component.create", { name: "X", nodeId: slot.id })).toThrow(
      /slot/,
    );
  });

  it("renames and duplicates with variants, slots and styles", () => {
    const c = card();
    let r = run(c.doc, "component.rename", { id: "card", name: "Tile" });
    expect(r.doc.components.card!.name).toBe("Tile");
    r = run(r.doc, "component.duplicate", { id: "card" });
    const copy = r.doc.components[idOf(r)]!;
    expect(copy.name).toBe("Tile copy");
    expect(copy.props).toEqual(r.doc.components.card!.props);
    const copyRoot = componentRoot(r.doc, copy)!;
    expect(copyRoot.id).not.toBe(c.section);
    expect(
      r.doc.styles[`${variantSourceId(copyRoot.id, "featured")}|base||background`]?.value,
    ).toBe("black");
    expect(r.doc.nodes[copy.slots[0]!.nodeId]?.pageId).toBe(copy.id);
    roundTrips(r.doc);
  });

  it("places instances with props and variants; slots start with the master's content", () => {
    const c = card();
    const r = run(c.doc, "instance.insert", {
      componentId: "card",
      parentId: c.root,
      props: { heading: "Hello" },
      variants: ["featured"],
    });
    const instance = r.doc.nodes[idOf(r)]!;
    expect(instance.props).toEqual({ heading: "Hello", variant: "featured" });
    const fill = slotFills(r.doc, instance.id).get("body")!;
    const [p] = children(r.doc, fill.id);
    expect(p?.tag).toBe("p");
    expect(p?.pageId).toBe(instance.pageId);
    expect(children(r.doc, p!.id)[0]?.text).toBe("Body");
    expect(() =>
      run(c.doc, "instance.insert", { componentId: "card", parentId: c.root, props: { x: "1" } }),
    ).toThrow(/no prop/);
    expect(() =>
      run(c.doc, "instance.insert", { componentId: "card", parentId: c.root, variants: ["no"] }),
    ).toThrow(/no variant/);
    roundTrips(r.doc);
  });

  it("sets and resets props, variants and own styles of an instance", () => {
    const c = card();
    let r = run(c.doc, "instance.setProp", { id: c.first, props: { heading: "Mine", link: "/x" } });
    r = run(r.doc, "instance.setVariant", { id: c.first, variantId: "featured" });
    r = run(r.doc, "style.set", { sourceId: c.first, declarations: { margin: "4px" } });
    expect(r.doc.nodes[c.first]!.props).toEqual({
      heading: "Mine",
      link: "/x",
      variant: "featured",
    });
    r = run(r.doc, "instance.setProp", { id: c.first, props: { heading: null } });
    expect(r.doc.nodes[c.first]!.props).toEqual({ link: "/x", variant: "featured" });
    r = run(r.doc, "instance.setVariant", { id: c.first, variantId: null, group: "Style" });
    expect(r.doc.nodes[c.first]!.props).toEqual({ link: "/x" });
    r = run(r.doc, "instance.reset", { id: c.first, props: "all", styles: true });
    expect(r.doc.nodes[c.first]!.props).toEqual({});
    expect(Object.values(r.doc.styles).some((d) => d.sourceId === c.first)).toBe(false);
    expect(() => run(r.doc, "instance.setProp", { id: c.first, props: { nope: "1" } })).toThrow(
      /no prop/,
    );
  });

  it("keeps one variant per group", () => {
    const c = card();
    let r = run(c.doc, "component.addVariant", { id: "card", name: "Plain" });
    r = run(r.doc, "component.addVariant", { id: "card", name: "Small", group: "Size" });
    r = run(r.doc, "instance.setVariant", { id: c.first, variantId: "small" });
    r = run(r.doc, "instance.setVariant", { id: c.first, variantId: "featured" });
    expect(r.doc.nodes[c.first]!.props.variant).toBe("featured small");
    r = run(r.doc, "instance.setVariant", { id: c.first, variantId: "plain" });
    expect(r.doc.nodes[c.first]!.props.variant).toBe("plain small");
    r = run(r.doc, "component.updateVariant", { id: "card", variantId: "small", name: "Compact" });
    expect(r.doc.components.card!.variants.find((v) => v.id === "small")?.name).toBe("Compact");
    r = run(r.doc, "component.removeVariant", { id: "card", variantId: "plain" });
    expect(r.doc.nodes[c.first]!.props.variant).toBe("small");
    r = run(r.doc, "component.removeVariant", { id: "card", variantId: "featured" });
    expect(Object.values(r.doc.styles).some((d) => d.sourceId.endsWith(".featured"))).toBe(false);
    roundTrips(r.doc);
  });

  it("removing a prop or a slot cleans the master and every instance", () => {
    const c = card();
    let r = run(c.doc, "instance.insert", {
      componentId: "card",
      parentId: c.root,
      props: { heading: "Hello", link: "/a" },
    });
    const placed = idOf(r);
    r = run(r.doc, "component.setProps", { id: "card", props: [{ name: "link", type: "link" }] });
    expect(r.doc.nodes[placed]!.props).toEqual({ link: "/a" });
    expect(Object.values(r.doc.nodes).some((n) => n.bindings.text === "props.heading")).toBe(false);
    r = run(r.doc, "component.unbindProp", { id: "card", nodeId: c.link, target: "href" });
    expect(r.doc.components.card!.props).toEqual([]);
    expect(r.doc.nodes[placed]!.props).toEqual({});
    r = run(r.doc, "component.removeSlot", { id: "card", name: "body" });
    expect(children(r.doc, placed)).toEqual([]);
    roundTrips(r.doc);
  });

  it("deleting a master node takes its slot and its variant styles with it", () => {
    const c = card();
    let r = run(c.doc, "style.set", {
      sourceId: variantSourceId(c.body, "featured"),
      declarations: { color: "red" },
    });
    r = run(r.doc, "node.remove", { id: c.body });
    expect(r.doc.components.card!.slots).toEqual([]);
    expect(children(r.doc, c.first)).toEqual([]);
    expect(validate(r.doc)).toEqual([]);
    const flat = run(c.doc, "node.unwrap", { id: c.body });
    expect(flat.doc.components.card!.slots).toEqual([]);
    expect(children(flat.doc, c.first)).toEqual([]);
    expect(() => run(r.doc, "node.remove", { id: c.section })).toThrow(/the component itself/);
  });

  it("a token renamed or deleted is followed into the values components are given", () => {
    const c = card();
    let r = run(c.doc, "token.create", { name: "brand", kind: "color", value: "#f00" });
    r = run(r.doc, "component.setProps", {
      id: "card",
      props: [...r.doc.components.card!.props, { name: "tone", type: "color" }],
    });
    r = run(r.doc, "component.updateVariant", {
      id: "card",
      variantId: "featured",
      props: { tone: "var(--brand)" },
    });
    r = run(r.doc, "instance.setProp", { id: c.first, props: { tone: "var(--brand)" } });
    const token = Object.values(r.doc.tokens).find((entry) => entry.name === "brand")!;
    const renamed = run(r.doc, "token.rename", { id: token.id, name: "main" }).doc;
    expect(renamed.nodes[c.first]!.props.tone).toBe("var(--main)");
    expect(renamed.components.card!.variants[0]!.props.tone).toBe("var(--main)");
    expect(() => run(r.doc, "token.remove", { id: token.id })).toThrow(/used in 2 places/);
    const gone = run(r.doc, "token.remove", { id: token.id, inUse: "detach" }).doc;
    expect(gone.nodes[c.first]!.props.tone).toBe("#f00");
  });

  it("removes a slot when one instance sits in that slot of another", () => {
    const c = card();
    const body = slotFills(c.doc, c.first).get("body")!;
    const nested = run(c.doc, "instance.insert", { componentId: "card", parentId: body.id });
    for (const [name, input] of [
      ["component.removeSlot", { id: "card", name: "body" }],
      ["node.remove", { id: c.body }],
    ] as const) {
      const done = run(nested.doc, name, input);
      expect(children(done.doc, c.first)).toEqual([]);
      expect(Object.values(done.doc.nodes).filter((n) => n.kind === "slot")).toEqual([]);
      roundTrips(done.doc);
    }
  });

  it("keeps one outer element in a master, and says so", () => {
    const c = card();
    const frame = c.doc.components.card!.rootNodeId;
    const one = /one outer element/;
    expect(() => run(c.doc, "node.insert", { parentId: frame, node: { tag: "p" } })).toThrow(one);
    expect(() => run(c.doc, "node.duplicate", { id: c.section })).toThrow(one);
    expect(() => run(c.doc, "node.move", { id: c.h3, parentId: frame, index: 0 })).toThrow(one);
    expect(() => run(c.doc, "node.unwrap", { id: c.section })).toThrow(one);
    const wrapped = run(c.doc, "node.wrap", { ids: [c.section], tag: "div" });
    expect(children(wrapped.doc, frame).map((n) => n.tag)).toEqual(["div"]);
    roundTrips(run(wrapped.doc, "node.unwrap", { id: idOf(wrapped) }).doc);
  });

  it("a copy of a master node looks like it in every variant", () => {
    const c = card();
    const styled = run(c.doc, "style.set", {
      sourceId: variantSourceId(c.h3, "featured"),
      declarations: { color: "red" },
    });
    const copy = run(styled.doc, "node.duplicate", { id: c.h3 });
    expect(
      Object.values(copy.doc.styles).filter(
        (style) => style.sourceId === variantSourceId(idOf(copy), "featured"),
      ),
    ).toMatchObject([{ property: "color", value: "red" }]);
  });

  it("detaches an instance into plain elements that hold its values", () => {
    const c = card();
    let r = run(c.doc, "instance.insert", {
      componentId: "card",
      parentId: c.root,
      props: { heading: "Hello", link: "/go" },
      variants: ["featured"],
    });
    const id = idOf(r);
    r = run(r.doc, "style.set", { sourceId: id, declarations: { padding: "1px" } });
    const fill = slotFills(r.doc, id).get("body")!;
    const kept = children(r.doc, fill.id)[0]!.id;
    r = run(r.doc, "instance.detach", { id });
    const node = r.doc.nodes[id]!;
    expect(node).toMatchObject({
      kind: "element",
      tag: "section",
      pageId: r.doc.nodes[c.root]!.pageId,
    });
    const [h3, body, link] = children(r.doc, id);
    expect(children(r.doc, h3!.id)[0]).toMatchObject({ text: "Hello", bindings: {} });
    expect(link).toMatchObject({ props: { href: "/go" }, bindings: {} });
    expect(children(r.doc, body!.id).map((n) => n.id)).toEqual([kept]);
    expect(r.doc.nodes[fill.id]).toBeUndefined();
    const style = (property: string, bp = "base") =>
      r.doc.styles[`${id}|${bp}||${property}`]?.value;
    // The variant beats the master, and what the instance set itself beats both.
    expect(style("background")).toBe("black");
    expect(style("padding")).toBe("1px");
    expect(style("padding", "mobile")).toBe("8px");
    expect(instancesOf(r.doc, "card").map((n) => n.id)).toEqual([c.first]);
    roundTrips(r.doc);
  });

  it("deletes a component in use only by detaching, and leaves nothing behind", () => {
    const c = card();
    expect(() => run(c.doc, "component.remove", { id: "card" })).toThrow(/used 1 time/);
    const r = run(c.doc, "component.remove", { id: "card", inUse: "detach" });
    expect(r.doc.components).toEqual({});
    expect(r.result).toEqual({ detached: 1 });
    expect(r.doc.nodes[c.first]).toMatchObject({ kind: "element", tag: "section" });
    expect(Object.values(r.doc.nodes).every((n) => n.pageId !== "card")).toBe(true);
    expect(validate(r.doc)).toEqual([]);
    const unused = run(c.doc, "node.remove", { id: c.first });
    expect(run(unused.doc, "component.remove", { id: "card" }).doc.components).toEqual({});
  });

  it("swaps an instance to another component, keeping what both have", () => {
    const c = card();
    let r = run(c.doc, "component.duplicate", { id: "card", name: "Tile" });
    r = run(r.doc, "component.setProps", {
      id: "tile",
      props: [{ name: "heading", type: "text" }],
    });
    r = run(r.doc, "instance.insert", {
      componentId: "card",
      parentId: c.root,
      props: { heading: "Hi", link: "/a" },
      variants: ["featured"],
    });
    const id = idOf(r);
    r = run(r.doc, "instance.swap", { id, componentId: "tile" });
    expect(r.doc.nodes[id]).toMatchObject({
      tag: "x-tile",
      props: { heading: "Hi", variant: "featured" },
    });
    expect(slotFills(r.doc, id).has("body")).toBe(true);
    roundTrips(r.doc);
  });

  it("refuses a component inside itself, directly or through another", () => {
    const c = card();
    expect(() =>
      run(c.doc, "instance.insert", { componentId: "card", parentId: c.section }),
    ).toThrow(/contains/);
    let r = run(c.doc, "component.create", { name: "Outer" });
    const outerRoot = idOf(r, "rootId");
    r = run(r.doc, "instance.insert", { componentId: "card", parentId: outerRoot });
    expect(() =>
      run(r.doc, "instance.insert", { componentId: "outer", parentId: c.section }),
    ).toThrow(/contains/);
    expect(() => run(r.doc, "instance.insert", { componentId: "nope", parentId: c.root })).toThrow(
      /does not exist/,
    );
    roundTrips(r.doc);
  });
});

// ---------------------------------------------------------------------------

type Step = { kind: string; a: number; b: number; text: string };

const step: fc.Arbitrary<Step> = fc.record({
  kind: fc.constantFrom(
    "create",
    "createEmpty",
    "insert",
    "insertNode",
    "setProp",
    "setVariant",
    "reset",
    "detach",
    "swap",
    "bind",
    "unbind",
    "addVariant",
    "removeVariant",
    "variantStyle",
    "addSlot",
    "removeSlot",
    "duplicate",
    "duplicateNode",
    "unwrapNode",
    "remove",
    "removeNode",
    "rename",
    "style",
  ),
  a: fc.nat(),
  b: fc.nat(),
  text: fc.constantFrom("Card", "Button", "hero", "A b", "x"),
});

const pick = <T>(list: readonly T[], n: number): T | undefined =>
  list.length === 0 ? undefined : list[n % list.length];

/** Turn a step into a command against the document as it is, or nothing when it has no target. */
function command(doc: Document, s: Step): [string, unknown] | undefined {
  const components = Object.values(doc.components);
  const component = pick(components, s.a);
  const elements = Object.values(doc.nodes).filter(
    (n) => n.kind === "element" && n.parentId !== null,
  );
  const node = pick(elements, s.b);
  const instance = pick(
    Object.values(doc.nodes).filter((n) => componentOf(doc, n)),
    s.b,
  );
  const master = component
    ? pick(
        subtree(doc, component.rootNodeId).filter((n) => n.parentId !== null && n.kind !== "text"),
        s.b,
      )
    : undefined;
  switch (s.kind) {
    case "create":
      return node && ["component.create", { name: s.text, nodeId: node.id }];
    case "createEmpty":
      return ["component.create", { name: s.text }];
    case "insert":
      return (
        component && node && ["instance.insert", { componentId: component.id, parentId: node.id }]
      );
    case "insertNode":
      return node && ["node.insert", { parentId: node.id, node: { tag: "p", text: s.text } }];
    case "setProp": {
      const prop = instance && pick(componentOf(doc, instance)!.props, s.a);
      return prop && ["instance.setProp", { id: instance.id, props: { [prop.name]: s.text } }];
    }
    case "setVariant": {
      const variant = instance && pick(componentOf(doc, instance)!.variants, s.a);
      return variant && ["instance.setVariant", { id: instance.id, variantId: variant.id }];
    }
    case "reset":
      return (
        instance && [
          "instance.reset",
          { id: instance.id, props: "all", variants: true, styles: true },
        ]
      );
    case "detach":
      return instance && ["instance.detach", { id: instance.id }];
    case "swap":
      return (
        instance && component && ["instance.swap", { id: instance.id, componentId: component.id }]
      );
    case "bind":
      return (
        master && [
          "component.bindProp",
          {
            id: component!.id,
            nodeId: master.id,
            target: s.a % 2 ? "title" : "show",
            prop: { name: `p${s.a % 3}`, type: s.a % 2 ? "text" : "boolean" },
          },
        ]
      );
    case "unbind":
      return (
        master && [
          "component.unbindProp",
          { id: component!.id, nodeId: master.id, target: s.a % 2 ? "title" : "show" },
        ]
      );
    case "addVariant":
      return (
        component && [
          "component.addVariant",
          { id: component.id, name: s.text, group: s.b % 2 ? "Size" : "Style" },
        ]
      );
    case "removeVariant": {
      const variant = component && pick(component.variants, s.b);
      return variant && ["component.removeVariant", { id: component!.id, variantId: variant.id }];
    }
    case "variantStyle": {
      const variant = component && pick(component.variants, s.a);
      return (
        variant &&
        master && [
          "style.set",
          { sourceId: variantSourceId(master.id, variant.id), declarations: { color: s.text } },
        ]
      );
    }
    case "addSlot":
      return (
        master && [
          "component.addSlot",
          { id: component!.id, nodeId: master.id, name: `s${s.a % 3}` },
        ]
      );
    case "removeSlot": {
      const slot = component && pick(component.slots, s.b);
      return slot && ["component.removeSlot", { id: component!.id, name: slot.name }];
    }
    case "duplicate":
      return component && ["component.duplicate", { id: component.id }];
    case "remove":
      return (
        component && [
          "component.remove",
          { id: component.id, inUse: s.b % 2 ? "detach" : "refuse" },
        ]
      );
    case "duplicateNode":
      return node && ["node.duplicate", { id: node.id }];
    case "unwrapNode":
      return node && ["node.unwrap", { id: node.id }];
    case "removeNode":
      return node && ["node.remove", { id: node.id }];
    case "rename":
      return component && ["component.rename", { id: component.id, name: s.text }];
    case "style":
      return (
        node && [
          "style.set",
          {
            sourceId: node.id,
            breakpointId: s.a % 2 ? "base" : "mobile",
            declarations: { margin: "1px" },
          },
        ]
      );
    default:
      return undefined;
  }
}

describe("component commands, any sequence", () => {
  it("keeps the document valid, undoes exactly, and survives the trip through files", async () => {
    await fc.assert(
      fc.property(fc.array(step, { minLength: 1, maxLength: 30 }), (steps) => {
        let doc = site().doc;
        for (const s of steps) {
          const next = command(doc, s);
          if (!next) continue;
          let result: ExecuteResult;
          try {
            result = registry.execute(next[0], next[1], { doc, actor, permissions: "*" });
          } catch (error) {
            // A refusal is fine; anything else is a bug.
            if (!(error instanceof CommandError)) throw error;
            expect(["rejected", "invalid_result"], `${next[0]}: ${error.message}`).toContain(
              error.code,
            );
            continue;
          }
          expect(validate(result.doc)).toEqual([]);
          expect(apply(result.doc, result.inverse)).toEqual(doc);
          doc = result.doc;
        }
        const files = serializeSite(doc);
        const back = parseSite(files);
        expect(back).toEqual(canonicalize(doc));
        expect(serializeSite(back)).toEqual(files);
      }),
      { numRuns: 300 },
    );
  }, 120_000);
});
