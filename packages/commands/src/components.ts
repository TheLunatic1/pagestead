import {
  apply,
  children,
  componentOf,
  componentOrder,
  componentRoot,
  getRecord,
  instancesOf,
  instanceVariants,
  isInstanceNode,
  isLeafKind,
  masterOf,
  orderAt,
  propValues,
  sanitizeRichText,
  slotFills,
  subtree,
} from "@pagestead/doc";
import {
  BASE_BREAKPOINT,
  BIND_HTML,
  BIND_IF,
  type Change,
  type Component,
  ComponentId,
  ComponentProp,
  ComponentPropType,
  componentTag,
  type Document,
  Id,
  type JsonValue,
  leafNodeId,
  type Node,
  RESERVED_PROP_NAMES,
  SLOT_NAME_PROP,
  type StyleDecl,
  styleDeclId,
  VARIANT_PROP,
  variantSourceId,
} from "@pagestead/schema";
import { z } from "zod";
import { fillsOf, removeSubtree, removeSubtrees, requireNotFrame } from "./core.ts";
import { type CommandContext, type CommandOutput, defineCommand, reject } from "./registry.ts";

/**
 * Components designed in the Studio. `component.*` changes a component, which shows on
 * every instance; `instance.*` changes one instance on a page.
 */

const put = <T extends { id: string }>(table: Change["table"], record: T): Change => ({
  op: "put",
  table,
  id: record.id,
  value: record as unknown as Record<string, JsonValue>,
});

const patchComponent = (id: string, set: Partial<Component>): Change => ({
  op: "patch",
  table: "components",
  id,
  set: set as unknown as Record<string, JsonValue>,
  unset: [],
});

function requireComponent(doc: Document, id: string): Component {
  return getRecord(doc.components ?? {}, id) ?? reject(`component ${id} does not exist`);
}

function requireNode(doc: Document, id: string): Node {
  return getRecord(doc.nodes, id) ?? reject(`node ${id} does not exist`);
}

function requireInstance(doc: Document, id: string): { node: Node; component: Component } {
  const node = requireNode(doc, id);
  const component =
    componentOf(doc, node) ?? reject(`node ${id} is not an instance of a component`);
  return { node, component };
}

/** A node of the component's master that an instance draws: not the frame around it. */
function requireMasterNode(doc: Document, component: Component, nodeId: string): Node {
  const node = requireNode(doc, nodeId);
  if (node.pageId !== component.id)
    reject(`node ${nodeId} is not part of component ${component.id}`);
  if (node.parentId === null) reject("the frame around a component is not part of it");
  return node;
}

const NAME = /^[a-z][a-z0-9-]{0,23}$/;

/** The master node reached from the component's own element by child positions. */
function nodeAtPath(doc: Document, component: Component, path: readonly number[]): string {
  let node = componentRoot(doc, component);
  for (const index of path) node = node && children(doc, node.id)[index];
  if (!node) reject(`the component has no element at [${path.join(", ")}]`);
  return node.id;
}

/** A lowercase name made from any text: `Call to action` gives `call-to-action`. */
function slug(text: string, max: number, fallback: string): string {
  const base = text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^[^a-z]+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/, "");
  return base === "" ? fallback : base;
}

function unique(base: string, max: number, taken: (name: string) => boolean): string {
  if (!taken(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = `-${n}`;
    const name = base.slice(0, max - suffix.length) + suffix;
    if (!taken(name)) return name;
  }
}

function newComponentId(doc: Document, name: string, wanted?: string): string {
  const taken = (id: string) =>
    id in (doc.components ?? {}) || id in doc.pages || id in doc.nodes || id in doc.styleSources;
  if (wanted !== undefined) {
    if (taken(wanted)) reject(`the id ${wanted} is already in use`);
    return wanted;
  }
  return unique(slug(name, 30, "component"), 30, taken);
}

function stylesBySource(doc: Document): Map<string, StyleDecl[]> {
  const map = new Map<string, StyleDecl[]>();
  for (const decl of Object.values(doc.styles)) {
    const list = map.get(decl.sourceId);
    if (list) list.push(decl);
    else map.set(decl.sourceId, [decl]);
  }
  return map;
}

function decl(sourceId: string, from: StyleDecl): StyleDecl {
  return {
    id: styleDeclId(sourceId, from.breakpointId, from.state, from.property),
    sourceId,
    breakpointId: from.breakpointId,
    state: from.state,
    property: from.property,
    value: from.value,
  };
}

/** The frame a master is edited in: a root node like a page's. */
function frameNode(id: string, componentId: string): Node {
  return {
    id,
    pageId: componentId,
    parentId: null,
    order: "a0",
    kind: "element",
    tag: "body",
    props: {},
    bindings: {},
    classes: [],
  };
}

/** The path a binding reads when it reads a prop of the component, else undefined. */
function boundProp(expression: string): string | undefined {
  const path = expression.trim().replace(/^\{\s*|\s*\}$/g, "");
  return path.startsWith("props.") && !path.slice(6).includes(".") ? path.slice(6) : undefined;
}

interface CopyOptions {
  /** The page or component the copies belong to. */
  scopeId: string;
  /** Also copy what each variant of this component changes, onto the copies' variant sources. */
  variants?: readonly string[];
  /** Drop bindings that read a component prop: the copy is not part of a master. */
  unbind?: boolean;
}

/**
 * Changes that copy a node and everything in it under `parentId`, with their local styles.
 * Returns the id each original got.
 */
function copyTree(
  ctx: CommandContext,
  doc: Document,
  rootId: string,
  parentId: string,
  order: string,
  options: CopyOptions,
  changes: Change[],
  ids = new Map<string, string>(),
): Map<string, string> {
  const styles = stylesBySource(doc);
  for (const original of subtree(doc, rootId)) {
    const isTop = original.id === rootId;
    const copyParent = isTop ? parentId : ids.get(original.parentId!)!;
    const copyOrder = isTop ? order : original.order;
    const id = isLeafKind(original.kind)
      ? ctx.derivedId(leafNodeId(copyParent, copyOrder))
      : ctx.newId();
    ids.set(original.id, id);
    const bindings = options.unbind
      ? Object.fromEntries(
          Object.entries(original.bindings).filter(([, e]) => boundProp(e) === undefined),
        )
      : original.bindings;
    changes.push(
      put("nodes", {
        ...original,
        id,
        pageId: options.scopeId,
        parentId: copyParent,
        order: copyOrder,
        bindings,
      }),
    );
    for (const from of styles.get(original.id) ?? []) changes.push(put("styles", decl(id, from)));
    for (const variantId of options.variants ?? [])
      for (const from of styles.get(variantSourceId(original.id, variantId)) ?? [])
        changes.push(put("styles", decl(variantSourceId(id, variantId), from)));
  }
  return ids;
}

// ---------------------------------------------------------------------------
// Components

export const componentCreate = defineCommand({
  name: "component.create",
  description:
    'Create a component. With nodeId, that element and everything in it becomes the component\'s master and an instance takes its place ("Save as component"); without, the component starts as one empty box. Returns the component id, and the instance id when there is one.',
  input: z.object({
    name: z.string().trim().min(1).max(80),
    nodeId: Id.optional(),
    /** The id to give it (also its file name and, after x-, its tag). Default: from the name. */
    id: ComponentId.optional(),
  }),
  permission: "design.write",
  destructive: false,
  run(ctx, input): CommandOutput {
    const doc = ctx.doc;
    const id = newComponentId(doc, input.name, input.id);
    const frameId = ctx.newId();
    const component: Component = {
      id,
      name: input.name,
      rootNodeId: frameId,
      props: [],
      variants: [],
      slots: [],
    };
    const changes: Change[] = [put("nodes", frameNode(frameId, id))];
    if (input.nodeId === undefined) {
      const rootId = ctx.newId();
      changes.push(
        put("nodes", {
          id: rootId,
          pageId: id,
          parentId: frameId,
          order: "a0",
          kind: "element",
          tag: "div",
          props: {},
          bindings: {},
          classes: [],
        } satisfies Node),
        put("components", component),
      );
      return { changes, result: { id, rootId } };
    }

    const node = requireNode(doc, input.nodeId);
    if (node.parentId === null) reject("a whole page cannot become a component");
    if (isLeafKind(node.kind)) reject("select the element around the text");
    const parent = requireNode(doc, node.parentId);
    if (node.kind === "slot" && isInstanceNode(parent))
      reject("this is the content of a slot; select something inside it");
    const moved = subtree(doc, node.id);
    const movedIds = new Set(moved.map((n) => n.id));
    const outer = masterOf(doc, node);
    if (outer?.slots.some((slot) => movedIds.has(slot.nodeId)))
      reject("this holds a slot of the component it is in; remove the slot first");
    // What the variants of the surrounding component changed about these nodes stays behind.
    if (outer)
      for (const style of Object.values(doc.styles)) {
        const dot = style.sourceId.lastIndexOf(".");
        if (
          dot > 0 &&
          !Object.hasOwn(doc.nodes, style.sourceId) &&
          movedIds.has(style.sourceId.slice(0, dot))
        )
          changes.push({ op: "del", table: "styles", id: style.id });
      }

    const instanceId = ctx.newId();
    changes.push(
      put("components", component),
      put("nodes", {
        id: instanceId,
        pageId: node.pageId,
        parentId: node.parentId,
        order: node.order,
        kind: "component",
        tag: componentTag(id),
        props: {},
        bindings: {},
        classes: [],
      } satisfies Node),
    );
    // The nodes keep their ids, so their styles and text stay theirs.
    for (const inside of moved)
      changes.push({
        op: "patch",
        table: "nodes",
        id: inside.id,
        set:
          inside.id === node.id ? { pageId: id, parentId: frameId, order: "a0" } : { pageId: id },
        unset: [],
      });
    return { changes, result: { id, instanceId, rootId: node.id } };
  },
});

export const componentRename = defineCommand({
  name: "component.rename",
  description: "Change the name a component is shown under. Its id, tag and files stay.",
  input: z.object({ id: Id, name: z.string().trim().min(1).max(80) }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    requireComponent(ctx.doc, input.id);
    return { changes: [patchComponent(input.id, { name: input.name })] };
  },
});

export const componentDuplicate = defineCommand({
  name: "component.duplicate",
  description:
    "Copy a component with its master, props, variants and slots. Returns the id of the copy.",
  input: z.object({ id: Id, name: z.string().trim().min(1).max(80).optional() }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const source = requireComponent(ctx.doc, input.id);
    const name = input.name ?? `${source.name} copy`;
    const id = newComponentId(ctx.doc, name);
    const frameId = ctx.newId();
    const changes: Change[] = [put("nodes", frameNode(frameId, id))];
    const ids = new Map<string, string>([[source.rootNodeId, frameId]]);
    const variants = source.variants.map((variant) => variant.id);
    for (const child of children(ctx.doc, source.rootNodeId))
      copyTree(
        ctx,
        ctx.doc,
        child.id,
        frameId,
        child.order,
        { scopeId: id, variants },
        changes,
        ids,
      );
    changes.push(
      put("components", {
        ...source,
        id,
        name,
        rootNodeId: frameId,
        slots: source.slots.map((slot) => ({ ...slot, nodeId: ids.get(slot.nodeId)! })),
      }),
    );
    return { changes, result: { id } };
  },
});

/**
 * Changes that turn one instance into the plain elements it draws: the master's nodes are
 * copied in with their styles (the instance's variants and own styles applied on top),
 * its prop values become their text and attributes, and what it put in its slots moves
 * into the copies. The instance node itself becomes the root element, so it keeps its id.
 */
function detachChanges(ctx: CommandContext, doc: Document, instance: Node): Change[] {
  const component = componentOf(doc, instance);
  const root = component ? componentRoot(doc, component) : undefined;
  if (!component || !root) reject(`node ${instance.id} is not an instance of a component`);
  const variants = instanceVariants(component, instance);
  const values = propValues(component, instance.props, variants);
  const fills = slotFills(doc, instance.id);
  const slotOf = new Map(component.slots.map((slot) => [slot.nodeId, slot.name]));
  const styles = stylesBySource(doc);
  const changes: Change[] = [];
  const usedFills = new Set<string>();

  const build = (master: Node, id: string, parentId: string | null, order: string): void => {
    const isRoot = master.id === root.id;
    const props: Record<string, JsonValue> = { ...master.props };
    const bindings: Record<string, string> = {};
    let text = master.text;
    let html: string | undefined;
    for (const [key, expression] of Object.entries(master.bindings)) {
      const name = boundProp(expression);
      if (name === undefined) {
        bindings[key] = expression;
        continue;
      }
      // An instance inside another master may pass that master's prop on: so does the copy.
      const passed = Object.hasOwn(instance.bindings, name) ? instance.bindings[name] : undefined;
      const value = Object.hasOwn(values, name) ? values[name] : undefined;
      if (key === BIND_IF) {
        if (passed !== undefined) bindings[key] = passed;
      } else if (key === BIND_HTML) {
        if (typeof value === "string") html = sanitizeRichText(value);
      } else if (key === "text" && master.kind === "text") {
        if (passed !== undefined) bindings[key] = passed;
        if (value !== undefined) text = String(value);
      } else {
        if (passed !== undefined) bindings[key] = passed;
        if (value === false) delete props[key];
        else if (value !== undefined) props[key] = value;
      }
    }

    const node: Node = {
      id,
      pageId: instance.pageId,
      parentId,
      order,
      kind: html === undefined ? master.kind : "html-block",
      props: html === undefined ? props : { ...props, html },
      bindings,
      classes: isRoot ? [...new Set([...master.classes, ...instance.classes])] : master.classes,
    };
    if (master.tag !== undefined) node.tag = master.tag;
    if (text !== undefined) node.text = text;
    changes.push(put("nodes", node));

    // The master's rules, then each variant's, then (on the root) what the instance set.
    const merged = new Map<string, StyleDecl>();
    const layer = (sourceId: string) => {
      for (const from of styles.get(sourceId) ?? []) {
        const copy = decl(id, from);
        merged.set(copy.id, copy);
      }
    };
    layer(master.id);
    for (const variant of variants) layer(variantSourceId(master.id, variant.id));
    if (isRoot)
      for (const prop of component.props) {
        const value = values[prop.name];
        if (prop.type !== "color" || typeof value !== "string") continue;
        const property = `--${prop.name}`;
        const declId = styleDeclId(id, BASE_BREAKPOINT, "", property);
        merged.set(declId, {
          id: declId,
          sourceId: id,
          breakpointId: BASE_BREAKPOINT,
          state: "",
          property,
          value,
        });
      }
    const fill = fills.get(slotOf.get(master.id) ?? "");
    if (fill) layer(fill.id);
    if (isRoot) for (const own of styles.get(instance.id) ?? []) merged.delete(own.id);
    for (const style of merged.values()) changes.push(put("styles", style));

    if (html !== undefined) return;
    if (fill) {
      usedFills.add(fill.id);
      for (const child of children(doc, fill.id))
        changes.push({
          op: "patch",
          table: "nodes",
          id: child.id,
          set: { parentId: id },
          unset: [],
        });
      return;
    }
    for (const child of children(doc, master.id)) {
      const condition = child.bindings[BIND_IF];
      const name = condition === undefined ? undefined : boundProp(condition);
      if (name !== undefined && values[name] === false && !Object.hasOwn(instance.bindings, name))
        continue;
      const childId = isLeafKind(child.kind)
        ? ctx.derivedId(leafNodeId(id, child.order))
        : ctx.newId();
      build(child, childId, id, child.order);
    }
  };
  build(root, instance.id, instance.parentId, instance.order);

  // Slot nodes go: what was in a used one has moved, the rest is deleted with it.
  for (const child of children(doc, instance.id)) {
    if (usedFills.has(child.id)) {
      for (const style of styles.get(child.id) ?? [])
        changes.push({ op: "del", table: "styles", id: style.id });
      changes.push({ op: "del", table: "nodes", id: child.id });
    } else changes.push(...removeSubtree(doc, child.id));
  }
  return changes;
}

export const componentRemove = defineCommand({
  name: "component.remove",
  description:
    'Delete a component. When it is in use: inUse "refuse" (default) rejects, inUse "detach" first turns every instance into plain elements that look the same.',
  input: z.object({ id: Id, inUse: z.enum(["refuse", "detach"]).default("refuse") }),
  permission: "design.write",
  destructive: true,
  run(ctx, input) {
    const component = requireComponent(ctx.doc, input.id);
    const uses = instancesOf(ctx.doc, component.id);
    if (uses.length > 0 && input.inUse === "refuse")
      reject(
        `component ${component.name} is used ${uses.length} time${uses.length === 1 ? "" : "s"}; delete with inUse "detach" to turn those into plain elements`,
      );
    const changes: Change[] = [];
    // One after the other: an instance may sit in the slot of another one.
    let scratch = ctx.doc;
    for (const use of uses) {
      const current = scratch.nodes[use.id];
      if (!current) continue;
      const step = detachChanges(ctx, scratch, current);
      changes.push(...step);
      scratch = apply(scratch, step);
    }
    const master = subtree(scratch, component.rootNodeId);
    const gone = new Set(master.map((node) => node.id));
    for (const style of Object.values(scratch.styles)) {
      const dot = style.sourceId.lastIndexOf(".");
      if (gone.has(style.sourceId) || (dot > 0 && gone.has(style.sourceId.slice(0, dot))))
        changes.push({ op: "del", table: "styles", id: style.id });
    }
    for (const node of master.reverse()) changes.push({ op: "del", table: "nodes", id: node.id });
    changes.push({ op: "del", table: "components", id: component.id });
    return { changes, result: { detached: uses.length } };
  },
});

/** Changes that take a prop away: its bindings in the master and its values on instances. */
function dropProps(doc: Document, component: Component, names: ReadonlySet<string>): Change[] {
  const changes: Change[] = [];
  for (const node of Object.values(doc.nodes)) {
    if (node.pageId === component.id) {
      const unset = Object.entries(node.bindings)
        .filter(([, expression]) => names.has(boundProp(expression) ?? ""))
        .map(([key]) => `bindings.${key}`);
      if (unset.length > 0)
        changes.push({ op: "patch", table: "nodes", id: node.id, set: {}, unset });
    }
    if (componentOf(doc, node)?.id === component.id) {
      const unset = [...names]
        .filter((name) => Object.hasOwn(node.props, name) || Object.hasOwn(node.bindings, name))
        .flatMap((name) => [
          ...(Object.hasOwn(node.props, name) ? [`props.${name}`] : []),
          ...(Object.hasOwn(node.bindings, name) ? [`bindings.${name}`] : []),
        ]);
      if (unset.length > 0)
        changes.push({ op: "patch", table: "nodes", id: node.id, set: {}, unset });
    }
  }
  return changes;
}

export const componentSetProps = defineCommand({
  name: "component.setProps",
  description:
    "Replace a component's list of props (name, type, label, default, options). A prop left out is removed, with its bindings in the master and its values on every instance.",
  input: z.object({ id: Id, props: z.array(ComponentProp).max(64) }),
  permission: "design.write",
  destructive: true,
  run(ctx, input) {
    const component = requireComponent(ctx.doc, input.id);
    const names = new Set(input.props.map((prop) => prop.name));
    if (names.size !== input.props.length) reject("two props have the same name");
    const removed = new Set(
      component.props.filter((prop) => !names.has(prop.name)).map((prop) => prop.name),
    );
    return {
      changes: [
        patchComponent(component.id, { props: input.props }),
        ...dropProps(ctx.doc, component, removed),
      ],
    };
  },
});

/** What of a node a prop can set: its text, its formatted text, whether it shows, or an attribute. */
const BindTarget = z.union([
  z.enum(["text", "html", "show"]),
  z.string().regex(/^[a-z][a-z0-9_:.-]*$/, "an attribute name"),
]);

function bindingKey(doc: Document, node: Node, target: string): { nodeId: string; key: string } {
  if (target === "show") return { nodeId: node.id, key: BIND_IF };
  if (target === "html") {
    if (isLeafKind(node.kind)) reject("formatted text goes on the element around the text");
    return { nodeId: node.id, key: BIND_HTML };
  }
  if (target !== "text") {
    if (isLeafKind(node.kind)) reject(`a ${node.kind} node has no attributes`);
    return { nodeId: node.id, key: target };
  }
  if (node.kind === "text") return { nodeId: node.id, key: "text" };
  const kids = children(doc, node.id);
  const only = kids[0];
  if (kids.length !== 1 || only?.kind !== "text")
    reject("this element holds more than one piece of text; pick the text itself");
  return { nodeId: only.id, key: "text" };
}

export const componentBindProp = defineCommand({
  name: "component.bindProp",
  description:
    'Make part of the master a property that each instance can set ("Make this a property"): the text of a node (target "text"), its formatted text ("html"), whether it shows ("show"), or one attribute (target "src", "href", "alt", ...). The prop is created when the component has none of that name. What the master holds there stays the default.',
  input: z.object({
    id: Id,
    nodeId: Id,
    target: BindTarget,
    prop: ComponentProp,
  }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const component = requireComponent(ctx.doc, input.id);
    const node = requireMasterNode(ctx.doc, component, input.nodeId);
    const at = bindingKey(ctx.doc, node, input.target);
    const existing = component.props.find((prop) => prop.name === input.prop.name);
    if (existing && existing.type !== input.prop.type)
      reject(`prop ${existing.name} already exists with the type ${existing.type}`);
    const changes: Change[] = [];
    if (!existing)
      changes.push(patchComponent(component.id, { props: [...component.props, input.prop] }));
    changes.push({
      op: "patch",
      table: "nodes",
      id: at.nodeId,
      set: { [`bindings.${at.key}`]: `props.${input.prop.name}` },
      unset: [],
    });
    return { changes, result: { name: input.prop.name, nodeId: at.nodeId } };
  },
});

export const componentUnbindProp = defineCommand({
  name: "component.unbindProp",
  description:
    "Stop a part of the master from being a property. When nothing else in the master uses the prop, the prop goes too, with its values on every instance.",
  input: z.object({ id: Id, nodeId: Id, target: BindTarget }),
  permission: "design.write",
  destructive: true,
  run(ctx, input) {
    const component = requireComponent(ctx.doc, input.id);
    const node = requireMasterNode(ctx.doc, component, input.nodeId);
    const at = bindingKey(ctx.doc, node, input.target);
    const bound = requireNode(ctx.doc, at.nodeId);
    const expression = Object.hasOwn(bound.bindings, at.key) ? bound.bindings[at.key] : undefined;
    const name = expression === undefined ? undefined : boundProp(expression);
    if (name === undefined) reject("this is not a property of the component");
    const prop = component.props.find((p) => p.name === name);
    const stillUsed = Object.values(ctx.doc.nodes).some(
      (other) =>
        other.pageId === component.id &&
        Object.entries(other.bindings).some(
          ([key, e]) => boundProp(e) === name && !(other.id === bound.id && key === at.key),
        ),
    );
    // A color is a CSS variable the master's styles read; no binding says where.
    if (prop && !stillUsed && prop.type !== "color")
      return {
        changes: [
          patchComponent(component.id, { props: component.props.filter((p) => p.name !== name) }),
          ...dropProps(ctx.doc, component, new Set([name])),
        ],
      };
    const changes: Change[] = [
      { op: "patch", table: "nodes", id: bound.id, set: {}, unset: [`bindings.${at.key}`] },
    ];
    return { changes };
  },
});

function newVariantId(doc: Document, component: Component, name: string): string {
  const masters = Object.values(doc.nodes).filter((node) => node.pageId === component.id);
  return unique(
    slug(name, 24, "variant"),
    24,
    (id) =>
      component.variants.some((variant) => variant.id === id) ||
      // `<node>.<variant>` names the node in that variant; no node may already have that id.
      masters.some((node) => Object.hasOwn(doc.nodes, variantSourceId(node.id, id))),
  );
}

export const componentAddVariant = defineCommand({
  name: "component.addVariant",
  description:
    'Add a named look to a component (Button: "Ghost", "Small"). Variants of one group exclude each other; an instance takes one of each group at most. Style it with style.set on the source "<master node id>.<variant id>"; `rootStyles` gives the look of the component\'s own element right away (`breakpointId` default "base", `state` default ""). Returns the variant id.',
  input: z.object({
    id: Id,
    name: z.string().trim().min(1).max(40),
    group: z.string().trim().min(1).max(40).default("Style"),
    props: z.record(z.string(), z.string()).default({}),
    rootStyles: z
      .array(
        z.object({
          breakpointId: Id.default(BASE_BREAKPOINT),
          state: z.string().max(40).default(""),
          declarations: z.record(z.string().min(1), z.string().min(1)),
        }),
      )
      .max(32)
      .default([]),
  }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const component = requireComponent(ctx.doc, input.id);
    if (component.variants.length >= 64) reject("a component has at most 64 variants");
    const variantId = newVariantId(ctx.doc, component, input.name);
    const variant = { id: variantId, name: input.name, group: input.group, props: input.props };
    const changes = [patchComponent(component.id, { variants: [...component.variants, variant] })];
    const root = componentRoot(ctx.doc, component);
    if (input.rootStyles.length > 0 && !root) reject("the component has no element to style");
    for (const rule of input.rootStyles) {
      if (!ctx.doc.breakpoints[rule.breakpointId]) reject(`no breakpoint ${rule.breakpointId}`);
      const sourceId = variantSourceId(root!.id, variantId);
      for (const [property, value] of Object.entries(rule.declarations))
        changes.push(
          put("styles", {
            id: styleDeclId(sourceId, rule.breakpointId, rule.state, property),
            sourceId,
            breakpointId: rule.breakpointId,
            state: rule.state,
            property,
            value,
          } satisfies StyleDecl),
        );
    }
    return { changes, result: { variantId } };
  },
});

export const componentUpdateVariant = defineCommand({
  name: "component.updateVariant",
  description:
    "Rename a variant, move it to another group, or set the prop values instances of it have by default. Its id and styles stay.",
  input: z.object({
    id: Id,
    variantId: z.string().min(1),
    name: z.string().trim().min(1).max(40).optional(),
    group: z.string().trim().min(1).max(40).optional(),
    props: z.record(z.string(), z.string()).optional(),
  }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const component = requireComponent(ctx.doc, input.id);
    if (!component.variants.some((variant) => variant.id === input.variantId))
      reject(`component ${component.id} has no variant ${input.variantId}`);
    const variants = component.variants.map((variant) =>
      variant.id === input.variantId
        ? {
            ...variant,
            name: input.name ?? variant.name,
            group: input.group ?? variant.group,
            props: input.props ?? variant.props,
          }
        : variant,
    );
    return { changes: [patchComponent(component.id, { variants })] };
  },
});

function variantList(node: Node): string[] {
  const value = node.props[VARIANT_PROP];
  return typeof value === "string" ? value.split(/\s+/).filter((id) => id !== "") : [];
}

function setVariantList(node: Node, ids: readonly string[]): Change {
  return ids.length > 0
    ? {
        op: "patch",
        table: "nodes",
        id: node.id,
        set: { [`props.${VARIANT_PROP}`]: ids.join(" ") },
        unset: [],
      }
    : { op: "patch", table: "nodes", id: node.id, set: {}, unset: [`props.${VARIANT_PROP}`] };
}

export const componentRemoveVariant = defineCommand({
  name: "component.removeVariant",
  description:
    "Delete a variant with its styles. Instances that had it go back to the default look.",
  input: z.object({ id: Id, variantId: z.string().min(1) }),
  permission: "design.write",
  destructive: true,
  run(ctx, input) {
    const component = requireComponent(ctx.doc, input.id);
    if (!component.variants.some((variant) => variant.id === input.variantId))
      reject(`component ${component.id} has no variant ${input.variantId}`);
    const changes: Change[] = [];
    const sources = new Set(
      Object.values(ctx.doc.nodes)
        .filter((node) => node.pageId === component.id)
        .map((node) => variantSourceId(node.id, input.variantId))
        .filter((sourceId) => !Object.hasOwn(ctx.doc.nodes, sourceId)),
    );
    for (const style of Object.values(ctx.doc.styles))
      if (sources.has(style.sourceId)) changes.push({ op: "del", table: "styles", id: style.id });
    for (const use of instancesOf(ctx.doc, component.id)) {
      const ids = variantList(use);
      if (ids.includes(input.variantId))
        changes.push(
          setVariantList(
            use,
            ids.filter((id) => id !== input.variantId),
          ),
        );
    }
    changes.push(
      patchComponent(component.id, {
        variants: component.variants.filter((variant) => variant.id !== input.variantId),
      }),
    );
    return { changes };
  },
});

export const componentAddSlot = defineCommand({
  name: "component.addSlot",
  description:
    "Mark a container of the master as a slot: a place where each instance holds content of its own. What the master has in it is what every instance starts with: the ones there already get their copy now. The container is given by `nodeId`, or by `path`: child positions from the component's own element down ([] is that element, [1, 0] the first child of its second child).",
  input: z.object({
    id: Id,
    nodeId: Id.optional(),
    path: z.array(z.number().int().min(0)).max(32).optional(),
    name: z.string().regex(NAME, "a lowercase name: letters, digits, hyphens").default("content"),
  }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const component = requireComponent(ctx.doc, input.id);
    if ((input.nodeId === undefined) === (input.path === undefined))
      reject("give the slot's element by nodeId or by path, one of them");
    const node = requireMasterNode(
      ctx.doc,
      component,
      input.nodeId ?? nodeAtPath(ctx.doc, component, input.path ?? []),
    );
    if (isLeafKind(node.kind) || node.kind !== "element") reject("only an element can be a slot");
    if (component.slots.some((slot) => slot.nodeId === node.id))
      reject("this element is already a slot");
    if (component.slots.some((slot) => slot.name === input.name))
      reject(`the component already has a slot named ${input.name}`);
    const slot = { name: input.name, nodeId: node.id };
    const changes = [patchComponent(component.id, { slots: [...component.slots, slot] })];
    for (const instance of instancesOf(ctx.doc, component.id)) {
      const order = orderAt(ctx.doc, instance.id, Number.MAX_SAFE_INTEGER);
      fillSlot(ctx, ctx.doc, slot, instance.id, instance.pageId, order, changes);
    }
    return { changes, result: { name: input.name } };
  },
});

export const componentRemoveSlot = defineCommand({
  name: "component.removeSlot",
  description:
    "Make a slot an ordinary part of the master again. What instances had put in it is deleted.",
  input: z.object({ id: Id, name: z.string().min(1) }),
  permission: "design.write",
  destructive: true,
  run(ctx, input) {
    const component = requireComponent(ctx.doc, input.id);
    if (!component.slots.some((slot) => slot.name === input.name))
      reject(`component ${component.id} has no slot ${input.name}`);
    // All at once: an instance may sit in the same slot of another one.
    const changes = removeSubtrees(ctx.doc, fillsOf(ctx.doc, component.id, new Set([input.name])));
    changes.push(
      patchComponent(component.id, {
        slots: component.slots.filter((slot) => slot.name !== input.name),
      }),
    );
    return { changes };
  },
});

// ---------------------------------------------------------------------------
// Instances

const PropValue = z.union([z.string(), z.boolean()]);

function storedValue(value: string | boolean): string {
  return typeof value === "boolean" ? String(value) : value;
}

/** Changes that give an instance a slot node for each slot, holding a copy of the master's content. */
function fillSlots(
  ctx: CommandContext,
  doc: Document,
  component: Component,
  instanceId: string,
  scopeId: string,
  changes: Change[],
): void {
  component.slots.forEach((slot, index) => {
    fillSlot(ctx, doc, slot, instanceId, scopeId, `a${index.toString(36)}`, changes);
  });
}

/** One slot node under an instance, holding a copy of what the master has in that slot. */
function fillSlot(
  ctx: CommandContext,
  doc: Document,
  slot: { name: string; nodeId: string },
  instanceId: string,
  scopeId: string,
  order: string,
  changes: Change[],
): void {
  const fillId = ctx.newId();
  changes.push(
    put("nodes", {
      id: fillId,
      pageId: scopeId,
      parentId: instanceId,
      order,
      kind: "slot",
      props: { [SLOT_NAME_PROP]: slot.name },
      bindings: {},
      classes: [],
    } satisfies Node),
  );
  for (const child of children(doc, slot.nodeId))
    copyTree(ctx, doc, child.id, fillId, child.order, { scopeId, unbind: true }, changes);
}

export const instanceInsert = defineCommand({
  name: "instance.insert",
  description:
    "Place an instance of a component under a parent at a position, with prop values and variants. Each slot starts with a copy of the master's content, which is then the instance's own. Returns the id of the instance.",
  input: z.object({
    componentId: Id,
    parentId: Id,
    index: z.number().int().min(0).default(Number.MAX_SAFE_INTEGER),
    props: z.record(z.string(), PropValue).default({}),
    variants: z.array(z.string()).default([]),
  }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const component = requireComponent(ctx.doc, input.componentId);
    const parent = requireNode(ctx.doc, input.parentId);
    if (isLeafKind(parent.kind)) reject(`cannot insert into a ${parent.kind} node`);
    requireNotFrame(ctx.doc, parent);
    if (isInstanceNode(parent)) reject("put it in one of the instance's slots");
    const into = masterOf(ctx.doc, parent);
    if (into && componentOrder(ctx.doc, component.id).includes(into.id))
      reject(`${component.name} contains ${into.name}, so it cannot be placed inside it`);
    const props: Record<string, JsonValue> = {};
    for (const [name, value] of Object.entries(input.props)) {
      if (!component.props.some((prop) => prop.name === name))
        reject(`component ${component.id} has no prop ${name}`);
      props[name] = storedValue(value);
    }
    for (const variantId of input.variants)
      if (!component.variants.some((variant) => variant.id === variantId))
        reject(`component ${component.id} has no variant ${variantId}`);
    if (input.variants.length > 0) props[VARIANT_PROP] = input.variants.join(" ");
    const id = ctx.newId();
    const changes: Change[] = [
      put("nodes", {
        id,
        pageId: parent.pageId,
        parentId: parent.id,
        order: orderAt(ctx.doc, parent.id, input.index),
        kind: "component",
        tag: componentTag(component.id),
        props,
        bindings: {},
        classes: [],
      } satisfies Node),
    ];
    fillSlots(ctx, ctx.doc, component, id, parent.pageId, changes);
    return { changes, result: { id } };
  },
});

export const instanceSetProp = defineCommand({
  name: "instance.setProp",
  description:
    "Set props of one instance. A null value removes the instance's own value, so it shows what the component has there again.",
  input: z.object({ id: Id, props: z.record(z.string(), PropValue.nullable()) }),
  permission: "content.write",
  destructive: false,
  run(ctx, input) {
    const { node, component } = requireInstance(ctx.doc, input.id);
    const set: Record<string, JsonValue> = {};
    const unset: string[] = [];
    for (const [name, value] of Object.entries(input.props)) {
      const prop = component.props.find((p) => p.name === name);
      if (!prop || RESERVED_PROP_NAMES.includes(name))
        reject(`component ${component.id} has no prop ${name}`);
      if (value === null) {
        if (Object.hasOwn(node.props, name)) unset.push(`props.${name}`);
      } else {
        if (prop.type === "select" && prop.options && !prop.options.includes(String(value)))
          reject(`${String(value)} is not one of the choices of ${name}`);
        set[`props.${name}`] = storedValue(value);
      }
    }
    return { changes: [{ op: "patch", table: "nodes", id: node.id, set, unset }] };
  },
});

export const instanceSetVariant = defineCommand({
  name: "instance.setVariant",
  description:
    "Choose a variant for one instance; it replaces the variant of the same group. With variantId null and a group, the instance goes back to the default look for that group.",
  input: z.object({
    id: Id,
    variantId: z.string().min(1).nullable(),
    group: z.string().optional(),
  }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const { node, component } = requireInstance(ctx.doc, input.id);
    const chosen =
      input.variantId === null
        ? undefined
        : (component.variants.find((variant) => variant.id === input.variantId) ??
          reject(`component ${component.id} has no variant ${input.variantId}`));
    const group = chosen?.group ?? input.group;
    if (group === undefined) reject("say which group to clear");
    const inGroup = new Set(
      component.variants.filter((variant) => variant.group === group).map((v) => v.id),
    );
    const known = new Set(component.variants.map((variant) => variant.id));
    const kept = variantList(node).filter((id) => known.has(id) && !inGroup.has(id));
    if (chosen) kept.push(chosen.id);
    // In the component's order, so the same choice is always written the same way.
    const ordered = component.variants.map((v) => v.id).filter((id) => kept.includes(id));
    return { changes: [setVariantList(node, ordered)] };
  },
});

export const instanceReset = defineCommand({
  name: "instance.reset",
  description:
    "Take back what one instance changes: the named props (or all of them), its variants, its own styles. The instance then shows the component as it is.",
  input: z.object({
    id: Id,
    /** Prop names, or "all". */
    props: z.union([z.literal("all"), z.array(z.string())]).default([]),
    variants: z.boolean().default(false),
    styles: z.boolean().default(false),
  }),
  permission: "design.write",
  destructive: true,
  run(ctx, input) {
    const { node, component } = requireInstance(ctx.doc, input.id);
    const names = input.props === "all" ? component.props.map((prop) => prop.name) : input.props;
    const unset = names
      .filter((name) => name !== VARIANT_PROP && Object.hasOwn(node.props, name))
      .map((name) => `props.${name}`);
    if (input.variants && Object.hasOwn(node.props, VARIANT_PROP))
      unset.push(`props.${VARIANT_PROP}`);
    const changes: Change[] = [];
    if (unset.length > 0)
      changes.push({ op: "patch", table: "nodes", id: node.id, set: {}, unset });
    if (input.styles)
      for (const style of Object.values(ctx.doc.styles))
        if (style.sourceId === node.id) changes.push({ op: "del", table: "styles", id: style.id });
    return { changes };
  },
});

export const instanceDetach = defineCommand({
  name: "instance.detach",
  description:
    "Turn one instance into the plain elements it draws, looking the same. It no longer follows the component. The node keeps its id.",
  input: z.object({ id: Id }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const { node } = requireInstance(ctx.doc, input.id);
    return { changes: detachChanges(ctx, ctx.doc, node), result: { id: node.id } };
  },
});

export const instanceSwap = defineCommand({
  name: "instance.swap",
  description:
    "Make an instance an instance of another component. Props and slot content the two components have in common (by name) are kept; the rest goes.",
  input: z.object({ id: Id, componentId: Id }),
  permission: "design.write",
  destructive: true,
  run(ctx, input) {
    const { node, component } = requireInstance(ctx.doc, input.id);
    const next = requireComponent(ctx.doc, input.componentId);
    if (next.id === component.id) return { changes: [] };
    const into = masterOf(ctx.doc, node);
    if (into && componentOrder(ctx.doc, next.id).includes(into.id))
      reject(`${next.name} contains ${into.name}, so it cannot be placed inside it`);
    const props: Record<string, JsonValue> = {};
    for (const [name, value] of Object.entries(node.props)) {
      if (name === VARIANT_PROP) continue;
      // A prop of the old component the new one lacks is dropped; anything else is not ours.
      const wasProp = component.props.some((prop) => prop.name === name);
      if (!wasProp || next.props.some((prop) => prop.name === name)) props[name] = value;
    }
    const variants = variantList(node).filter((id) => next.variants.some((v) => v.id === id));
    if (variants.length > 0) props[VARIANT_PROP] = variants.join(" ");
    const bindings = Object.fromEntries(
      Object.entries(node.bindings).filter(([name]) => next.props.some((p) => p.name === name)),
    );
    const changes: Change[] = [
      put("nodes", { ...node, tag: componentTag(next.id), props, bindings }),
    ];
    for (const child of children(ctx.doc, node.id)) {
      const name = child.props[SLOT_NAME_PROP];
      if (child.kind !== "slot" || !next.slots.some((slot) => slot.name === name))
        changes.push(...removeSubtree(ctx.doc, child.id));
    }
    return { changes };
  },
});

export const componentCommands = [
  componentCreate,
  componentRename,
  componentDuplicate,
  componentRemove,
  componentSetProps,
  componentBindProp,
  componentUnbindProp,
  componentAddVariant,
  componentUpdateVariant,
  componentRemoveVariant,
  componentAddSlot,
  componentRemoveSlot,
  instanceInsert,
  instanceSetProp,
  instanceSetVariant,
  instanceReset,
  instanceDetach,
  instanceSwap,
];

export { ComponentPropType };
