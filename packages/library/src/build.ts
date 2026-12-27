import type { NodeInput, StyleRuleInput } from "@pagestead/commands";
import type { JsonValue } from "@pagestead/schema";

export type Styles = Record<string, string>;

export interface LibraryItem {
  id: string;
  name: string;
  /**
   * "components": a site's own code component. "mine": something the user saved to their
   * own library. Both are listed by the Studio and are never part of `LIBRARY`.
   */
  category: "elements" | "sections" | "components" | "mine";
  group: string;
  keywords: string[];
  /** `node.insert` input. Use `libraryNode` to fit it to a document before inserting. */
  node: NodeInput;
  /** Width in CSS px at which a thumbnail preview should lay the item out before scaling down. */
  previewWidth: number;
  /**
   * Set on an item that is one of several variants of the same thing (a button in four
   * styles and three sizes). The Add panel shows a family as one tile with a picker;
   * every variant is still an item of its own, insertable by id.
   */
  family?: Family;
  /**
   * What an item needs a script for. No built-in item has one: the interactive ones are
   * native HTML and CSS. An item that carries a `<script>` must say so here.
   */
  script?: string;
}

export interface Family {
  id: string;
  /** The name of the tile: "Button". */
  name: string;
  /** What this variant is on each axis, in picker order: `{Style: "Primary", Size: "Small"}`. */
  axes: Record<string, string>;
}

export interface SpecOptions {
  /** Base breakpoint, no state. */
  styles?: Styles;
  tablet?: Styles;
  mobile?: Styles;
  hover?: Styles;
  focus?: Styles;
  /** Any other state at the base breakpoint, e.g. ":focus-visible". */
  states?: Record<string, Styles>;
  props?: Record<string, JsonValue>;
  text?: string;
  /** A string is a text node. */
  children?: Child[];
}

export interface Spec extends SpecOptions {
  tag: string;
}

export type Child = Spec | string;

/** The authoring form of one element; `compile` turns a tree of these into a NodeInput. */
export function el(tag: string, options: SpecOptions = {}): Spec {
  return { tag, ...options };
}

const hasEntries = (styles: Styles | undefined): styles is Styles =>
  styles !== undefined && Object.keys(styles).length > 0;

/** A tree of specs as `node.insert` input: states and breakpoints become `styleRules`. */
export function compile(spec: Spec): NodeInput {
  const node: NodeInput = { tag: spec.tag };
  if (spec.props && Object.keys(spec.props).length > 0) node.props = { ...spec.props };
  if (hasEntries(spec.styles)) node.styles = { ...spec.styles };

  const rules: StyleRuleInput[] = [];
  const add = (breakpointId: string, state: string, declarations: Styles | undefined) => {
    if (hasEntries(declarations))
      rules.push({ breakpointId, state, declarations: { ...declarations } });
  };
  add("base", ":hover", spec.hover);
  add("base", ":focus", spec.focus);
  for (const [state, declarations] of Object.entries(spec.states ?? {}))
    add("base", state, declarations);
  add("tablet", "", spec.tablet);
  add("mobile", "", spec.mobile);
  if (rules.length > 0) node.styleRules = rules;

  // node.insert puts `text` before the children, as its own text node.
  if (spec.text !== undefined) node.text = spec.text;
  if (spec.children && spec.children.length > 0)
    node.children = spec.children.map((kid) =>
      typeof kid === "string" ? { kind: "text", text: kid } : compile(kid),
    );
  return node;
}

export interface ItemMeta {
  id: string;
  name: string;
  group: string;
  keywords: string[];
  previewWidth?: number;
  family?: Family;
}

export function item(category: LibraryItem["category"], meta: ItemMeta, spec: Spec): LibraryItem {
  return {
    id: meta.id,
    name: meta.name,
    category,
    group: meta.group,
    keywords: meta.keywords,
    node: compile(spec),
    previewWidth: meta.previewWidth ?? (category === "sections" ? 1200 : 400),
    ...(meta.family ? { family: meta.family } : {}),
  };
}

export interface VariantMeta {
  /** The item id of this variant. The first variant is the family's default. */
  id: string;
  axes: Record<string, string>;
  spec: Spec;
  keywords?: string[];
}

/** One family of element variants: each becomes an item named "Family — a, b". */
export function family(
  category: LibraryItem["category"],
  meta: Omit<ItemMeta, "id" | "family"> & { id: string },
  variants: VariantMeta[],
): LibraryItem[] {
  return variants.map((variant) =>
    item(
      category,
      {
        id: variant.id,
        name: `${meta.name} — ${Object.values(variant.axes).join(", ").toLowerCase()}`,
        group: meta.group,
        keywords: [...meta.keywords, ...(variant.keywords ?? [])],
        previewWidth: meta.previewWidth,
        family: { id: meta.id, name: meta.name, axes: variant.axes },
      },
      variant.spec,
    ),
  );
}
