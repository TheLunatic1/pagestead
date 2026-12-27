import {
  apply,
  children,
  getRecord,
  isAncestor,
  isLeafKind,
  masterOf,
  orderAt,
  orderKeys,
  scopeRootId,
  styleOwner,
} from "@pagestead/doc";
import type { Change, Document, JsonValue, Node } from "@pagestead/schema";
import { Id } from "@pagestead/schema";
import { z } from "zod";
import { fillsOf, removeSubtrees } from "./core.ts";
import { defineCommand, reject } from "./registry.ts";

function requireNode(doc: Document, id: string): Node {
  return getRecord(doc.nodes, id) ?? reject(`node ${id} does not exist`);
}

/** Every node of a page in the order it is drawn: parents before children, siblings in order. */
function documentOrder(doc: Document, rootId: string): Map<string, number> {
  const order = new Map<string, number>();
  const stack = [rootId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    order.set(id, order.size);
    const kids = children(doc, id);
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]!.id);
  }
  return order;
}

/** Tags a wrapper may have: plain boxes and a link, never something that runs or embeds. */
const WRAPPER_TAGS = [
  "div",
  "section",
  "article",
  "aside",
  "header",
  "footer",
  "main",
  "nav",
  "ul",
  "ol",
  "li",
  "figure",
  "form",
  "a",
  "span",
] as const;

export const nodeWrap = defineCommand({
  name: "node.wrap",
  description:
    "Put one or more nodes of a page inside a new element. The new element takes the place of the first of them; the nodes keep their order. Returns the id of the new element.",
  input: z.object({
    ids: z.array(Id).min(1).max(500),
    tag: z.enum(WRAPPER_TAGS).default("div"),
  }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const doc = ctx.doc;
    const unique = [...new Set(input.ids)];
    const nodes = unique.map((id) => requireNode(doc, id));
    const first = nodes[0]!;
    for (const node of nodes) {
      if (node.parentId === null) reject("the page root cannot be wrapped");
      if (node.pageId !== first.pageId) reject("the nodes are on different pages");
    }
    // A node inside another one of the list moves along with it.
    const tops = nodes.filter(
      (node) => !nodes.some((other) => other.id !== node.id && isAncestor(doc, other.id, node.id)),
    );
    const rootId = scopeRootId(doc, first.pageId) ?? reject("the page is missing");
    const position = documentOrder(doc, rootId);
    tops.sort((a, b) => (position.get(a.id) ?? 0) - (position.get(b.id) ?? 0));

    const lead = tops[0]!;
    const parentId = lead.parentId!;
    const id = ctx.newId();
    const wrapper: Node = {
      id,
      pageId: lead.pageId,
      parentId,
      // The first node leaves this place as it moves in, so the key is free to reuse.
      order: lead.order,
      kind: "element",
      tag: input.tag,
      props: {},
      bindings: {},
      classes: [],
    };
    const changes: Change[] = [
      { op: "put", table: "nodes", id, value: wrapper as unknown as Record<string, JsonValue> },
    ];
    const keys = orderKeys(tops.length);
    tops.forEach((node, i) => {
      changes.push({
        op: "patch",
        table: "nodes",
        id: node.id,
        set: { parentId: id, order: keys[i]! },
        unset: [],
      });
    });
    return { changes, result: { id } };
  },
});

export const nodeUnwrap = defineCommand({
  name: "node.unwrap",
  description:
    "Remove an element but keep what is inside it: its children take its place in its parent, in order. Its own local styles go with it.",
  input: z.object({ id: Id }),
  permission: "design.write",
  destructive: true,
  run(ctx, input) {
    const node = requireNode(ctx.doc, input.id);
    if (node.parentId === null) reject("the page root cannot be unwrapped");
    if (isLeafKind(node.kind)) reject(`a ${node.kind} node has nothing inside it`);
    const parentId = node.parentId;
    const kids = children(ctx.doc, node.id);
    if (masterOf(ctx.doc, node)?.rootNodeId === parentId)
      if (kids.length !== 1 || isLeafKind(kids[0]!.kind))
        reject("a component has one outer element; this one holds more than one thing");
    const at = children(ctx.doc, parentId).findIndex((n) => n.id === node.id);
    const changes: Change[] = [];
    // Each child's key is worked out with the ones before it already in place.
    let scratch = ctx.doc;
    kids.forEach((kid, i) => {
      const change: Change = {
        op: "patch",
        table: "nodes",
        id: kid.id,
        set: { parentId, order: orderAt(scratch, parentId, at + i, kid.id) },
        unset: [],
      };
      changes.push(change);
      scratch = apply(scratch, [change]);
    });
    for (const decl of Object.values(ctx.doc.styles))
      if (styleOwner(ctx.doc, decl.sourceId) === node.id)
        changes.push({ op: "del", table: "styles", id: decl.id });
    const component = masterOf(ctx.doc, node);
    const slot = component?.slots.find((entry) => entry.nodeId === node.id);
    if (component && slot) {
      // What instances had put in it has no place to be drawn any more.
      changes.push(
        ...removeSubtrees(ctx.doc, fillsOf(ctx.doc, component.id, new Set([slot.name]))),
      );
      changes.push({
        op: "patch",
        table: "components",
        id: component.id,
        set: { slots: component.slots.filter((entry) => entry !== slot) },
        unset: [],
      });
    }
    changes.push({ op: "del", table: "nodes", id: node.id });
    return { changes, result: { ids: kids.map((kid) => kid.id) } };
  },
});

export const structureCommands = [nodeWrap, nodeUnwrap];
