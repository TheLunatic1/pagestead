import {
  children,
  getRecord,
  instancesOf,
  isAncestor,
  isLeafKind,
  masterOf,
  orderAt,
  orderKeys,
  slotFills,
  styleOwner,
  subtree,
  variantSource,
} from "@pagestead/doc";
import {
  BASE_BREAKPOINT,
  type Change,
  CONFIG_KEYS,
  type Document,
  Id,
  Json,
  type JsonValue,
  leafNodeId,
  type Node,
  NodeKind,
  SITE_ID,
  type StyleDecl,
  styleDeclId,
} from "@pagestead/schema";
import { z } from "zod";
import { type CommandContext, defineCommand, reject } from "./registry.ts";

const put = <T extends { id: string }>(table: Change["table"], record: T): Change => ({
  op: "put",
  table,
  id: record.id,
  value: record as unknown as Record<string, JsonValue>,
});

function requireNode(doc: Document, id: string): Node {
  return getRecord(doc.nodes, id) ?? reject(`node ${id} does not exist`);
}

/** Refuse to put anything beside a component's own element: only that element is drawn. */
export function requireNotFrame(doc: Document, parent: Node): void {
  if (parent.parentId === null && masterOf(doc, parent))
    reject("a component has one outer element; put it inside that one");
}

function requireBreakpoint(doc: Document, breakpointId: string): void {
  if (!getRecord(doc.breakpoints, breakpointId))
    reject(`breakpoint ${breakpointId} does not exist`);
}

function requireStyleTarget(doc: Document, sourceId: string, breakpointId: string): void {
  if (
    !getRecord(doc.nodes, sourceId) &&
    !getRecord(doc.styleSources, sourceId) &&
    !variantSource(doc, sourceId)
  )
    reject(`style source ${sourceId} does not exist`);
  requireBreakpoint(doc, breakpointId);
}

function styleDecl(
  sourceId: string,
  breakpointId: string,
  state: string,
  property: string,
  value: string,
): StyleDecl {
  return {
    id: styleDeclId(sourceId, breakpointId, state, property),
    sourceId,
    breakpointId,
    state,
    property,
    value,
  };
}

/** Local styles of a new node beyond the base breakpoint, or in a state such as ":hover". */
export interface StyleRuleInput {
  /** Default "base". */
  breakpointId?: string;
  /** "" (default) or a pseudo selector such as ":hover". */
  state?: string;
  declarations: Record<string, string>;
}

const Declarations = z.record(z.string().min(1), z.string().min(1));

/** A node to create, with its children. Used by node.insert and by HTML import. */
export interface NodeInput {
  kind?: NodeKind;
  tag?: string;
  text?: string;
  props?: Record<string, JsonValue>;
  bindings?: Record<string, string>;
  classes?: string[];
  /** Local styles at the base breakpoint: CSS property -> value. */
  styles?: Record<string, string>;
  /** Local styles at other breakpoints and in states. Applied after `styles`. */
  styleRules?: StyleRuleInput[];
  children?: NodeInput[];
}

export const NodeInput: z.ZodType<NodeInput> = z.lazy(() =>
  z.object({
    kind: NodeKind.optional(),
    tag: z.string().optional(),
    text: z.string().optional(),
    props: z.record(z.string(), Json).optional(),
    bindings: z.record(z.string(), z.string()).optional(),
    classes: z.array(Id).optional(),
    styles: z.record(z.string(), z.string().min(1)).optional(),
    styleRules: z
      .array(
        z.object({
          breakpointId: Id.optional(),
          state: z.string().optional(),
          declarations: Declarations,
        }),
      )
      .optional(),
    children: z.array(NodeInput).optional(),
  }),
);

/** Changes that create `input` and its descendants. Returns the id of the new node. */
export function buildNode(
  ctx: CommandContext,
  input: NodeInput,
  pageId: string,
  parentId: string | null,
  order: string,
  changes: Change[],
): string {
  const kind = input.kind ?? (input.text !== undefined && !input.tag ? "text" : "element");
  const leaf = isLeafKind(kind);
  // Text and comments carry no attributes in a page file, so their id is one the file
  // can work out again: parent and order key. It then stays, whatever happens around it.
  const id = leaf && parentId !== null ? ctx.derivedId(leafNodeId(parentId, order)) : ctx.newId();
  const node: Node = {
    id,
    pageId,
    parentId,
    order,
    kind,
    props: input.props ?? {},
    bindings: input.bindings ?? {},
    classes: input.classes ?? [],
  };
  if (leaf) node.text = input.text ?? "";
  else if (input.tag !== undefined || kind === "element") node.tag = input.tag ?? "div";
  changes.push(put("nodes", node));

  for (const [property, value] of Object.entries(input.styles ?? {}))
    changes.push(put("styles", styleDecl(id, BASE_BREAKPOINT, "", property, value)));
  for (const rule of input.styleRules ?? []) {
    const breakpointId = rule.breakpointId ?? BASE_BREAKPOINT;
    requireBreakpoint(ctx.doc, breakpointId);
    for (const [property, value] of Object.entries(rule.declarations))
      changes.push(put("styles", styleDecl(id, breakpointId, rule.state ?? "", property, value)));
  }

  const kids: NodeInput[] = [...(input.children ?? [])];
  // Shorthand: an element given text gets one text child.
  if (!leaf && input.text !== undefined) kids.unshift({ kind: "text", text: input.text });
  if (leaf && kids.length > 0) reject(`a ${kind} node cannot have children`);
  const keys = orderKeys(kids.length);
  kids.forEach((child, i) => {
    buildNode(ctx, child, pageId, id, keys[i]!, changes);
  });
  return id;
}

export const pageCreate = defineCommand({
  name: "page.create",
  description: "Create a page at a path, with an empty body.",
  input: z.object({
    path: z.string().startsWith("/"),
    title: z.string().default("Untitled"),
  }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    for (const page of Object.values(ctx.doc.pages))
      if (page.path === input.path) reject(`a page already exists at ${input.path}`);
    const id = ctx.newId();
    const changes: Change[] = [];
    const rootNodeId = buildNode(ctx, { tag: "body" }, id, null, "a0", changes);
    changes.push(put("pages", { id, path: input.path, title: input.title, meta: {}, rootNodeId }));
    return { changes, result: { pageId: id, rootNodeId } };
  },
});

export const nodeInsert = defineCommand({
  name: "node.insert",
  description:
    "Insert an element, text or component, with any children, under a parent at a position.",
  input: z.object({
    parentId: Id,
    index: z.number().int().min(0).default(Number.MAX_SAFE_INTEGER),
    node: NodeInput,
  }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const parent = requireNode(ctx.doc, input.parentId);
    if (isLeafKind(parent.kind)) reject(`cannot insert into a ${parent.kind} node`);
    requireNotFrame(ctx.doc, parent);
    const changes: Change[] = [];
    const order = orderAt(ctx.doc, parent.id, input.index);
    const id = buildNode(ctx, input.node, parent.pageId, parent.id, order, changes);
    return { changes, result: { id } };
  },
});

export const nodeMove = defineCommand({
  name: "node.move",
  description: "Move a node to a position under a parent on the same page (reorder or reparent).",
  input: z.object({ id: Id, parentId: Id, index: z.number().int().min(0) }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const node = requireNode(ctx.doc, input.id);
    const parent = requireNode(ctx.doc, input.parentId);
    if (node.parentId === null) reject("the page root cannot be moved");
    if (isLeafKind(parent.kind)) reject(`cannot move into a ${parent.kind} node`);
    if (parent.pageId !== node.pageId) reject("cannot move a node to another page");
    if (parent.id === node.id || isAncestor(ctx.doc, node.id, parent.id))
      reject("cannot move a node into itself");
    if (parent.id !== node.parentId) requireNotFrame(ctx.doc, parent);
    const order = orderAt(ctx.doc, parent.id, input.index, node.id);
    return {
      changes: [
        {
          op: "patch",
          table: "nodes",
          id: node.id,
          set: { parentId: parent.id, order },
          unset: [],
        },
      ],
    };
  },
});

export const nodeRemove = defineCommand({
  name: "node.remove",
  description: "Delete a node, everything inside it, and their local styles.",
  input: z.object({ id: Id }),
  permission: "design.write",
  destructive: true,
  run(ctx, input) {
    const node = requireNode(ctx.doc, input.id);
    if (node.parentId === null) reject("the page root cannot be removed");
    const component = masterOf(ctx.doc, node);
    if (component && node.parentId === component.rootNodeId && !isLeafKind(node.kind))
      reject("this is the component itself; delete the component instead");
    return { changes: removeSubtree(ctx.doc, node.id) };
  },
});

/**
 * Changes that delete a node and everything inside it, with what belongs to them: their
 * styles (in a master, also what the variants change about them) and, in a master, the
 * slots they were, with what every instance had put in those.
 */
export function removeSubtree(doc: Document, nodeId: string): Change[] {
  return removeSubtrees(doc, [nodeId]);
}

/** The same for several nodes at once; one may be inside another. */
export function removeSubtrees(doc: Document, nodeIds: readonly string[]): Change[] {
  const removed = new Map<string, number>();
  const lost = new Map<string, Set<string>>();
  const queue = [...nodeIds];
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    if (removed.has(id)) continue;
    const inside = subtree(doc, id);
    for (const node of inside) removed.set(node.id, depthOf(doc, node.id));
    const component = masterOf(doc, inside[0]);
    const slots = component?.slots.filter((slot) => removed.has(slot.nodeId)) ?? [];
    if (!component || slots.length === 0) continue;
    const names = lost.get(component.id) ?? new Set<string>();
    lost.set(component.id, names);
    for (const slot of slots) names.add(slot.name);
    queue.push(...fillsOf(doc, component.id, names));
  }

  const changes: Change[] = [];
  for (const decl of Object.values(doc.styles)) {
    const owner = styleOwner(doc, decl.sourceId);
    if (owner !== undefined && removed.has(owner))
      changes.push({ op: "del", table: "styles", id: decl.id });
  }
  for (const [id, names] of lost)
    changes.push({
      op: "patch",
      table: "components",
      id,
      set: { slots: doc.components[id]!.slots.filter((slot) => !names.has(slot.name)) },
      unset: [],
    });
  // Children before parents, so every intermediate state is still a tree.
  for (const [id] of [...removed].sort((a, b) => b[1] - a[1]))
    changes.push({ op: "del", table: "nodes", id });
  return changes;
}

function depthOf(doc: Document, nodeId: string): number {
  let depth = 0;
  for (let at = doc.nodes[nodeId]?.parentId; at; at = doc.nodes[at]?.parentId) depth++;
  return depth;
}

/** The slot nodes instances of a component hold for the named slots. */
export function fillsOf(
  doc: Document,
  componentId: string,
  slotNames: ReadonlySet<string>,
): string[] {
  return instancesOf(doc, componentId).flatMap((use) =>
    [...slotFills(doc, use.id)].filter(([name]) => slotNames.has(name)).map(([, fill]) => fill.id),
  );
}

export const nodeDuplicate = defineCommand({
  name: "node.duplicate",
  description:
    "Copy a node with everything inside it and all their local styles. The copy goes right after the original, or under parentId at index when given. Returns the id of the copy.",
  input: z.object({
    id: Id,
    /** false copies the node alone, without what is inside it. */
    deep: z.boolean().default(true),
    /** Where the copy goes instead of right after the original. Same page only. */
    parentId: Id.optional(),
    /** Position among the children of `parentId` as they are now; the end when left out. */
    index: z.number().int().min(0).optional(),
  }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const source = requireNode(ctx.doc, input.id);
    if (source.parentId === null) reject("the page root cannot be duplicated");
    let parentId = source.parentId;
    let index: number;
    if (input.parentId !== undefined) {
      const parent = requireNode(ctx.doc, input.parentId);
      if (isLeafKind(parent.kind)) reject(`cannot insert into a ${parent.kind} node`);
      if (parent.pageId !== source.pageId) reject("cannot duplicate a node onto another page");
      parentId = parent.id;
      index = input.index ?? Number.MAX_SAFE_INTEGER;
    } else {
      if (input.index !== undefined) reject("index needs parentId");
      index = children(ctx.doc, parentId).findIndex((n) => n.id === source.id) + 1;
    }
    requireNotFrame(ctx.doc, requireNode(ctx.doc, parentId));

    const bySource = new Map<string, StyleDecl[]>();
    const originals = input.deep ? subtree(ctx.doc, source.id) : [source];
    const wanted = new Set(originals.map((n) => n.id));
    for (const decl of Object.values(ctx.doc.styles)) {
      // In a master, what the variants change about a node is copied with it.
      const owner = styleOwner(ctx.doc, decl.sourceId);
      if (owner === undefined || !wanted.has(owner)) continue;
      const list = bySource.get(owner);
      if (list) list.push(decl);
      else bySource.set(owner, [decl]);
    }

    const changes: Change[] = [];
    // `originals` lists parents before children, so a copy's parent already has its new id.
    const copies = new Map<string, string>();
    for (const original of originals) {
      const isTop = original.id === source.id;
      const copyParent = isTop ? parentId : copies.get(original.parentId!)!;
      const order = isTop ? orderAt(ctx.doc, parentId, index) : original.order;
      const id = isLeafKind(original.kind)
        ? ctx.derivedId(leafNodeId(copyParent, order))
        : ctx.newId();
      copies.set(original.id, id);
      changes.push(put("nodes", { ...original, id, parentId: copyParent, order }));
      for (const decl of bySource.get(original.id) ?? []) {
        const sourceId = id + decl.sourceId.slice(original.id.length);
        changes.push(
          put(
            "styles",
            styleDecl(sourceId, decl.breakpointId, decl.state, decl.property, decl.value),
          ),
        );
      }
    }
    return { changes, result: { id: copies.get(source.id)! } };
  },
});

export const nodeSetProps = defineCommand({
  name: "node.setProps",
  description: "Set or remove attributes of an element or props of a component.",
  input: z.object({
    id: Id,
    set: z.record(z.string(), Json).default({}),
    unset: z.array(z.string()).default([]),
  }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const node = requireNode(ctx.doc, input.id);
    if (isLeafKind(node.kind)) reject(`a ${node.kind} node has no props`);
    const set: Record<string, JsonValue> = {};
    for (const [key, value] of Object.entries(input.set)) set[`props.${key}`] = value;
    return {
      changes: [
        {
          op: "patch",
          table: "nodes",
          id: node.id,
          set,
          unset: input.unset.map((key) => `props.${key}`),
        },
      ],
    };
  },
});

export const nodeSetText = defineCommand({
  name: "node.setText",
  description:
    "Change text. Give a text or comment node, or an element whose only content is one piece of text.",
  input: z.object({ id: Id, text: z.string() }),
  permission: "content.write",
  destructive: false,
  run(ctx, input) {
    let node = requireNode(ctx.doc, input.id);
    const holder = isLeafKind(node.kind) && node.parentId ? ctx.doc.nodes[node.parentId] : node;
    if (/^(script|style)$/i.test(holder?.tag ?? "") && !ctx.can("code.write"))
      reject("this is code, not text; changing it requires the code.write permission");
    if (!isLeafKind(node.kind)) {
      const kids = children(ctx.doc, node.id);
      if (kids.length === 0) {
        const changes: Change[] = [];
        buildNode(ctx, { kind: "text", text: input.text }, node.pageId, node.id, "a0", changes);
        return { changes };
      }
      const only = kids[0]!;
      if (kids.length !== 1 || only.kind !== "text")
        reject("this element contains more than plain text; target a text node inside it");
      node = only;
    }
    return {
      changes: [{ op: "patch", table: "nodes", id: node.id, set: { text: input.text }, unset: [] }],
    };
  },
});

const styleTarget = {
  /** A node id for its own style, or a class id. */
  sourceId: Id,
  breakpointId: Id.default(BASE_BREAKPOINT),
  /** "" or a pseudo selector such as ":hover". */
  state: z.string().default(""),
};

export const styleSet = defineCommand({
  name: "style.set",
  description:
    "Set CSS declarations on a node or class, for a breakpoint and an optional state such as :hover.",
  input: z.object({
    ...styleTarget,
    declarations: Declarations,
  }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    requireStyleTarget(ctx.doc, input.sourceId, input.breakpointId);
    const changes = Object.entries(input.declarations).map(([property, value]) =>
      put("styles", styleDecl(input.sourceId, input.breakpointId, input.state, property, value)),
    );
    return { changes };
  },
});

export const styleUnset = defineCommand({
  name: "style.unset",
  description: "Remove CSS declarations from a node or class, for a breakpoint and state.",
  input: z.object({ ...styleTarget, properties: z.array(z.string().min(1)) }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    requireStyleTarget(ctx.doc, input.sourceId, input.breakpointId);
    const changes: Change[] = [];
    for (const property of input.properties) {
      const id = styleDeclId(input.sourceId, input.breakpointId, input.state, property);
      if (getRecord(ctx.doc.styles, id)) changes.push({ op: "del", table: "styles", id });
    }
    return { changes };
  },
});

export const siteUpdate = defineCommand({
  name: "site.update",
  description:
    "Change what belongs to the whole site: its name, its settings, and the custom CSS kept after the classes and after the tokens.",
  input: z.object({
    name: z.string().optional(),
    /** Settings to set, by key. */
    set: z.record(z.string(), Json).default({}),
    /** Setting keys to remove. */
    unset: z.array(z.string()).default([]),
    /** CSS text to keep verbatim; null removes it. */
    customCss: z
      .object({
        classes: z.string().nullable().optional(),
        tokens: z.string().nullable().optional(),
      })
      .default({}),
    /** Unknown cms.config.json keys to set; null removes one. */
    config: z.record(z.string(), Json).default({}),
  }),
  permission: "admin",
  destructive: false,
  run(ctx, input) {
    if (!getRecord(ctx.doc.site, SITE_ID)) reject("the site record is missing");
    const set: Record<string, JsonValue> = {};
    const unset: string[] = [];
    const assign = (path: string, value: JsonValue) =>
      Object.defineProperty(set, path, { value, enumerable: true });
    if (input.name !== undefined) assign("name", input.name);
    for (const [key, value] of Object.entries(input.set)) assign(`settings.${key}`, value);
    for (const key of input.unset) unset.push(`settings.${key}`);
    for (const part of ["classes", "tokens"] as const) {
      const css = input.customCss[part];
      if (css === null) unset.push(`customCss.${part}`);
      else if (css !== undefined) assign(`customCss.${part}`, css);
    }
    for (const [key, value] of Object.entries(input.config)) {
      if ((CONFIG_KEYS as readonly string[]).includes(key))
        reject(`"${key}" is not a free config key: it has a meaning of its own`);
      if (value === null) unset.push(`config.${key}`);
      else assign(`config.${key}`, value);
    }
    if (Object.keys(set).length + unset.length === 0) reject("nothing to change");
    return { changes: [{ op: "patch", table: "site", id: SITE_ID, set, unset }] };
  },
});

export const coreCommands = [
  siteUpdate,
  pageCreate,
  nodeInsert,
  nodeMove,
  nodeRemove,
  nodeDuplicate,
  nodeSetProps,
  nodeSetText,
  styleSet,
  styleUnset,
];
