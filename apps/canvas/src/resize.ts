/** Resizing from the eight handles around a selected element. Pure geometry. */

export const RESIZE_HANDLES = ["n", "s", "e", "w", "ne", "nw", "se", "sw"] as const;
export type ResizeHandle = (typeof RESIZE_HANDLES)[number];

export function isResizeHandle(name: string): name is ResizeHandle {
  return (RESIZE_HANDLES as readonly string[]).includes(name);
}

export interface Size {
  width: number;
  height: number;
}

/**
 * The size of a box of `start` size after its `handle` moved by (`dx`, `dy`). An axis
 * the handle does not touch is null, unless `keepAspect` makes it follow the other.
 * `factor`: how much the size changes per pixel the handle moves, per axis: 2 for a box
 * centred in its parent, whose edges both move as it grows.
 */
export function resizeBox(
  handle: ResizeHandle,
  start: Size,
  dx: number,
  dy: number,
  keepAspect: boolean,
  factor: { x: number; y: number } = { x: 1, y: 1 },
  min = 4,
): { width: number | null; height: number | null } {
  const horizontal = handle.includes("e") ? 1 : handle.includes("w") ? -1 : 0;
  const vertical = handle.includes("s") ? 1 : handle.includes("n") ? -1 : 0;
  let width = horizontal === 0 ? null : Math.max(min, start.width + horizontal * dx * factor.x);
  let height = vertical === 0 ? null : Math.max(min, start.height + vertical * dy * factor.y);
  if (keepAspect && start.width > 0 && start.height > 0) {
    const ratio = start.width / start.height;
    const byWidth =
      height === null ||
      (width !== null &&
        Math.abs(width - start.width) / start.width >=
          Math.abs(height - start.height) / start.height);
    if (byWidth && width !== null) height = Math.max(min, width / ratio);
    else if (height !== null) width = Math.max(min, height * ratio);
  }
  return { width, height };
}

// ---------------------------------------------------------------------------
// Which handles tell the truth
//
// A handle promises that the edge under it follows the pointer. Whether it can depends on
// the layout: a block in normal flow keeps its left and top edges where they are, so only
// its right and bottom edges can be dragged; centred, both sides move, half as far each;
// pushed to the right by its parent, it is the left edge that moves. Nobody can list every
// layout that decides this, so it is measured: the size is changed a little, and the two
// edges are watched.

/** One axis of a box: left and right, or top and bottom. */
export interface Span {
  start: number;
  end: number;
}

/** The share of a size change each edge takes. The two add up to 1. */
export type Anchor = Span;

/**
 * How the edges of a box shared a change of size, from its span before and after.
 * Null when the size did not change: the layout does not let it.
 */
export function anchorOf(before: Span, after: Span): Anchor | null {
  const grown = after.end - after.start - (before.end - before.start);
  if (Math.abs(grown) < 0.5) return null;
  const share = (moved: number) => Math.min(1, Math.max(0, moved / grown));
  return { start: share(before.start - after.start), end: share(after.end - before.end) };
}

/** What dragging one edge does. */
export interface EdgePlan<Offset> {
  /** How much the size changes per pixel the handle moves. */
  factor: number;
  /** Moved by as much as the size changes, so the opposite edge stays where it is. */
  offset?: Offset;
}

/** The two edges of an axis; null for an edge that cannot be dragged. */
export interface AxisPlan<Offset> {
  start: EdgePlan<Offset> | null;
  end: EdgePlan<Offset> | null;
}

/** An edge that takes less than this share of a change stays put, to the eye. */
const MOVES = 0.1;

/**
 * Which edges of an axis can be dragged, and how. An edge the layout moves is dragged as
 * it is. An edge the layout holds can still be dragged when something positions the box
 * from that side (`offsets`: `left` of an absolutely positioned box, the margin of a
 * child of a free container): the offset moves with the size. Otherwise it gets no handle.
 * `anchor` null: nothing could be measured, and the box is taken to grow right and down.
 */
export function planAxis<Offset>(
  anchor: Anchor | null,
  offsets: { start?: Offset; end?: Offset } = {},
): AxisPlan<Offset> {
  const edge = (share: number, offset: Offset | undefined): EdgePlan<Offset> | null =>
    share >= MOVES
      ? { factor: Math.min(4, 1 / share) }
      : offset !== undefined
        ? { factor: 1, offset }
        : null;
  const shares = anchor ?? { start: 0, end: 1 };
  return { start: edge(shares.start, offsets.start), end: edge(shares.end, offsets.end) };
}

/** The edge of each axis a handle drags, if it drags one. */
export function edgesOf<Offset>(
  handle: ResizeHandle,
  plan: { x: AxisPlan<Offset>; y: AxisPlan<Offset> },
): { x: EdgePlan<Offset> | null; y: EdgePlan<Offset> | null } {
  return {
    x: handle.includes("e") ? plan.x.end : handle.includes("w") ? plan.x.start : null,
    y: handle.includes("s") ? plan.y.end : handle.includes("n") ? plan.y.start : null,
  };
}

/** The handles that can do what they show: those whose every edge can be dragged. */
export function handlesOf<Offset>(plan: {
  x: AxisPlan<Offset>;
  y: AxisPlan<Offset>;
}): ResizeHandle[] {
  return RESIZE_HANDLES.filter((handle) => {
    const edges = edgesOf(handle, plan);
    const wantsX = handle.includes("e") || handle.includes("w");
    const wantsY = handle.includes("s") || handle.includes("n");
    return (!wantsX || edges.x !== null) && (!wantsY || edges.y !== null);
  });
}

/** On a box too small for eight handles: the three at its far corner, if it has them. */
export function fewHandles(handles: readonly ResizeHandle[]): ResizeHandle[] {
  const corner = handles.filter((handle) => handle === "e" || handle === "s" || handle === "se");
  return corner.length > 0 ? corner : handles.slice(0, 3);
}
