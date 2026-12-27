import type { Document } from "@pagestead/schema";
import type { Rect } from "./messages.ts";

/**
 * Free position. A container switched to "free" is a one-cell CSS grid; each child sits
 * in that cell, docked to the nearer side, and is pushed from it by a margin: a share of
 * the container's width sideways, pixels from the top. Nothing is stored as page pixels,
 * so the arrangement follows the container as it narrows.
 */

/** The attribute that marks a free container. It ships, and does nothing on the page. */
export const FREE_PROP = "data-free";

export function isFree(doc: Document, id: string | null | undefined): boolean {
  if (!id) return false;
  const node = doc.nodes[id];
  return node?.kind === "element" && node.props[FREE_PROP] !== undefined;
}

/** What makes a container free. */
export const FREE_CONTAINER_STYLES: Readonly<Record<string, string>> = {
  display: "grid",
  "grid-template-columns": "minmax(0, 1fr)",
  "grid-template-rows": "auto",
  // What was a centred stack would otherwise go on centring the one row there is.
  "align-content": "start",
};

/** Properties a free container owns: removed when it goes back to normal layout. */
export const FREE_CONTAINER_PROPERTIES = [
  "display",
  "grid-template-columns",
  "grid-template-rows",
  "align-content",
  "min-height",
];

/** Properties that place a child in a free container: removed when it leaves one. */
export const FREE_CHILD_PROPERTIES = [
  "grid-area",
  "grid-row",
  "grid-column",
  "justify-self",
  "align-self",
  "margin-left",
  "margin-right",
  "margin-top",
  "margin-bottom",
  "order",
];

const percent = (part: number, whole: number) => `${Math.round((part / whole) * 10000) / 100}%`;
const pixels = (value: number) => `${Math.round(value) === 0 ? 0 : Math.round(value)}px`;

/**
 * The declarations that put a child at `child` inside a free container whose content box
 * is `container` (same coordinates). `dock`: "stretch" when the child fills the container's
 * width, "start" to measure from the left whatever side is nearer.
 */
export function freePlacement(
  container: Rect,
  child: Rect,
  dock: "auto" | "start" | "stretch" = "auto",
): Record<string, string> {
  const left = child.x - container.x;
  const right = container.x + container.width - (child.x + child.width);
  const side = (gap: number) => (container.width > 0 ? percent(gap, container.width) : pixels(gap));
  const out: Record<string, string> = {
    "grid-area": "1 / 1 / 2 / 2",
    "align-self": "start",
    "margin-top": pixels(child.y - container.y),
    // The element's own bottom margin would push the container's end down.
    "margin-bottom": "0px",
  };
  if (dock === "stretch") {
    out["justify-self"] = "stretch";
    out["margin-left"] = "0px";
    out["margin-right"] = "0px";
  } else if (dock === "auto" && Math.abs(left - right) <= 1) {
    out["justify-self"] = "center";
    out["margin-left"] = "0px";
    out["margin-right"] = "0px";
  } else if (dock === "auto" && right < left) {
    out["justify-self"] = "end";
    out["margin-left"] = "0px";
    out["margin-right"] = side(right);
  } else {
    out["justify-self"] = "start";
    out["margin-left"] = side(left);
    out["margin-right"] = "0px";
  }
  return out;
}

export interface Guide {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface Snap {
  dx: number;
  dy: number;
  guides: Guide[];
}

const edges = (start: number, size: number) => [start, start + size / 2, start + size];

/**
 * Pull `rect` onto the edges and centres of `others` when it is within `threshold` of
 * one. Returns how far to move it on each axis and the lines to draw for what it met.
 */
export function snapRect(rect: Rect, others: readonly Rect[], threshold: number): Snap {
  let dx = 0;
  let dy = 0;
  let bestX = threshold + 1;
  let bestY = threshold + 1;
  let atX: { line: number; other: Rect } | null = null;
  let atY: { line: number; other: Rect } | null = null;
  for (const other of others) {
    for (const mine of edges(rect.x, rect.width))
      for (const theirs of edges(other.x, other.width)) {
        const distance = Math.abs(theirs - mine);
        if (distance < bestX) {
          bestX = distance;
          dx = theirs - mine;
          atX = { line: theirs, other };
        }
      }
    for (const mine of edges(rect.y, rect.height))
      for (const theirs of edges(other.y, other.height)) {
        const distance = Math.abs(theirs - mine);
        if (distance < bestY) {
          bestY = distance;
          dy = theirs - mine;
          atY = { line: theirs, other };
        }
      }
  }
  if (bestX > threshold) dx = 0;
  if (bestY > threshold) dy = 0;
  const moved = { ...rect, x: rect.x + dx, y: rect.y + dy };
  const guides: Guide[] = [];
  if (atX && bestX <= threshold)
    guides.push({
      x1: atX.line,
      x2: atX.line,
      y1: Math.min(moved.y, atX.other.y),
      y2: Math.max(moved.y + moved.height, atX.other.y + atX.other.height),
    });
  if (atY && bestY <= threshold)
    guides.push({
      y1: atY.line,
      y2: atY.line,
      x1: Math.min(moved.x, atY.other.x),
      x2: Math.max(moved.x + moved.width, atY.other.x + atY.other.width),
    });
  return { dx, dy, guides };
}

/**
 * Where in `container` a box sits, in words, for each axis it lines up with exactly:
 * "Center", "Middle right", "Top left". Empty when it lines up with nothing.
 */
export function spotName(container: Rect, rect: Rect, slack = 0.75): string {
  const near = (a: number, b: number) => Math.abs(a - b) <= slack;
  const fills = (size: number, whole: number) => size >= whole - slack;
  const x = fills(rect.width, container.width)
    ? ""
    : near(rect.x + rect.width / 2, container.x + container.width / 2)
      ? "center"
      : near(rect.x, container.x)
        ? "left"
        : near(rect.x + rect.width, container.x + container.width)
          ? "right"
          : "";
  const y = fills(rect.height, container.height)
    ? ""
    : near(rect.y + rect.height / 2, container.y + container.height / 2)
      ? "middle"
      : near(rect.y, container.y)
        ? "top"
        : near(rect.y + rect.height, container.y + container.height)
          ? "bottom"
          : "";
  const words = [y, x].filter(Boolean).join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export type FreeIssue = "overflow" | "overlap";

/**
 * Children of a free container that stick out of it or sit on top of one another.
 * A pixel of tolerance: touching edges and rounding are not a problem.
 */
export function freeIssues(
  container: Rect,
  kids: readonly { id: string; rect: Rect }[],
): { id: string; issue: FreeIssue }[] {
  const out: { id: string; issue: FreeIssue }[] = [];
  const slack = 1;
  kids.forEach((kid, i) => {
    const r = kid.rect;
    if (
      r.x < container.x - slack ||
      r.y < container.y - slack ||
      r.x + r.width > container.x + container.width + slack ||
      r.y + r.height > container.y + container.height + slack
    ) {
      out.push({ id: kid.id, issue: "overflow" });
      return;
    }
    const overlaps = kids.some((other, j) => {
      if (i === j) return false;
      const o = other.rect;
      return (
        r.x < o.x + o.width - slack &&
        o.x < r.x + r.width - slack &&
        r.y < o.y + o.height - slack &&
        o.y < r.y + r.height - slack
      );
    });
    if (overlaps) out.push({ id: kid.id, issue: "overlap" });
  });
  return out;
}

const TIDY_GAP = 12;

/**
 * Where `rect` goes so that it is inside `container` and on top of none of `others`, moved as
 * little as that takes. The container grows downwards, so below everything there is always room.
 */
export function tidyRect(container: Rect, rect: Rect, others: readonly Rect[]): Rect {
  const width = Math.min(rect.width, container.width);
  const right = container.x + container.width - width;
  const inside = {
    ...rect,
    width,
    x: Math.min(Math.max(rect.x, container.x), right),
    y: Math.max(rect.y, container.y),
  };
  const clear = (at: Rect) =>
    others.every(
      (o) =>
        at.x >= o.x + o.width - 1 ||
        o.x >= at.x + at.width - 1 ||
        at.y >= o.y + o.height - 1 ||
        o.y >= at.y + at.height - 1,
    );
  const xs = [
    inside.x,
    ...others.flatMap((o) => [o.x + o.width + TIDY_GAP, o.x - TIDY_GAP - width]),
  ].filter((x) => x >= container.x - 0.5 && x <= right + 0.5);
  const ys = [
    inside.y,
    ...others.flatMap((o) => [o.y + o.height + TIDY_GAP, o.y - TIDY_GAP - rect.height]),
  ].filter((y) => y >= container.y - 0.5);
  const distance = (at: Rect) => Math.hypot(at.x - rect.x, at.y - rect.y);
  return xs
    .flatMap((x) => ys.map((y) => ({ ...inside, x, y })))
    .filter(clear)
    .reduce((best, at) => (distance(at) < distance(best) ? at : best), {
      ...inside,
      y: Math.max(inside.y, ...others.map((o) => o.y + o.height + TIDY_GAP)),
    });
}
