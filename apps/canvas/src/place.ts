import {
  acceptsChildren,
  canDrop,
  type DropContext,
  FREE_CONTAINER_STYLES,
  type FreeLayout,
  type FreeSizes,
  freePlacement,
  isFree,
  isSlotFill,
  isTextEditable,
} from "@pagestead/canvas-protocol";
import { children, isLeafKind } from "@pagestead/doc";
import type { Document } from "@pagestead/schema";
import type { Point, Rect } from "./drop.ts";
import { contentRect, elementOf, nodeIdAt, placeRect, rectOf } from "./hit.ts";
import type { StyleSheets } from "./styles.ts";

/**
 * Placing things exactly where they are dropped. The container a drop lands in becomes
 * free (see `free.ts` in the canvas protocol) in the same step, with everything already
 * in it pinned where it is, so nothing but the dropped element moves.
 */

type Declarations = Record<string, string>;

/** Elements whose children only make sense in their own layout. */
const FIXED_LAYOUT = new Set([
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "details",
  "select",
  "picture",
  "video",
  "audio",
]);

/** The children of a container that take part in its layout, with the element of each. */
function placeable(doc: Document, id: string): { id: string; element: HTMLElement }[] {
  return children(doc, id).flatMap((kid) => {
    if (isLeafKind(kid.kind)) return [];
    const element = elementOf(kid.id);
    if (!element) return [];
    const { display, position } = getComputedStyle(element);
    if (display === "none" || position === "absolute" || position === "fixed") return [];
    return [{ id: kid.id, element }];
  });
}

/**
 * Whether the container draws its children by position at the width shown. One that is
 * free on the desktop can still be a plain stack on a phone. One with padding above or below
 * is not settled yet: it is frozen again, which takes the padding into the offsets.
 */
export function drawnFree(doc: Document, id: string): boolean {
  const element = isFree(doc, id) ? elementOf(id) : null;
  if (!element) return false;
  const own = getComputedStyle(element);
  if (!own.display.includes("grid")) return false;
  if (Number.parseFloat(own.paddingTop) > 0 || Number.parseFloat(own.paddingBottom) > 0)
    return false;
  return placeable(doc, id).every((kid) => {
    const style = getComputedStyle(kid.element);
    return style.gridRowStart === "1" && style.gridColumnStart === "1";
  });
}

/** Whether a container can become free: it lays out elements, and nothing but elements. */
export function canFreeze(doc: Document, id: string): boolean {
  const node = doc.nodes[id];
  const element = elementOf(id);
  if (node?.kind !== "element" || node.parentId === null || !element) return false;
  if (FIXED_LAYOUT.has((node.tag ?? "div").toLowerCase())) return false;
  // Loose text has no element to place: it would become a grid item of its own.
  if (children(doc, id).some((kid) => kid.kind === "text" && (kid.text ?? "").trim() !== ""))
    return false;
  const style = getComputedStyle(element);
  if (style.display.startsWith("inline") || style.display === "contents") return false;
  // A slider scrolls through its children: pinned to one spot they would all lie on the first.
  const scrolls = (overflow: string) => overflow === "auto" || overflow === "scroll";
  return !(scrolls(style.overflowX) && element.scrollWidth > element.clientWidth + 1);
}

const share = (part: number, whole: number) =>
  whole > 0 ? `${Math.round((part / whole) * 10000) / 100}%` : `${Math.round(part)}px`;

/** A width that keeps an element as wide as it is, following its container. */
export const widthOf = (rect: Rect, container: Rect): Declarations => ({
  width: share(rect.width, container.width),
  "box-sizing": "border-box",
});

/** Rules that would keep a node in several cells of the grid it was in. */
export function oneCell(doc: Document, id: string): Declarations {
  const sources = new Set([id, ...(doc.nodes[id]?.classes ?? [])]);
  const spans = Object.values(doc.styles).some(
    (decl) => sources.has(decl.sourceId) && /^grid-(row|column)/.test(decl.property),
  );
  return spans ? { "grid-row": "1 / 2", "grid-column": "1 / 2" } : {};
}

/**
 * Something may reach into the padding at the bottom of its container without making the
 * container any taller, just as it may at the top and the sides.
 */
export function intoPadding(rect: Rect, box: Rect, outer: Rect): Declarations {
  const over = rect.y + rect.height - (box.y + box.height);
  const padding = outer.y + outer.height - (box.y + box.height);
  const reach = Math.ceil(Math.min(over, padding));
  return reach > 0 ? { "margin-bottom": `${-reach}px` } : {};
}

/** Whether a text shows as one line, with all of it inside its own box. */
export function oneLine(element: HTMLElement): boolean {
  if (element.scrollWidth > element.clientWidth + 1) return false;
  const range = document.createRange();
  range.selectNodeContents(element);
  const tops = [...range.getClientRects()].filter((r) => r.width > 0);
  const [first] = tops;
  return first !== undefined && tops.every((r) => r.top < first.bottom && r.bottom > first.top);
}

/** How wide the words of a text are, with the space the element keeps around them. */
function wordsWidth(element: HTMLElement): number {
  const range = document.createRange();
  range.selectNodeContents(element);
  const style = getComputedStyle(element);
  const around = [style.paddingLeft, style.paddingRight, style.borderLeftWidth];
  return (
    range.getBoundingClientRect().width +
    around.reduce((sum, value) => sum + (Number.parseFloat(value) || 0), 0)
  );
}

/**
 * A width that is a share of the container gets too small for its words on a narrower
 * screen. One line stays one line for as long as there is room for it.
 */
export function keepLine(doc: Document, id: string): Declarations {
  const element = elementOf(id);
  return element && isTextEditable(doc, id) && oneLine(element)
    ? { "min-width": "fit-content" }
    : {};
}

/** A height that follows the window, which pixels must not replace. */
const FOLLOWS_WINDOW = /^[\d.]+(d|s|l)?v(h|min|max|b)$/;

/** A code component's wrapper has no box, so nothing could place it. */
function boxFor(element: Element): Declarations {
  return getComputedStyle(element).display === "contents" ? { display: "block" } : {};
}

/**
 * What makes `id` free with everything in it staying exactly where it is. The answer is
 * drawn as a direct preview, which is also how it is checked: a child the grid would draw
 * at another size is told the size it has.
 */
export function freeze(doc: Document, sheets: StyleSheets, id: string): FreeLayout | null {
  const element = elementOf(id);
  if (!element) return null;
  const outer = rectOf(element);
  const box = placeRect(element);
  const next = element.nextElementSibling;
  const nextTop = next && rectOf(next).y;
  const kids = placeable(doc, id)
    .map((kid) => ({ ...kid, rect: rectOf(kid.element) }))
    .filter((kid) => kid.rect.width > 0 || kid.rect.height > 0);
  const whole = getComputedStyle(element).boxSizing === "border-box";
  const authored = (property: string, breakpointId?: string) => {
    for (const source of [id, ...[...(doc.nodes[id]?.classes ?? [])].reverse()]) {
      const found = Object.values(doc.styles).find(
        (decl) =>
          decl.sourceId === source &&
          decl.property === property &&
          decl.state === "" &&
          (breakpointId === undefined || decl.breakpointId === breakpointId),
      );
      if (found) return found.value;
    }
    return undefined;
  };
  const tall = [authored("min-height", "base"), authored("height", "base")].find(
    (value) => value !== undefined && FOLLOWS_WINDOW.test(value),
  );
  const container: Declarations = {
    ...FREE_CONTAINER_STYLES,
    // The height the content gave it, so moving things up does not collapse it.
    "min-height":
      whole && tall !== undefined ? tall : `${Math.round(whole ? outer.height : box.height)}px`,
    // It may grow with what is in it on another screen, so a fixed height goes.
    ...(authored("height") === undefined ? {} : { height: "auto" }),
    // The offsets below are measured from its edge: see `placeRect`.
    "padding-top": "0px",
    "padding-bottom": "0px",
  };
  // As wide as what is in it: it would follow whatever leaves it or is moved inside it.
  const hugging =
    Math.abs(
      sheets.probe(id, { contain: "inline-size" }, () => rectOf(element)).width - outer.width,
    ) > 1;
  const placed: Record<string, Declarations> = {};
  for (const kid of kids)
    placed[kid.id] = {
      ...boxFor(kid.element),
      ...oneCell(doc, kid.id),
      ...freePlacement(
        box,
        kid.rect,
        Math.abs(kid.rect.width - box.width) <= 1 ? "stretch" : "auto",
      ),
      ...intoPadding(kid.rect, box, outer),
    };
  const show = (sourceId: string, declarations: Declarations) =>
    // A transition would answer the measuring below with a size on the way.
    sheets.setDirect(sourceId, { ...declarations, transition: "none" });
  show(id, container);
  for (const kid of kids) show(kid.id, placed[kid.id]!);
  if (hugging || Math.abs(rectOf(element).width - outer.width) > 1) {
    Object.assign(container, {
      width: `${Math.round(whole ? outer.width : box.width)}px`,
      "max-width": "100%",
    });
    show(id, container);
  }
  // Widths first: they decide how text wraps, and so the heights.
  const wider = kids.filter((kid) => Math.abs(rectOf(kid.element).width - kid.rect.width) > 1);
  for (const kid of wider) Object.assign(placed[kid.id]!, widthOf(kid.rect, box));
  for (const kid of wider) show(kid.id, placed[kid.id]!);
  // Pinned to a side or the middle a box of things is as wide as they are, and would change
  // with them: it keeps the width it is seen at, or all there is.
  for (const kid of kids) {
    if (wider.includes(kid) || placed[kid.id]!["justify-self"] === "stretch") continue;
    if (placeable(doc, kid.id).length === 0 || isTextEditable(doc, kid.id)) continue;
    const alone = sheets.probe(kid.id, { contain: "inline-size" }, () => rectOf(kid.element));
    if (Math.abs(alone.width - kid.rect.width) <= 1) continue;
    Object.assign(placed[kid.id]!, {
      width: `min(${Math.ceil(kid.rect.width)}px, 100%)`,
      "box-sizing": "border-box",
    });
    show(kid.id, placed[kid.id]!);
  }
  const heights = kids.map((kid) => rectOf(kid.element).height - kid.rect.height);
  kids.forEach((kid, i) => {
    const off = heights[i]!;
    if (Math.abs(off) <= 1) return;
    const height = `${Math.round(kid.rect.height)}px`;
    Object.assign(placed[kid.id]!, {
      [off < 0 ? "min-height" : "height"]: height,
      "box-sizing": "border-box",
    });
    show(kid.id, placed[kid.id]!);
  });
  // The margins of the first and the last child may have reached out of the container and
  // held the page apart. In a grid they stay inside, so the container takes them over.
  // More than one round: a margin counts only for what it has over the one it meets.
  const hold = (side: "margin-top" | "margin-bottom", off: () => number) => {
    for (let round = 0; round < 3; round++) {
      const by = off();
      if (Math.abs(by) < 0.5) return;
      const now = Number.parseFloat(getComputedStyle(element).getPropertyValue(side)) || 0;
      container[side] = `${Math.round((now + by) * 100) / 100}px`;
      show(id, container);
    }
  };
  for (const kid of kids) {
    // The width comes from a share of the container, here or from an earlier resize.
    const width = placed[kid.id]!.width ?? shareWidth(doc, kid.id);
    if (width?.endsWith("%")) Object.assign(placed[kid.id]!, keepLine(doc, kid.id));
  }
  hold("margin-top", () => outer.y - rectOf(element).y);
  if (next && nextTop !== null) hold("margin-bottom", () => nextTop - rectOf(next).y);
  return { id, container, children: placed };
}

const shareWidth = (doc: Document, id: string): string | undefined =>
  Object.values(doc.styles).find(
    (decl) => decl.sourceId === id && decl.property === "width" && decl.state === "",
  )?.value;

/** The sizes of what a container places, as drawn now, and of the nodes on their way into it. */
export function sizesOf(
  doc: Document,
  id: string,
  arriving: readonly string[],
  added?: { width: number; height: number },
): FreeSizes | undefined {
  const element = elementOf(id);
  if (!element) return undefined;
  const sizes: FreeSizes["children"] = {};
  const ids = new Set([...placeable(doc, id).map((kid) => kid.id), ...arriving]);
  for (const each of ids) {
    const drawn = elementOf(each);
    if (!drawn) continue;
    // A heading that runs across the page is moved as wide as its words.
    const { width, height } = rectOf(drawn);
    const words = isTextEditable(doc, each) && oneLine(drawn) ? wordsWidth(drawn) : undefined;
    sizes[each] = { width, height, ...(words === undefined ? {} : { words }) };
  }
  const { width, height } = placeRect(element);
  return {
    view: window.innerWidth,
    container: { width, height },
    children: sizes,
    ...(added ? { added: { width: added.width, height: added.height } } : {}),
  };
}

/** Draw a layout measured earlier again: a change to the page took the preview away. */
export function showFrozen(sheets: StyleSheets, layout: FreeLayout): void {
  sheets.setDirect(layout.id, layout.container);
  for (const [id, declarations] of Object.entries(layout.children))
    sheets.setDirect(id, { ...declarations, transition: "none" });
}

export interface Natural {
  /** The box to move: that of the words, for text whose element runs the full width. */
  rect: Rect;
  /** Its width comes from what holds it, so it has to be written down when that changes. */
  keepWidth: boolean;
  /** `rect` is narrower than the element was. */
  shrunk: boolean;
}

export const PICTURES = new Set(["img", "video", "canvas", "iframe"]);

/**
 * A picture that filled its old container has no height of its own: it keeps the shape it
 * was seen in, at whatever width it gets.
 */
export function shapeOf(id: string, rect: Rect): Declarations {
  const element = elementOf(id);
  if (!element || !PICTURES.has(element.localName) || rect.height === 0) return {};
  return {
    height: "auto",
    "aspect-ratio": `${Math.round(rect.width)} / ${Math.round(rect.height)}`,
  };
}

/** What a press on part of a text means to move: the whole of it, not the words pressed on. */
export function movable(doc: Document, rootId: string, id: string, context: DropContext): string {
  let at = id;
  for (;;) {
    const parentId = doc.nodes[at]?.parentId;
    if (!parentId || parentId === rootId || acceptsChildren(doc, parentId, context)) return at;
    if (doc.nodes[parentId]?.kind !== "element") return at;
    at = parentId;
  }
}

const ABSOLUTE = /^[\d.]+(px|rem|em|ch|cm|mm|in|pt)$/;

/** Whether one of the node's own rules gives it a width that does not depend on its container. */
function hasOwnWidth(doc: Document, id: string): boolean {
  const sources = new Set([id, ...(doc.nodes[id]?.classes ?? [])]);
  return Object.values(doc.styles).some(
    (decl) =>
      decl.property === "width" &&
      decl.state === "" &&
      sources.has(decl.sourceId) &&
      ABSOLUTE.test(decl.value),
  );
}

/**
 * How big a node is on its own. A heading's element usually runs across its whole
 * container, and could then not be moved sideways: what a person sees and drags is the
 * words. A box that shows its edges (a background, a border) is left as it is.
 */
export function naturalBox(doc: Document, sheets: StyleSheets, id: string): Natural | null {
  const element = elementOf(id);
  if (!element) return null;
  const rect = rectOf(element);
  const content = sheets.probe(id, { width: "max-content", "max-width": "none" }, () =>
    rectOf(element),
  ).width;
  if (Math.abs(content - rect.width) <= 1) return { rect, keepWidth: false, shrunk: false };
  const style = getComputedStyle(element);
  const plain =
    style.backgroundImage === "none" &&
    /^rgba\(.*, 0\)$/.test(style.backgroundColor) &&
    Number.parseFloat(style.borderLeftWidth) === 0;
  if (content < rect.width && plain && isTextEditable(doc, id) && !hasOwnWidth(doc, id)) {
    const spare = rect.width - content;
    const align = style.textAlign;
    const end = align === "right" || align === (style.direction === "rtl" ? "start" : "end");
    const x = align === "center" ? rect.x + spare / 2 : end ? rect.x + spare : rect.x;
    return { rect: { ...rect, x, width: content }, keepWidth: false, shrunk: true };
  }
  return { rect, keepWidth: !hasOwnWidth(doc, id), shrunk: false };
}

/**
 * The container something dropped at `point` with the box `rect` belongs to (viewport
 * coordinates): the innermost one under the pointer that holds the box whole, else the
 * page's section. null where nothing can be placed by position: the bare page, a slider,
 * a component's slot.
 */
export function containerAt(
  doc: Document,
  rootId: string,
  point: Point,
  rect: Rect,
  dragged: readonly string[],
  context: DropContext,
): string | null {
  const moving = new Set(dragged);
  let start: string | undefined;
  for (const element of document.elementsFromPoint(point.x, point.y)) {
    const id = nodeIdAt(element);
    if (id === undefined || !doc.nodes[id]) continue;
    let up: string | null = id;
    while (up && !moving.has(up)) up = doc.nodes[up]?.parentId ?? null;
    if (up) continue;
    start = id;
    break;
  }
  let outermost: string | null = null;
  for (let id = start ?? null; id && id !== rootId; id = doc.nodes[id]?.parentId ?? null) {
    const node = doc.nodes[id]!;
    if (
      (node.kind === "code-component" || isSlotFill(doc, node)) &&
      acceptsChildren(doc, id, context)
    )
      return null;
    const accepts =
      dragged.length === 0
        ? canDrop(doc, null, id, context)
        : dragged.every((each) => canDrop(doc, each, id!, context));
    if (!accepts) continue;
    if (!canFreeze(doc, id)) {
      // Its layout is its own (a slider, a list with loose text). What is in it already is put
      // in order there; anything else is placed over it, in the section.
      if (dragged.some((each) => doc.nodes[each]?.parentId === id)) return null;
      continue;
    }
    outermost = id;
    const box = rectOf(elementOf(id)!);
    const slack = 2;
    if (
      rect.x >= box.x - slack &&
      rect.y >= box.y - slack &&
      rect.x + rect.width <= box.x + box.width + slack &&
      rect.y + rect.height <= box.y + box.height + slack
    )
      return id;
  }
  return outermost;
}

/** At most this many boxes are lined up with, nearest containers first. */
const MAX_TARGETS = 200;

/** What a box placed in `containerId` snaps to: the container, the section it is in, its neighbours. */
export function snapTargets(
  doc: Document,
  rootId: string,
  containerId: string,
  dragged: readonly string[],
): Rect[] {
  const moving = new Set(dragged);
  const out: Rect[] = [];
  const holders: string[] = [];
  for (
    let id: string | null = containerId;
    id && id !== rootId;
    id = doc.nodes[id]?.parentId ?? null
  )
    holders.push(id);
  for (const id of holders) {
    const element = elementOf(id);
    if (element) out.push(contentRect(element), rectOf(element));
  }
  for (const holder of holders)
    for (const kid of children(doc, holder)) {
      if (out.length >= MAX_TARGETS) return out;
      if (moving.has(kid.id) || holders.includes(kid.id) || isLeafKind(kid.kind)) continue;
      const element = elementOf(kid.id);
      if (!element) continue;
      const rect = rectOf(element);
      if (rect.width > 0 && rect.height > 0) out.push(rect);
    }
  return out;
}
