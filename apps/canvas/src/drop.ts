/**
 * Where a drop lands inside a container, from geometry alone: the container's layout
 * and the rectangles of its children. Pure, so it is tested without a browser.
 */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export type Flow =
  "block" | "inline" | "row" | "row-reverse" | "column" | "column-reverse" | "grid";

export interface ContainerLayout {
  flow: Flow;
  /** Flex items may wrap onto several lines. */
  wrap: boolean;
  /** Right-to-left inline direction: rows run from the right. */
  rtl: boolean;
}

/** A child that has a box. `index` is its position among ALL the container's children. */
export interface ChildBox {
  index: number;
  rect: Rect;
}

export interface Insertion {
  /** Index among all children at which the dropped node would be inserted. */
  index: number;
  /** The indicator: a segment between the two neighbours. */
  line: { x1: number; y1: number; x2: number; y2: number };
}

export interface LayoutStyle {
  display: string;
  flexDirection: string;
  flexWrap: string;
  direction: string;
}

/** Classify a container from its computed style (and whether its children flow inline). */
export function layoutFromStyle(style: LayoutStyle, inlineChildren = false): ContainerLayout {
  const rtl = style.direction === "rtl";
  const display = style.display;
  if (display.includes("flex")) {
    const direction = style.flexDirection;
    const flow: Flow =
      direction === "row-reverse" || direction === "column" || direction === "column-reverse"
        ? direction
        : "row";
    return { flow, wrap: style.flexWrap.startsWith("wrap"), rtl };
  }
  if (display.includes("grid")) return { flow: "grid", wrap: true, rtl };
  return { flow: inlineChildren ? "inline" : "block", wrap: inlineChildren, rtl };
}

const centerX = (r: Rect) => r.x + r.width / 2;
const centerY = (r: Rect) => r.y + r.height / 2;

/** Position along one axis among `kids` (document order), and the indicator coordinate. */
function along(
  kids: readonly ChildBox[],
  point: number,
  horizontal: boolean,
  reversed: boolean,
): { count: number; at: number } {
  const start = (r: Rect) => (horizontal ? r.x : r.y);
  const end = (r: Rect) => (horizontal ? r.x + r.width : r.y + r.height);
  const center = (r: Rect) => (horizontal ? centerX(r) : centerY(r));
  let count = 0;
  for (const kid of kids) {
    const passed = reversed ? center(kid.rect) > point : center(kid.rect) < point;
    if (passed) count++;
    else break;
  }
  const prev = kids[count - 1]?.rect;
  const next = kids[count]?.rect;
  let at: number;
  if (prev && next) at = reversed ? (start(prev) + end(next)) / 2 : (end(prev) + start(next)) / 2;
  else if (prev) at = reversed ? start(prev) : end(prev);
  else if (next) at = reversed ? end(next) : start(next);
  else at = point;
  return { count, at };
}

function indexAt(kids: readonly ChildBox[], count: number, fallback: number): number {
  if (kids.length === 0) return fallback;
  return count === 0 ? kids[0]!.index : kids[count - 1]!.index + 1;
}

/** Consecutive children that share a line: wrapped flex rows, grid rows, inline runs. */
function lines(kids: readonly ChildBox[]): ChildBox[][] {
  const out: ChildBox[][] = [];
  let top = 0;
  let bottom = 0;
  for (const kid of kids) {
    const current = out[out.length - 1];
    const middle = centerY(kid.rect);
    if (current && middle >= top && middle <= bottom) {
      current.push(kid);
      top = Math.min(top, kid.rect.y);
      bottom = Math.max(bottom, kid.rect.y + kid.rect.height);
    } else {
      out.push([kid]);
      top = kid.rect.y;
      bottom = kid.rect.y + kid.rect.height;
    }
  }
  return out;
}

/**
 * The insertion index for `point` in a container.
 * `kids` are the children that have boxes, in document order; `childCount` is the
 * number of all children (used when none has a box).
 */
export function insertionIndex(
  layout: ContainerLayout,
  container: Rect,
  kids: readonly ChildBox[],
  point: Point,
  childCount: number,
): Insertion {
  if (kids.length === 0) {
    const y = container.y + Math.min(container.height / 2, 12);
    return {
      index: childCount,
      line: { x1: container.x + 4, y1: y, x2: container.x + container.width - 4, y2: y },
    };
  }

  const vertical =
    layout.flow === "block" || layout.flow === "column" || layout.flow === "column-reverse";
  if (vertical) {
    const { count, at } = along(kids, point.y, false, layout.flow === "column-reverse");
    return {
      index: indexAt(kids, count, childCount),
      line: { x1: container.x, y1: at, x2: container.x + container.width, y2: at },
    };
  }

  // Row-like: flex rows, grids and inline runs. With several lines, pick the line first.
  const rowReversed = (layout.flow === "row-reverse") !== layout.rtl;
  const rows = layout.wrap ? lines(kids) : [[...kids]];
  let row = rows[rows.length - 1]!;
  let best = Number.POSITIVE_INFINITY;
  for (const candidate of rows) {
    const top = Math.min(...candidate.map((k) => k.rect.y));
    const bottom = Math.max(...candidate.map((k) => k.rect.y + k.rect.height));
    const distance = point.y < top ? top - point.y : point.y > bottom ? point.y - bottom : 0;
    if (distance < best) {
      best = distance;
      row = candidate;
    }
  }
  const { count, at } = along(row, point.x, true, rowReversed);
  const top = Math.min(...row.map((k) => k.rect.y));
  const bottom = Math.max(...row.map((k) => k.rect.y + k.rect.height));
  return {
    index: indexAt(row, count, childCount),
    line: { x1: at, y1: top, x2: at, y2: bottom },
  };
}

/**
 * Whether the pointer is in the thin band at the edge of a container where the drop
 * should go beside it (into its parent) instead of inside it.
 */
export function inEdgeZone(rect: Rect, point: Point, parentVertical: boolean): boolean {
  const size = parentVertical ? rect.height : rect.width;
  const zone = Math.min(10, size * 0.25);
  const offset = parentVertical ? point.y - rect.y : point.x - rect.x;
  return offset < zone || offset > size - zone;
}
