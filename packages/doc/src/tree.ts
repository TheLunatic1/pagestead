import type { Document, Node, NodeKind } from "@pagestead/schema";
import { generateKeyBetween } from "fractional-indexing";
import { getRecord } from "./apply.ts";

/** Text and comments: nodes that hold a string and can never have children. */
export function isLeafKind(kind: NodeKind): boolean {
  return kind === "text" || kind === "comment";
}

type ChildIndex = Map<string | null, Node[]>;
const cache = new WeakMap<Document["nodes"], ChildIndex>();

function compare(a: Node, b: Node): number {
  if (a.order !== b.order) return a.order < b.order ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** parentId -> children in sibling order. Cached per `doc.nodes` object. */
export function childIndex(doc: Document): ChildIndex {
  const hit = cache.get(doc.nodes);
  if (hit) return hit;
  const index: ChildIndex = new Map();
  for (const node of Object.values(doc.nodes)) {
    const list = index.get(node.parentId);
    if (list) list.push(node);
    else index.set(node.parentId, [node]);
  }
  for (const list of index.values()) list.sort(compare);
  cache.set(doc.nodes, index);
  return index;
}

export function children(doc: Document, parentId: string): readonly Node[] {
  return childIndex(doc).get(parentId) ?? [];
}

/** The node and everything under it, parents before children. */
export function subtree(doc: Document, id: string): Node[] {
  const root = getRecord(doc.nodes, id);
  if (!root) return [];
  const out: Node[] = [];
  const stack = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    out.push(node);
    const kids = children(doc, node.id);
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]!);
  }
  return out;
}

export function isAncestor(doc: Document, ancestorId: string, id: string): boolean {
  const seen = new Set<string>();
  let current = getRecord(doc.nodes, id)?.parentId ?? null;
  while (current !== null && !seen.has(current)) {
    if (current === ancestorId) return true;
    seen.add(current);
    current = getRecord(doc.nodes, current)?.parentId ?? null;
  }
  return false;
}

/**
 * An order key that places a node at `index` among the children of `parentId`.
 * `movingId` is left out of the sibling list (use it when reordering).
 */
export function orderAt(doc: Document, parentId: string, index: number, movingId?: string): string {
  const siblings = children(doc, parentId).filter((n) => n.id !== movingId);
  const at = Math.max(0, Math.min(index, siblings.length));
  const before = siblings[at - 1]?.order ?? null;
  let after = siblings[at]?.order ?? null;
  // Concurrent inserts can leave equal keys; fall back to appending after `before`.
  if (before !== null && after !== null && before >= after) after = null;
  return generateKeyBetween(before, after);
}

/** `count` increasing order keys for the children of a new parent. */
export function orderKeys(count: number): string[] {
  const keys: string[] = [];
  let last: string | null = null;
  for (let i = 0; i < count; i++) {
    last = generateKeyBetween(last, null);
    keys.push(last);
  }
  return keys;
}
