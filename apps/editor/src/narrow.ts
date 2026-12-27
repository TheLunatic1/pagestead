/**
 * What an arrangement by position becomes on a smaller screen. Positions are shares of the
 * container's width and shrink with it; words and pictures do not, so things that stood side by
 * side run into each other. Pure geometry: from the sizes the canvas measured on the wide screen.
 */

export interface PlacedBox {
  key: string;
  /** Its position in the container, as declared (`freePlacement`). */
  at: Readonly<Record<string, string | undefined>>;
  width: number;
  height: number;
  /** It is one line of words this wide, and gets no narrower. */
  words?: number | undefined;
  /** Its width is a share of the container's. */
  fluid: boolean;
}

interface Span {
  key: string;
  x: number;
  width: number;
  top: number;
  bottom: number;
}

const GAP = 12;
const LEAST_GAP = 6;
const number = (value: string | undefined) => Number.parseFloat(value ?? "") || 0;
const length = (value: string | undefined, whole: number) =>
  value?.endsWith("%") ? (number(value) / 100) * whole : number(value);

/** Where a box is drawn when its container is `width` wide; it was measured at `measured`. */
function spanAt(box: PlacedBox, measured: number, width: number): Span {
  const { at, key } = box;
  const side = at["justify-self"];
  const wide =
    side === "stretch"
      ? width
      : Math.min(
          box.fluid ? Math.max((box.width * width) / measured, box.words ?? 0) : box.width,
          width,
        );
  const x =
    side === "end"
      ? width - length(at["margin-right"], width) - wide
      : side === "center"
        ? (width - wide) / 2
        : length(at["margin-left"], width);
  const top = number(at["margin-top"]);
  return { key, x, width: wide, top, bottom: top + box.height };
}

/** Beside each other: a good part of the lower one of the two is at the height of the other. */
const sameRow = (a: Span, b: Span) =>
  Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) >
  Math.min(a.bottom - a.top, b.bottom - b.top) / 3;
const collide = (a: Span, b: Span) =>
  a.x < b.x + b.width - 1 &&
  b.x < a.x + a.width - 1 &&
  a.top < b.bottom - 1 &&
  b.top < a.bottom - 1;

/** Groups with nothing of one beside (or, for `down`, below) the start of the next. */
function cut(spans: readonly Span[], down: boolean): Span[][] {
  const from = (s: Span) => (down ? s.top : s.x);
  const to = (s: Span) => (down ? s.bottom : s.x + s.width);
  const out: Span[][] = [];
  let end = -Infinity;
  for (const span of [...spans].sort((a, b) => from(a) - from(b))) {
    const group = out.at(-1);
    if (group && from(span) < end - 2) group.push(span);
    else out.push([span]);
    end = Math.max(end, to(span));
  }
  return out;
}

/**
 * The boxes in the order they are read: what is above first, then from the left. Things
 * beside a tall picture are a column of their own, read to its end before the picture.
 */
export function readingOrder(boxes: readonly PlacedBox[], measured: number): string[] {
  const read = (spans: Span[]): Span[] => {
    if (spans.length < 2) return spans;
    for (const down of [true, false]) {
      const groups = cut(spans, down);
      if (groups.length > 1) return groups.flatMap(read);
    }
    return byRow(spans);
  };
  return read(boxes.map((box) => spanAt(box, measured, measured))).map(({ key }) => key);
}

function byRow(list: readonly Span[]): Span[] {
  const rows: Span[][] = [];
  const spans = [...list].sort((a, b) => a.top - b.top || a.x - b.x);
  for (const span of spans) {
    const row = rows.at(-1);
    if (row?.every((other) => sameRow(other, span))) row.push(span);
    else rows.push([span]);
  }
  return rows.flatMap((row) => row.sort((a, b) => a.x - b.x));
}

/**
 * The boxes to put elsewhere so that nothing collides, or hangs out, in a container of `width`
 * that did not at `measured`: how far from the left each of them goes. What lies on something on
 * purpose is left alone, and so is a row with more in it than there is room for.
 */
export function spread(
  boxes: readonly PlacedBox[],
  measured: number,
  width: number,
): Map<string, number> {
  const out = new Map<string, number>();
  if (measured <= 0 || width <= 0 || width >= measured) return out;
  const before = boxes.map((box) => spanAt(box, measured, measured));
  const layered = new Set(
    before.filter((a) => before.some((b) => a !== b && collide(a, b))).map(({ key }) => key),
  );
  const spans = boxes
    .filter(({ key, at }) => !layered.has(key) && at["justify-self"] !== "stretch")
    .map((box) => spanAt(box, measured, width))
    .sort((a, b) => a.top - b.top);
  const left = new Map(before.map(({ key, x }) => [key, x]));

  const wide = new Map(before.map((span) => [span.key, span]));
  /** Words nearly touching read as one: as much space as there was, or a little of it. */
  const crowded = (a: Span, b: Span) => {
    if (a.top >= b.bottom - 1 || b.top >= a.bottom - 1) return false;
    const between = (one: Span, other: Span) =>
      Math.max(other.x - one.x - one.width, one.x - other.x - other.width);
    return between(a, b) < Math.min(LEAST_GAP, between(wide.get(a.key)!, wide.get(b.key)!)) - 1;
  };

  const rows: Span[][] = [];
  for (const span of spans) {
    const met = rows.filter((row) =>
      row.some((other) => other.top < span.bottom - 1 && span.top < other.bottom - 1),
    );
    for (const row of met) rows.splice(rows.indexOf(row), 1);
    rows.push([...met.flat(), span]);
  }
  for (const row of rows) {
    const wrong =
      row.some((a, i) => row.slice(i + 1).some((b) => collide(a, b) || crowded(a, b))) ||
      row.some((a) => a.x < -1 || a.x + a.width > width + 1);
    // Kept in the order they have on the wide screen, whatever the narrow one made of it.
    row.sort((a, b) => left.get(a.key)! - left.get(b.key)!);
    if (!wrong) continue;
    const words = row.reduce((sum, each) => sum + each.width, 0);
    const gap = row.length > 1 ? Math.min(GAP, (width - words) / (row.length - 1)) : 0;
    if (words > width || (row.length > 1 && gap < LEAST_GAP)) continue;
    const at = row.map(({ x }) => Math.max(0, x));
    row.forEach((_, i) => {
      if (i > 0) at[i] = Math.max(at[i]!, at[i - 1]! + row[i - 1]!.width + gap);
    });
    for (let i = row.length - 1; i >= 0; i--) {
      const end = i === row.length - 1 ? width : at[i + 1]! - gap;
      at[i] = Math.min(at[i]!, end - row[i]!.width);
    }
    row.forEach((each, i) => {
      if (Math.abs(at[i]! - each.x) > 1) out.set(each.key, at[i]!);
    });
  }
  return out;
}

const PHONE_ROOM = 350;

/** A single row of small things (a logo and links): a phone shows it as a row too. */
export function isBar(boxes: readonly PlacedBox[], measured: number): boolean {
  if (boxes.length < 2) return false;
  const spans = boxes.map((box) => spanAt(box, measured, measured));
  if (boxes.some((box) => box.at["justify-self"] === "stretch")) return false;
  if (spans.some((each) => each.width > PHONE_ROOM / 2 || each.bottom - each.top > 90))
    return false;
  if (spans.some((a, i) => spans.slice(i + 1).some((b) => !sameRow(a, b) || collide(a, b))))
    return false;
  // More than two lines of them are read more easily below one another.
  return spans.reduce((sum, each) => sum + each.width + 20, 0) <= 2 * PHONE_ROOM;
}
