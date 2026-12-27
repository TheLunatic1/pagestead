import {
  type Component,
  type ComponentVariant,
  componentIdOfTag,
  type Document,
  type Node,
  SLOT_NAME_PROP,
  VARIANT_PROP,
  variantSourceId,
} from "@pagestead/schema";
import { getRecord } from "./apply.ts";
import { children, isLeafKind } from "./tree.ts";

/**
 * Components designed in the Studio.
 *
 * A component's master is a tree of ordinary nodes whose `pageId` is the component's id.
 * An instance is a node of kind `component` with the tag `x-<component id>`: its props are
 * the prop values, `variant` lists its variants, and its children are slot nodes, one per
 * slot it fills. Nothing of the master is copied into a page: an instance is drawn from
 * the master each time, so a change to the master shows everywhere.
 */

const components = (doc: Document): Document["components"] => doc.components ?? {};

/** The component a node instantiates, if it is an instance of one that exists. */
export function componentOf(doc: Document, node: Node | undefined): Component | undefined {
  if (node?.kind !== "component") return undefined;
  const id = componentIdOfTag(node.tag);
  return id === undefined ? undefined : getRecord(components(doc), id);
}

/** True for a node that claims to be an instance, whether or not its component exists. */
export function isInstanceNode(node: Node | undefined): boolean {
  return node?.kind === "component" && componentIdOfTag(node.tag) !== undefined;
}

/** The component whose master holds this node. */
export function masterOf(doc: Document, node: Node | undefined): Component | undefined {
  return node ? getRecord(components(doc), node.pageId) : undefined;
}

/** The root node of what `scopeId` names: a page, or a component's master. */
export function scopeRootId(doc: Document, scopeId: string): string | undefined {
  return (
    getRecord(doc.pages, scopeId)?.rootNodeId ?? getRecord(components(doc), scopeId)?.rootNodeId
  );
}

/** The element an instance draws: the one element inside the master's frame. */
export function componentRoot(doc: Document, component: Component): Node | undefined {
  return children(doc, component.rootNodeId).find((node) => !isLeafKind(node.kind));
}

/** The variants named by an instance, in the component's order, one per group at most. */
export function variantsOf(component: Component, value: unknown): ComponentVariant[] {
  if (typeof value !== "string" || value === "") return [];
  const named = new Set(value.split(/\s+/));
  const groups = new Set<string>();
  const out: ComponentVariant[] = [];
  for (const variant of component.variants) {
    if (!named.has(variant.id) || groups.has(variant.group)) continue;
    groups.add(variant.group);
    out.push(variant);
  }
  return out;
}

export function instanceVariants(component: Component, node: Node): ComponentVariant[] {
  return variantsOf(component, node.props[VARIANT_PROP]);
}

/**
 * The value of every prop that has one, for an instance whose own values are `given`:
 * its own, else its variants' (the later variant wins), else the prop's default. A
 * boolean comes out as a boolean; a prop nothing sets is left out, and the master's own
 * content shows.
 */
export function propValues(
  component: Component,
  given: Record<string, unknown>,
  variants: readonly ComponentVariant[],
): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (const prop of component.props) {
    let value: unknown = Object.hasOwn(given, prop.name) ? given[prop.name] : undefined;
    if (typeof value !== "string" && typeof value !== "boolean") value = undefined;
    if (value === undefined)
      for (const variant of variants)
        if (Object.hasOwn(variant.props, prop.name)) value = variant.props[prop.name];
    if (value === undefined) value = prop.default;
    if (value === undefined) continue;
    if (prop.type === "boolean")
      out[prop.name] = value === true || value === "true" || value === "";
    else out[prop.name] = String(value);
  }
  return out;
}

/** The slot nodes of an instance by slot name: what it puts in each slot. */
export function slotFills(doc: Document, instanceId: string): Map<string, Node> {
  const fills = new Map<string, Node>();
  for (const child of children(doc, instanceId)) {
    const name = child.props[SLOT_NAME_PROP];
    if (child.kind === "slot" && typeof name === "string" && !fills.has(name))
      fills.set(name, child);
  }
  return fills;
}

/** Every instance of a component, on pages and inside other masters. */
export function instancesOf(doc: Document, componentId: string): Node[] {
  return Object.values(doc.nodes).filter(
    (node) => node.kind === "component" && componentIdOfTag(node.tag) === componentId,
  );
}

type DepIndex = Map<string, Set<string>>;
const depCache = new WeakMap<Document["nodes"], DepIndex>();

/** scope id (page or component) -> ids of the components instantiated directly in it. */
function directDeps(doc: Document): DepIndex {
  let index = depCache.get(doc.nodes);
  if (!index) {
    index = new Map();
    for (const node of Object.values(doc.nodes)) {
      if (node.kind !== "component") continue;
      const id = componentIdOfTag(node.tag);
      if (id === undefined) continue;
      const set = index.get(node.pageId);
      if (set) set.add(id);
      else index.set(node.pageId, new Set([id]));
    }
    depCache.set(doc.nodes, index);
  }
  return index;
}

/**
 * The components a page or master draws, directly or through other components, each after
 * the ones it uses itself. A master's own component comes last. Without a scope: every
 * component of the site. This is the order their styles are printed in, so a component
 * that contains another can restyle it.
 */
export function componentOrder(doc: Document, scopeId?: string): string[] {
  const deps = directDeps(doc);
  const all = components(doc);
  const out: string[] = [];
  const state = new Map<string, "open" | "done">();
  const visit = (id: string) => {
    if (state.has(id) || !Object.hasOwn(all, id)) return;
    state.set(id, "open");
    for (const dep of [...(deps.get(id) ?? [])].sort()) visit(dep);
    state.set(id, "done");
    out.push(id);
  };
  if (scopeId === undefined) for (const id of Object.keys(all).sort()) visit(id);
  else if (Object.hasOwn(all, scopeId)) visit(scopeId);
  else for (const id of [...(deps.get(scopeId) ?? [])].sort()) visit(id);
  return out;
}

/** True when drawing `componentId` would, somewhere inside, draw `insideId`. */
export function componentUses(doc: Document, componentId: string, insideId: string): boolean {
  return componentOrder(doc, componentId).includes(insideId);
}

/** The ids of the components that take part in a cycle of use, if any. */
export function componentCycles(doc: Document): string[] {
  const deps = directDeps(doc);
  const all = components(doc);
  const bad: string[] = [];
  for (const start of Object.keys(all)) {
    const seen = new Set<string>();
    const stack = [...(deps.get(start) ?? [])];
    while (stack.length > 0) {
      const id = stack.pop()!;
      if (id === start) {
        bad.push(start);
        break;
      }
      if (seen.has(id) || !Object.hasOwn(all, id)) continue;
      seen.add(id);
      stack.push(...(deps.get(id) ?? []));
    }
  }
  return bad;
}

export interface VariantSource {
  component: Component;
  nodeId: string;
  variant: ComponentVariant;
}

/**
 * What a style source id means when it is neither a node nor a class: a node of a master
 * as it is in one of the component's variants.
 */
export function variantSource(doc: Document, sourceId: string): VariantSource | undefined {
  if (Object.hasOwn(doc.nodes, sourceId)) return undefined;
  const dot = sourceId.lastIndexOf(".");
  if (dot <= 0) return undefined;
  const nodeId = sourceId.slice(0, dot);
  const component = masterOf(doc, getRecord(doc.nodes, nodeId));
  const variant = component?.variants.find((v) => v.id === sourceId.slice(dot + 1));
  return component && variant ? { component, nodeId, variant } : undefined;
}

/** The node a style source belongs to: itself, or the node a variant source restyles. */
export function styleOwner(doc: Document, sourceId: string): string | undefined {
  if (Object.hasOwn(doc.nodes, sourceId)) return sourceId;
  return variantSource(doc, sourceId)?.nodeId;
}

/** The variant style sources of one master node, in the component's variant order. */
export function variantSourcesOf(component: Component, nodeId: string): string[] {
  return component.variants.map((variant) => variantSourceId(nodeId, variant.id));
}
