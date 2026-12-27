import type { BatchStep, NodeInput } from "@pagestead/commands";
import { BASE_BREAKPOINT, type ComponentProp, type Document } from "@pagestead/schema";
import type { LibraryItem } from "./build.ts";
import { ELEMENTS } from "./elements.ts";
import { SECTIONS } from "./sections/index.ts";

/**
 * Built-in items offered as real components: one master in the site, an instance wherever
 * it is used. The component is made the first time one is placed, from the same item the
 * Add panel inserts as a template, so both look alike.
 */
export interface StarterComponent {
  /** The id the component gets in the site; one that exists already is used as it is. */
  id: string;
  name: string;
  previewWidth: number;
  /** The master, as `node.insert` input, with its props bound. */
  node: NodeInput;
  props: ComponentProp[];
  /** Slot name -> child positions from the root, as `component.addSlot` takes them. */
  slots: { name: string; path: number[] }[];
  variants: { name: string; group: string; rootStyles: RootStyle[] }[];
}

interface RootStyle {
  breakpointId: string;
  state: string;
  declarations: Record<string, string>;
}

function item(id: string): LibraryItem {
  const found = [...ELEMENTS, ...SECTIONS].find((entry) => entry.id === id);
  if (!found) throw new Error(`library item ${id} is gone; a starter component is made from it`);
  return found;
}

/** An element's text as a text node bound to a prop: what the item says is the default. */
function textProp(node: NodeInput, prop: string): NodeInput {
  const { text, ...rest } = node;
  return { ...rest, children: [{ text: text ?? "", bindings: { text: `props.${prop}` } }] };
}

function attributeProp(node: NodeInput, attribute: string, prop: string): NodeInput {
  return { ...node, bindings: { ...node.bindings, [attribute]: `props.${prop}` } };
}

/** `node` with the child at `path` replaced by what `change` makes of it. */
function at(node: NodeInput, path: readonly number[], change: (n: NodeInput) => NodeInput) {
  const [index, ...rest] = path;
  if (index === undefined) return change(node);
  const kids = [...(node.children ?? [])];
  const kid = kids[index];
  if (!kid) throw new Error("a starter component points at a child its item does not have");
  kids[index] = at(kid, rest, change);
  return { ...node, children: kids };
}

/** A node's own styles, by `<breakpoint>|<state>`. */
export function declarationsByRule(node: NodeInput): Map<string, Record<string, string>> {
  const out = new Map<string, Record<string, string>>([[`${BASE_BREAKPOINT}|`, node.styles ?? {}]]);
  for (const rule of node.styleRules ?? [])
    out.set(`${rule.breakpointId ?? BASE_BREAKPOINT}|${rule.state ?? ""}`, rule.declarations);
  return out;
}

/**
 * What turns the look of `base` into the look of `other`, as rules laid over it. A
 * property only `base` declares is set back to its initial value; none of those the
 * starters differ in is inherited, so that is what `other` shows.
 */
function lookOf(base: NodeInput, other: NodeInput): RootStyle[] {
  const from = declarationsByRule(base);
  const to = declarationsByRule(other);
  const out: RootStyle[] = [];
  for (const key of new Set([...from.keys(), ...to.keys()])) {
    const before = from.get(key) ?? {};
    const after = to.get(key) ?? {};
    const declarations: Record<string, string> = {};
    for (const [property, value] of Object.entries(after))
      if (before[property] !== value) declarations[property] = value;
    for (const property of Object.keys(before))
      if (!Object.hasOwn(after, property)) declarations[property] = "initial";
    if (Object.keys(declarations).length === 0) continue;
    const [breakpointId = BASE_BREAKPOINT, state = ""] = key.split("|");
    out.push({ breakpointId, state, declarations });
  }
  return out;
}

function variant(name: string, group: string, base: string, other: string) {
  return { name, group, rootStyles: lookOf(item(base).node, item(other).node) };
}

function button(): StarterComponent {
  const base = item("button-primary");
  return {
    id: "button",
    name: "Button",
    previewWidth: 240,
    node: attributeProp(
      attributeProp(textProp(base.node, "label"), "href", "link"),
      "aria-label",
      "spoken-label",
    ),
    props: [
      { name: "label", type: "text", label: "Label" },
      { name: "link", type: "link", label: "Link" },
      // For "Choose" beside three plans: what a screen reader says instead of the label.
      { name: "spoken-label", type: "text", label: "Spoken label" },
    ],
    slots: [],
    variants: [
      variant("Secondary", "Style", "button-primary", "button-secondary"),
      variant("Ghost", "Style", "button-primary", "button-ghost"),
      variant("Link", "Style", "button-primary", "button-link"),
      variant("Small", "Size", "button-primary", "button-primary-sm"),
      variant("Large", "Size", "button-primary", "button-primary-lg"),
    ],
  };
}

function badge(): StarterComponent {
  const base = item("badge");
  return {
    id: "badge",
    name: "Badge",
    previewWidth: 160,
    node: textProp(base.node, "label"),
    props: [{ name: "label", type: "text", label: "Label" }],
    slots: [],
    variants: [
      variant("Accent", "Style", "badge", "badge-accent"),
      variant("Outline", "Style", "badge", "badge-outline"),
    ],
  };
}

function card(): StarterComponent {
  const base = item("card").node;
  const [title, ...rest] = base.children ?? [];
  if (!title) throw new Error("the card item has no title; the Card component is made from it");
  // The title is a prop; everything under it is the instance's own, in a box that keeps
  // the card's spacing.
  const body: NodeInput = {
    tag: "div",
    styles: {
      display: "flex",
      "flex-direction": "column",
      gap: base.styles?.gap ?? "16px",
    },
    children: rest,
  };
  return {
    id: "card",
    name: "Card",
    previewWidth: 360,
    node: { ...base, children: [textProp(title, "title"), body] },
    props: [{ name: "title", type: "text", label: "Title" }],
    slots: [{ name: "content", path: [1] }],
    variants: [variant("Raised", "Style", "card", "card-raised")],
  };
}

function header(): StarterComponent {
  const base = item("header-nav").node;
  // header > bar > [logo, nav, [call to action, menu button]]
  let node = at(base, [0, 0], (logo) => textProp(logo, "brand"));
  node = at(node, [0, 2, 0], (cta) =>
    attributeProp(textProp(cta, "action"), "href", "action-link"),
  );
  return {
    id: "header",
    name: "Header",
    previewWidth: 1100,
    node,
    props: [
      { name: "brand", type: "text", label: "Brand" },
      { name: "action", type: "text", label: "Button label" },
      { name: "action-link", type: "link", label: "Button link" },
    ],
    slots: [],
    variants: [],
  };
}

export const STARTER_COMPONENTS: readonly StarterComponent[] = [
  button(),
  badge(),
  card(),
  header(),
];

export function getStarterComponent(id: string): StarterComponent | undefined {
  return STARTER_COMPONENTS.find((starter) => starter.id === id);
}

/** The steps of ONE batch that put an instance of a starter at `place`, and where its id is. */
export interface StarterPlacement {
  steps: BatchStep[];
  /** The step whose result holds the instance id, and the key it is under. */
  instance: { step: number; key: string };
}

/**
 * The first time, the batch also makes the component: its master is built where the
 * instance will be and becomes the component, which leaves an instance in its place.
 * `node` is the starter's node fitted to the document (`libraryNode`).
 */
export function starterSteps(
  starter: StarterComponent,
  doc: Document,
  place: { parentId: string; index?: number },
  node: NodeInput = starter.node,
): StarterPlacement {
  const id = starter.id;
  if (Object.hasOwn(doc.components ?? {}, id))
    return {
      steps: [{ name: "instance.insert", input: { componentId: id, ...place } }],
      instance: { step: 0, key: "id" },
    };
  return {
    steps: [
      { name: "node.insert", input: { ...place, node } },
      {
        name: "component.create",
        input: { id, name: starter.name, nodeId: { $ref: "steps[0].result.id" } },
      },
      { name: "component.setProps", input: { id, props: starter.props } },
      ...starter.slots.map((slot) => ({ name: "component.addSlot", input: { id, ...slot } })),
      ...starter.variants.map((look) => ({ name: "component.addVariant", input: { id, ...look } })),
    ],
    instance: { step: 1, key: "instanceId" },
  };
}
