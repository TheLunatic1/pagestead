import type { Rect } from "./drop.ts";
import type { SpacingHandle, SpacingKind } from "./overlay.ts";

/**
 * The handles that change spacing on the page itself: padding inside each edge, margin
 * outside it, the gap between the first two children, and the radius at each corner.
 */

export type Side = "top" | "right" | "bottom" | "left";
const SIDES: readonly Side[] = ["top", "right", "bottom", "left"];
const OPPOSITE: Record<Side, Side> = { top: "bottom", bottom: "top", left: "right", right: "left" };
export type Corner = "tl" | "tr" | "br" | "bl";
const CORNERS: Record<Corner, string> = {
  tl: "border-top-left-radius",
  tr: "border-top-right-radius",
  br: "border-bottom-right-radius",
  bl: "border-bottom-left-radius",
};

/** Smallest box that gets handles on an axis: below it they would sit on each other. */
const MIN_ACROSS = 72;
const MIN_ALONG = 44;
const MIN_RADIUS_BOX = 32;

const px = (value: string) => Number.parseFloat(value) || 0;

export interface SpacingSpec {
  kind: SpacingKind;
  /** The properties the drag writes. */
  properties: string[];
  /** The property whose computed value is where the drag starts. */
  reads: string;
  /** The value can go below zero (margins). */
  negative: boolean;
  /** Pixels the value grows by for a pointer move of (`dx`, `dy`). */
  delta(dx: number, dy: number): number;
}

/**
 * What dragging the handle `name` changes. `both`: the opposite side follows (Shift).
 * `all`: every side follows, or for a radius only this corner changes (Alt).
 */
export function spacingSpec(name: string, both: boolean, all: boolean): SpacingSpec | null {
  const [kind, part] = name.split(":") as [string, string | undefined];
  if ((kind === "padding" || kind === "margin") && SIDES.includes(part as Side)) {
    const side = part as Side;
    const sides = all ? SIDES : both ? [side, OPPOSITE[side]] : [side];
    const vertical = side === "top" || side === "bottom";
    // Padding grows as its handle moves into the box, margin as its handle moves away from it.
    const inward = side === "top" || side === "left" ? 1 : -1;
    const sign = kind === "padding" ? inward : -inward;
    return {
      kind,
      properties: sides.map((s) => `${kind}-${s}`),
      reads: `${kind}-${side}`,
      negative: kind === "margin",
      delta: (dx, dy) => sign * (vertical ? dy : dx),
    };
  }
  if (kind === "gap" && (part === "column" || part === "row" || part === "both"))
    return {
      kind,
      properties: [part === "both" ? "gap" : `${part}-gap`],
      reads: part === "row" ? "row-gap" : "column-gap",
      negative: false,
      // One `gap` for both axes is dragged along whichever axis its handle sits on.
      delta: (dx, dy) => (part === "row" || name.endsWith(":y") ? dy : dx),
    };
  if (kind === "radius" && part !== undefined && part in CORNERS) {
    const corner = part as Corner;
    const sx = corner === "tl" || corner === "bl" ? 1 : -1;
    const sy = corner === "tl" || corner === "tr" ? 1 : -1;
    return {
      kind,
      properties: [all ? CORNERS[corner] : "border-radius"],
      reads: CORNERS[corner],
      negative: false,
      // Towards the middle of the box rounds the corner more.
      delta: (dx, dy) => (sx * dx + sy * dy) / 2,
    };
  }
  return null;
}

/** The first two children that have boxes, and whether they sit side by side. */
function firstGap(kids: readonly Rect[]): { a: Rect; b: Rect; column: boolean } | null {
  const [a, b] = kids;
  if (!a || !b) return null;
  const column = b.x >= a.x + a.width - 1 || a.x >= b.x + b.width - 1;
  const row = b.y >= a.y + a.height - 1 || a.y >= b.y + b.height - 1;
  if (!column && !row) return null;
  return { a, b, column };
}

function gapRect(gap: { a: Rect; b: Rect; column: boolean }): Rect {
  const { a, b } = gap;
  if (gap.column) {
    const [first, second] = a.x <= b.x ? [a, b] : [b, a];
    const x = first.x + first.width;
    const y = Math.min(a.y, b.y);
    return {
      x,
      y,
      width: Math.max(0, second.x - x),
      height: Math.max(a.y + a.height, b.y + b.height) - y,
    };
  }
  const [first, second] = a.y <= b.y ? [a, b] : [b, a];
  const y = first.y + first.height;
  const x = Math.min(a.x, b.x);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(0, second.y - y),
  };
}

export interface SpacingLabels {
  padding: string;
  margin: string;
  gap: string;
  radius: string;
}

/**
 * The handles for one selected element. `rect` is its border box; `kids` are the boxes
 * of its children when it lays them out with flex or grid (else empty).
 * `gapProperty`: "both" when one `gap` value serves rows and columns.
 */
export function spacingHandles(
  style: CSSStyleDeclaration,
  rect: Rect,
  kids: readonly Rect[],
  gapBoth: boolean,
  labels: SpacingLabels,
  picture = false,
): SpacingHandle[] {
  const out: SpacingHandle[] = [];
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  const border = (side: Side) => px(style.getPropertyValue(`border-${side}-width`));
  const inner = (side: Side) =>
    border(side) + Math.max(px(style.getPropertyValue(`padding-${side}`)), 16) / 2;
  const outer = (side: Side) =>
    Math.max(Math.abs(px(style.getPropertyValue(`margin-${side}`))), 20) / 2;
  const add = (kind: "padding" | "margin", side: Side, x: number, y: number) =>
    out.push({
      name: `${kind}:${side}`,
      kind,
      shape: side === "top" || side === "bottom" ? "h" : "v",
      x,
      y,
      title: `${labels[kind]} (${side})`,
    });
  // Space inside a picture is never what is meant: its corners are.
  if (!picture && rect.width >= MIN_ALONG && rect.height >= MIN_ACROSS) {
    add("padding", "top", cx, rect.y + inner("top"));
    add("padding", "bottom", cx, rect.y + rect.height - inner("bottom"));
  }
  if (!picture && rect.height >= MIN_ALONG && rect.width >= MIN_ACROSS) {
    add("padding", "left", rect.x + inner("left"), cy);
    add("padding", "right", rect.x + rect.width - inner("right"), cy);
  }
  if (rect.width >= MIN_ALONG) {
    add("margin", "top", cx, rect.y - outer("top"));
    add("margin", "bottom", cx, rect.y + rect.height + outer("bottom"));
  }
  if (rect.height >= MIN_ALONG) {
    add("margin", "left", rect.x - outer("left"), cy);
    add("margin", "right", rect.x + rect.width + outer("right"), cy);
  }
  const gap = firstGap(kids);
  if (gap) {
    const area = gapRect(gap);
    out.push({
      name: `gap:${gapBoth ? "both" : gap.column ? "column" : "row"}${gapBoth ? (gap.column ? ":x" : ":y") : ""}`,
      kind: "gap",
      shape: gap.column ? "v" : "h",
      x: area.x + area.width / 2,
      y: area.y + area.height / 2,
      title: labels.gap,
    });
  }
  if (Math.min(rect.width, rect.height) >= MIN_RADIUS_BOX) {
    const reach = Math.min(rect.width, rect.height) / 2 - 6;
    const inset = (corner: Corner) =>
      Math.min(reach, Math.max(14, px(style.getPropertyValue(CORNERS[corner]))));
    const dot = (corner: Corner, x: number, y: number) =>
      out.push({
        name: `radius:${corner}`,
        kind: "radius",
        shape: "dot",
        x,
        y,
        title: labels.radius,
      });
    dot("tl", rect.x + inset("tl"), rect.y + inset("tl"));
    dot("tr", rect.x + rect.width - inset("tr"), rect.y + inset("tr"));
    dot("br", rect.x + rect.width - inset("br"), rect.y + rect.height - inset("br"));
    dot("bl", rect.x + inset("bl"), rect.y + rect.height - inset("bl"));
  }
  return out;
}

/** The area the handle `name` stands for, as the element is drawn now. */
export function spacingArea(
  style: CSSStyleDeclaration,
  rect: Rect,
  kids: readonly Rect[],
  name: string,
): Rect {
  const [kind, part] = name.split(":") as [string, string];
  if (kind === "gap") {
    const gap = firstGap(kids);
    return gap ? gapRect(gap) : rect;
  }
  if (kind === "radius") return rect;
  const side = part as Side;
  const amount = px(style.getPropertyValue(`${kind}-${side}`));
  const size = Math.abs(amount);
  if (kind === "padding") {
    const bl = px(style.borderLeftWidth);
    const bt = px(style.borderTopWidth);
    const br = px(style.borderRightWidth);
    const bb = px(style.borderBottomWidth);
    const inside = {
      x: rect.x + bl,
      y: rect.y + bt,
      width: rect.width - bl - br,
      height: rect.height - bt - bb,
    };
    if (side === "top") return { ...inside, height: size };
    if (side === "bottom") return { ...inside, y: inside.y + inside.height - size, height: size };
    if (side === "left") return { ...inside, width: size };
    return { ...inside, x: inside.x + inside.width - size, width: size };
  }
  if (side === "top")
    return { x: rect.x, y: rect.y - Math.max(0, amount), width: rect.width, height: size };
  if (side === "bottom")
    return {
      x: rect.x,
      y: rect.y + rect.height + Math.min(0, amount),
      width: rect.width,
      height: size,
    };
  if (side === "left")
    return { x: rect.x - Math.max(0, amount), y: rect.y, width: size, height: rect.height };
  return {
    x: rect.x + rect.width + Math.min(0, amount),
    y: rect.y,
    width: size,
    height: rect.height,
  };
}
