import { createRegistry } from "@pagestead/commands";
import { emptyDocument } from "@pagestead/schema";
import { defineProps, type PropSchema as SdkSchema } from "@pagestead/sdk";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  type ComponentInfo,
  defaultProps,
  PropSchema,
  parseFromCanvas,
  parseToCanvas,
  slotTags,
  type ToCanvas,
  wrap,
} from "./index.ts";
import { acceptsChildren, canDrop } from "./rules.ts";

const schema = defineProps({
  title: { type: "text", default: "Hello" },
  tone: { type: "select", options: ["light", "dark"] },
  count: { type: "number", default: 3, min: 0 },
  featured: { type: "boolean", default: false },
});

const info = (tag: string, extra: Partial<ComponentInfo> = {}): ComponentInfo => ({
  tag,
  name: tag,
  file: `code/components/${tag}.tsx`,
  props: {},
  slot: false,
  ...extra,
});

describe("component prop schemas", () => {
  it("accepts exactly what the SDK lets an author write", () => {
    expect(PropSchema.parse(schema)).toEqual(schema);
    // The wire form and the authoring types describe the same thing.
    expectTypeOf<PropSchema>().toExtend<SdkSchema>();
  });

  it("rejects definitions the Inspector could not draw", () => {
    expect(PropSchema.safeParse({ a: { type: "color" } }).success).toBe(false);
    expect(PropSchema.safeParse({ a: { type: "select", options: [] } }).success).toBe(false);
    expect(PropSchema.safeParse({ a: { type: "number", default: "3" } }).success).toBe(false);
  });

  it("starts a new node with the declared defaults only", () => {
    expect(defaultProps(PropSchema.parse(schema))).toEqual({
      title: "Hello",
      count: 3,
      featured: false,
    });
  });
});

describe("component messages", () => {
  it("carries the component list to the canvas and the loaded version back", () => {
    const message: ToCanvas = {
      type: "components",
      version: 4,
      module: "/_code/canvas-abc.js",
      components: [info("c-card", { slot: true, props: PropSchema.parse(schema) })],
    };
    expect(parseToCanvas(wrap(message))).toEqual(message);
    const loaded = { type: "componentsLoaded", version: 4, ms: 12.5 } as const;
    expect(parseFromCanvas(wrap(loaded))).toEqual(loaded);
  });
});

describe("dropping into code components", () => {
  const registry = createRegistry();
  let doc = emptyDocument();
  const run = (name: string, input: unknown) => {
    const done = registry.execute(name, input, {
      doc,
      actor: { kind: "system", id: "test" },
      permissions: "*",
    });
    doc = done.doc;
    return done.result as { id: string; rootNodeId: string };
  };
  const root = run("page.create", { path: "/", title: "Home" }).rootNodeId;
  const insert = (node: unknown, parentId = root) => run("node.insert", { parentId, node }).id;
  const card = insert({ kind: "code-component", tag: "c-card" });
  const counter = insert({ kind: "code-component", tag: "c-counter" });
  const filled = insert({ kind: "code-component", tag: "c-legacy", children: [{ tag: "p" }] });
  const box = insert({ tag: "div" });

  const slots = slotTags([
    info("c-card", { slot: true }),
    info("c-counter"),
    info("c-broken", { slot: true, error: { file: "code/components/Broken.tsx", message: "x" } }),
  ]);

  it("lets elements into a component that draws its children, and into no other", () => {
    expect([...slots]).toEqual(["c-card"]);
    expect(acceptsChildren(doc, card, { slots })).toBe(true);
    expect(acceptsChildren(doc, counter, { slots })).toBe(false);
    expect(canDrop(doc, box, card, { slots })).toBe(true);
    expect(canDrop(doc, box, counter, { slots })).toBe(false);
  });

  it("knows nothing about components without the list, so refuses", () => {
    expect(acceptsChildren(doc, card)).toBe(false);
  });

  it("keeps a component that already holds elements open, so they can be moved", () => {
    expect(acceptsChildren(doc, filled)).toBe(true);
  });
});
