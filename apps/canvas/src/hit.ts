import {
  acceptsChildren,
  canDrop,
  type DropContext,
  dropLabel,
  isFree,
} from "@pagestead/canvas-protocol";
import { children } from "@pagestead/doc";
import { ISLAND_TAG, SLOT_TAG } from "@pagestead/renderer";
import type { Document } from "@pagestead/schema";
import {
  type ChildBox,
  type ContainerLayout,
  type Insertion,
  inEdgeZone,
  insertionIndex,
  layoutFromStyle,
  type Point,
  type Rect,
} from "./drop.ts";

const found = new Map<string, HTMLElement>();

/**
 * A list of entries draws its design once per entry, each copy with the same node ids. The
 * one the person points at is the one that is outlined, measured and edited. `whole`: take
 * everything in that copy along, for what is about to be dragged or dropped there; true when
 * that was another copy until now, so what was measured no longer holds.
 */
export function pointAtCopy(target: EventTarget | Element | null, whole: boolean): boolean {
  const element = target instanceof Element ? target.closest<HTMLElement>("[data-n]") : null;
  const entry = element?.dataset.entry;
  if (!element || entry === undefined) return false;
  let copy = element;
  for (let up: HTMLElement | null = element; up; up = up.parentElement) {
    if (up.dataset.n === undefined) continue;
    if (up.dataset.entry !== entry) break;
    copy = up;
    if (!whole) found.set(up.dataset.n, up);
  }
  if (!whole || found.get(element.dataset.n!) === element) return false;
  found.set(copy.dataset.n!, copy);
  for (const part of copy.querySelectorAll<HTMLElement>("[data-n]"))
    if (part.dataset.entry === entry) found.set(part.dataset.n!, part);
  return true;
}

/**
 * The element that draws a node. Looking one up walks the document, and a large
 * selection asks for hundreds per frame, so the answer is remembered for as long as
 * the element is still in the page and still that node's.
 */
export function elementOf(id: string): HTMLElement | null {
  const known = found.get(id);
  if (known?.isConnected && known.dataset.n === id && known.closest("cms-ghost") === null)
    return known;
  const element = document.querySelector<HTMLElement>(`[data-n="${CSS.escape(id)}"]`);
  if (element) found.set(id, element);
  else found.delete(id);
  return element;
}

/** The box children are laid out in: inside the element's border and padding. Viewport coordinates. */
export function contentRect(element: Element): Rect {
  const r = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  const px = (value: string) => Number.parseFloat(value) || 0;
  const left = px(style.borderLeftWidth) + px(style.paddingLeft);
  const top = px(style.borderTopWidth) + px(style.paddingTop);
  const right = px(style.borderRightWidth) + px(style.paddingRight);
  const bottom = px(style.borderBottomWidth) + px(style.paddingBottom);
  return {
    x: r.x + left,
    y: r.y + top,
    width: Math.max(0, r.width - left - right),
    height: Math.max(0, r.height - top - bottom),
  };
}

/**
 * The box things are placed by position in: the content box across, the whole height down.
 * Space above and below often follows the width of the window (`8vw`), and an offset in
 * pixels measured from it would end up outside on a narrower screen.
 */
export function placeRect(element: Element): Rect {
  const r = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  const top = Number.parseFloat(style.borderTopWidth) || 0;
  const bottom = Number.parseFloat(style.borderBottomWidth) || 0;
  return {
    ...contentRect(element),
    y: r.y + top,
    height: Math.max(0, r.height - top - bottom),
  };
}

/** The node under a DOM node: the nearest element that carries a node id. */
export function nodeIdAt(target: EventTarget | Element | null): string | undefined {
  const element = target instanceof Element ? target : null;
  return element?.closest<HTMLElement>("[data-n]")?.dataset.n;
}

/**
 * The box of an element on screen. A code component's wrapper (and the slot that holds
 * its children) is `display: contents`: it has no box of its own, so its box is the
 * one around whatever it contains.
 */
export function boxOf(element: Element): DOMRect {
  const own = element.getBoundingClientRect();
  if (own.width > 0 || own.height > 0) return own;
  if (getComputedStyle(element).display !== "contents") return own;
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  const range = document.createRange();
  for (const child of element.childNodes) {
    let rect: DOMRect | undefined;
    if (child instanceof Element) rect = boxOf(child);
    else if (child.nodeType === Node.TEXT_NODE) {
      range.selectNodeContents(child);
      rect = range.getBoundingClientRect();
    }
    if (!rect || (rect.width === 0 && rect.height === 0)) continue;
    left = Math.min(left, rect.left);
    top = Math.min(top, rect.top);
    right = Math.max(right, rect.right);
    bottom = Math.max(bottom, rect.bottom);
  }
  return left > right ? own : new DOMRect(left, top, right - left, bottom - top);
}

export function rectOf(element: Element): Rect {
  const r = boxOf(element);
  return { x: r.x, y: r.y, width: r.width, height: r.height };
}

/** Where a code component's code put its `children`: its own slot, not a nested component's. */
function slotOf(element: Element): Element | undefined {
  if (element.localName !== ISLAND_TAG) return undefined;
  return [...element.querySelectorAll(SLOT_TAG)].find(
    (slot) => slot.parentElement?.closest("[data-n]") === element,
  );
}

interface Measured {
  layout: ContainerLayout;
  /** In page coordinates, so scrolling during a drag does not invalidate them. */
  rect: Rect;
  kids: ChildBox[];
  count: number;
}

export interface Resolved {
  parentId: string;
  index: number;
  label: string;
  /** Viewport coordinates. */
  container: Rect;
  line: Insertion["line"] | null;
  /** The target is a free container: the drop is placed by position, not by order. */
  free: boolean;
}

/** Measurements of the containers visited during one drag. The page does not change meanwhile. */
export type DragCache = Map<string, Measured>;

function measure(doc: Document, id: string): Measured | undefined {
  const element = elementOf(id);
  if (!element) return undefined;
  const sx = window.scrollX;
  const sy = window.scrollY;
  const toPage = (r: DOMRect): Rect => ({
    x: r.x + sx,
    y: r.y + sy,
    width: r.width,
    height: r.height,
  });
  // A code component's children sit in its slot, wherever the component's markup
  // placed that; everything else, the page root (<body>) included, holds its own.
  const slot = slotOf(element);
  const holder = slot ?? element;
  // The element that lays the children out: for a component, the one around its slot.
  const box = slot?.parentElement ?? element;
  const kidsOfDoc = children(doc, id);
  const domKids = holder.childNodes;
  // A comment draws nothing, so it has no DOM node to line up with.
  const drawn = kidsOfDoc.filter((kid) => kid.kind !== "comment");
  const aligned = domKids.length === drawn.length;
  let at = 0;
  const kids: ChildBox[] = [];
  let inline = kidsOfDoc.length > 0;
  const range = document.createRange();
  kidsOfDoc.forEach((kid, index) => {
    let rect: DOMRect | undefined;
    if (kid.kind === "comment") return;
    const domIndex = at++;
    if (kid.kind === "text") {
      const node = aligned ? domKids[domIndex] : undefined;
      if (node?.nodeType === Node.TEXT_NODE) {
        range.selectNodeContents(node);
        rect = range.getBoundingClientRect();
      }
    } else {
      const el = elementOf(kid.id);
      if (el) {
        rect = boxOf(el);
        if (!getComputedStyle(el).display.startsWith("inline")) inline = false;
      }
    }
    if (rect && (rect.width > 0 || rect.height > 0)) kids.push({ index, rect: toPage(rect) });
  });
  const style = getComputedStyle(box);
  return {
    layout: layoutFromStyle(style, inline),
    rect: toPage(boxOf(box)),
    kids,
    count: kidsOfDoc.length,
  };
}

function measured(doc: Document, id: string, cache: DragCache): Measured | undefined {
  let hit = cache.get(id);
  if (!hit) {
    hit = measure(doc, id);
    if (hit) cache.set(id, hit);
  }
  return hit;
}

const isVertical = (layout: ContainerLayout) =>
  layout.flow === "block" || layout.flow === "column" || layout.flow === "column-reverse";

/**
 * The place a drop at `point` (viewport coordinates) would land: the deepest valid
 * container under the pointer, or its parent when the pointer is on its edge.
 */
export function resolveDrop(
  doc: Document,
  rootId: string,
  point: Point,
  dragged: readonly string[],
  cache: DragCache,
  context: DropContext = {},
  rootOnly = false,
): Resolved | null {
  const accepts = (parentId: string) =>
    dragged.length === 0
      ? canDrop(doc, null, parentId, context)
      : dragged.every((draggedId) => canDrop(doc, draggedId, parentId, context));
  const page = { x: point.x + window.scrollX, y: point.y + window.scrollY };
  // A whole section goes between the page's sections wherever the pointer is.
  const under = document.elementFromPoint(point.x, point.y);
  if (pointAtCopy(under, true)) cache.clear();
  let id = rootOnly ? rootId : (nodeIdAt(under) ?? rootId);
  if (!doc.nodes[id]) return null;

  // Walk up to something that accepts the drop.
  let via: string | undefined;
  while (!accepts(id)) {
    const parentId = doc.nodes[id]?.parentId;
    if (!parentId) return null;
    via = id;
    id = parentId;
  }
  // On the edge of a container the drop goes beside it, so nested boxes stay reachable.
  const parentId = doc.nodes[id]?.parentId;
  if (via === undefined && parentId && accepts(parentId)) {
    const self = measured(doc, id, cache);
    const parent = measured(doc, parentId, cache);
    if (self && parent && inEdgeZone(self.rect, page, isVertical(parent.layout))) id = parentId;
  }

  const box = measured(doc, id, cache);
  if (!box || !acceptsChildren(doc, id, context)) return null;
  const insertion = insertionIndex(box.layout, box.rect, box.kids, page, box.count);
  const sx = window.scrollX;
  const sy = window.scrollY;
  // Everything in a free container shares one cell: there is no "between" to aim at.
  if (isFree(doc, id))
    return {
      parentId: id,
      index: box.count,
      label: dropLabel(doc, id),
      container: { ...box.rect, x: box.rect.x - sx, y: box.rect.y - sy },
      line: null,
      free: true,
    };
  return {
    parentId: id,
    index: insertion.index,
    free: false,
    label: dropLabel(doc, id),
    container: { ...box.rect, x: box.rect.x - sx, y: box.rect.y - sy },
    line:
      box.kids.length === 0
        ? null
        : {
            x1: insertion.line.x1 - sx,
            y1: insertion.line.y1 - sy,
            x2: insertion.line.x2 - sx,
            y2: insertion.line.y2 - sy,
          },
  };
}

/**
 * How a known place in the tree looks on the page: the container, and the line where
 * something inserted at `index` would go. null when the container is not on the page.
 */
export function visualAt(
  doc: Document,
  parentId: string,
  index: number,
  cache: DragCache,
): Pick<Resolved, "container" | "line" | "label"> | null {
  const box = measured(doc, parentId, cache);
  if (!box) return null;
  const sx = window.scrollX;
  const sy = window.scrollY;
  const container = { ...box.rect, x: box.rect.x - sx, y: box.rect.y - sy };
  const label = dropLabel(doc, parentId);
  if (box.kids.length === 0 || isFree(doc, parentId)) return { container, line: null, label };
  const next = box.kids.find((kid) => kid.index >= index)?.rect;
  const before = [...box.kids].reverse().find((kid) => kid.index < index)?.rect;
  let line: Insertion["line"];
  if (isVertical(box.layout)) {
    const y =
      next && before
        ? (before.y + before.height + next.y) / 2
        : next
          ? next.y
          : before!.y + before!.height;
    line = { x1: box.rect.x, x2: box.rect.x + box.rect.width, y1: y, y2: y };
  } else {
    const anchor = next ?? before!;
    const x = next ? next.x : before!.x + before!.width;
    line = { x1: x, x2: x, y1: anchor.y, y2: anchor.y + anchor.height };
  }
  return {
    container,
    label,
    line: { x1: line.x1 - sx, y1: line.y1 - sy, x2: line.x2 - sx, y2: line.y2 - sy },
  };
}
