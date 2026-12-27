import type { Rect } from "./drop.ts";

export interface MarqueeNode {
  id: string;
  parentId: string | null;
  rect: Rect;
}

const intersects = (a: Rect, b: Rect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const encloses = (outer: Rect, inner: Rect) =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width &&
  inner.y + inner.height <= outer.y + outer.height;

/**
 * What a marquee selects. Everything it fully encloses, taken at the outermost level
 * (a card, not also each thing in the card). When it encloses nothing whole, the
 * innermost elements it touches: dragging across part of a heading picks the heading.
 */
export function marqueeHits(nodes: readonly MarqueeNode[], marquee: Rect): string[] {
  if (marquee.width <= 0 && marquee.height <= 0) return [];
  const visible = nodes.filter((node) => node.rect.width > 0 || node.rect.height > 0);
  const enclosed = new Set(
    visible.filter((node) => encloses(marquee, node.rect)).map((node) => node.id),
  );
  if (enclosed.size > 0)
    return visible
      .filter((node) => enclosed.has(node.id) && !(node.parentId && enclosed.has(node.parentId)))
      .map((node) => node.id);
  const touched = visible.filter((node) => intersects(node.rect, marquee));
  const parents = new Set(touched.map((node) => node.parentId));
  return touched.filter((node) => !parents.has(node.id)).map((node) => node.id);
}
