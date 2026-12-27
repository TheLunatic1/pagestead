import { isSafeValue } from "@pagestead/css";

/**
 * Structured views of the CSS values the Inspector edits with more than one control:
 * shadows, filters, transforms, transitions, gradients, background layers, grid tracks.
 * Every parser returns null for a value it does not fully understand, and the caller then
 * offers the raw text instead: a value is never rewritten into something it did not say.
 */

const OPEN = "([{";
const CLOSE = ")]}";

/** Split at top-level separators, leaving brackets and strings whole. Empty parts are dropped. */
export function splitTop(text: string, separator: "," | " " | "/"): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = "";
  let part = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quote) {
      part += ch;
      if (ch === "\\" && i + 1 < text.length) part += text[++i];
      else if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (OPEN.includes(ch)) depth++;
    else if (CLOSE.includes(ch)) depth = Math.max(0, depth - 1);
    const hit = depth === 0 && (separator === " " ? /\s/.test(ch) : ch === separator);
    if (hit) {
      if (part.trim() !== "") out.push(part.trim());
      part = "";
    } else part += ch;
  }
  if (part.trim() !== "") out.push(part.trim());
  return out;
}

/** `name(args)` as its two halves; null for anything else. */
export function parseFunction(text: string): { name: string; args: string } | null {
  const match = /^([A-Za-z-]+)\(([\s\S]*)\)$/.exec(text.trim());
  if (!match || !isSafeValue(match[2]!)) return null;
  return { name: match[1]!.toLowerCase(), args: match[2]!.trim() };
}

const LENGTH = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[a-z%]+)?$/i;
const isLength = (token: string) => LENGTH.test(token) || /^(calc|min|max|clamp)\(/i.test(token);
const isBlank = (value: string) => value.trim() === "" || value.trim().toLowerCase() === "none";

// ---------------------------------------------------------------------------
// box-shadow

export interface Shadow {
  inset: boolean;
  x: string;
  y: string;
  blur: string;
  spread: string;
  /** "" leaves the color to the browser (currentColor). */
  color: string;
}

export const NEW_SHADOW: Shadow = {
  inset: false,
  x: "0px",
  y: "4px",
  blur: "12px",
  spread: "0px",
  color: "rgb(0 0 0 / 0.2)",
};

export function parseShadows(value: string): Shadow[] | null {
  if (isBlank(value)) return [];
  const out: Shadow[] = [];
  for (const layer of splitTop(value, ",")) {
    const tokens = splitTop(layer, " ");
    const inset = tokens.some((token) => token.toLowerCase() === "inset");
    const rest = tokens.filter((token) => token.toLowerCase() !== "inset");
    const lengths = rest.filter(isLength);
    const colors = rest.filter((token) => !isLength(token));
    if (lengths.length < 2 || lengths.length > 4 || colors.length > 1) return null;
    out.push({
      inset,
      x: lengths[0]!,
      y: lengths[1]!,
      blur: lengths[2] ?? "0px",
      spread: lengths[3] ?? "0px",
      color: colors[0] ?? "",
    });
  }
  return out;
}

export function formatShadows(shadows: readonly Shadow[]): string {
  return shadows
    .map((shadow) =>
      [
        shadow.inset ? "inset" : "",
        shadow.x || "0px",
        shadow.y || "0px",
        shadow.blur || "0px",
        shadow.spread || "0px",
        shadow.color,
      ]
        .filter((part) => part !== "")
        .join(" "),
    )
    .join(", ");
}

// ---------------------------------------------------------------------------
// filter, backdrop-filter

export interface FilterFunction {
  name: string;
  value: string;
}

/** The filters offered by name, with the value a new one starts at and how it is stepped. */
export const FILTERS: Readonly<
  Record<string, { initial: string; unit: string; step: number; min?: number; max?: number }>
> = {
  blur: { initial: "4px", unit: "px", step: 1, min: 0 },
  brightness: { initial: "110%", unit: "%", step: 1, min: 0 },
  contrast: { initial: "110%", unit: "%", step: 1, min: 0 },
  saturate: { initial: "120%", unit: "%", step: 1, min: 0 },
  grayscale: { initial: "100%", unit: "%", step: 1, min: 0, max: 100 },
  sepia: { initial: "100%", unit: "%", step: 1, min: 0, max: 100 },
  invert: { initial: "100%", unit: "%", step: 1, min: 0, max: 100 },
  opacity: { initial: "50%", unit: "%", step: 1, min: 0, max: 100 },
  "hue-rotate": { initial: "90deg", unit: "deg", step: 1 },
};

export function parseFilters(value: string): FilterFunction[] | null {
  if (isBlank(value)) return [];
  const out: FilterFunction[] = [];
  for (const token of splitTop(value, " ")) {
    const fn = parseFunction(token);
    if (!fn) return null;
    out.push({ name: fn.name, value: fn.args });
  }
  return out;
}

export function formatFilters(filters: readonly FilterFunction[]): string {
  return filters.map((filter) => `${filter.name}(${filter.value})`).join(" ");
}

// ---------------------------------------------------------------------------
// transform

export interface Transform {
  x: string;
  y: string;
  rotate: string;
  scaleX: string;
  scaleY: string;
  skewX: string;
  skewY: string;
}

export const IDENTITY: Transform = {
  x: "0px",
  y: "0px",
  rotate: "0deg",
  scaleX: "1",
  scaleY: "1",
  skewX: "0deg",
  skewY: "0deg",
};

const TRANSFORM_ORDER = ["translate", "rotate", "scale", "skew"] as const;

/**
 * Reads `translate() rotate() scale() skew()` in that order, each at most once. The
 * order of a transform list changes what it does, so any other list is left to the raw
 * field (null) instead of being silently reordered.
 */
export function parseTransform(value: string): Transform | null {
  if (isBlank(value)) return { ...IDENTITY };
  const out = { ...IDENTITY };
  let stage = -1;
  for (const token of splitTop(value, " ")) {
    const fn = parseFunction(token);
    if (!fn) return null;
    const args = splitTop(fn.args, ",");
    const kind = (TRANSFORM_ORDER as readonly string[]).indexOf(fn.name);
    if (kind <= stage || args.length < 1 || args.length > 2) return null;
    stage = kind;
    const [first = "", second] = args;
    if (fn.name === "translate") {
      out.x = first;
      out.y = second ?? "0px";
    } else if (fn.name === "rotate") {
      if (second !== undefined) return null;
      out.rotate = first;
    } else if (fn.name === "scale") {
      out.scaleX = first;
      out.scaleY = second ?? first;
    } else {
      out.skewX = first;
      out.skewY = second ?? "0deg";
    }
  }
  return out;
}

const isZero = (value: string) => /^[+-]?0*\.?0+[a-z%]*$/i.test(value.trim());
const isOne = (value: string) => Number(value.trim()) === 1;

/** The shortest transform list that says the same; "" when it does nothing. */
export function formatTransform(transform: Transform): string {
  const parts: string[] = [];
  if (!isZero(transform.x) || !isZero(transform.y))
    parts.push(`translate(${transform.x}, ${transform.y})`);
  if (!isZero(transform.rotate)) parts.push(`rotate(${transform.rotate})`);
  if (!isOne(transform.scaleX) || !isOne(transform.scaleY))
    parts.push(
      transform.scaleX === transform.scaleY
        ? `scale(${transform.scaleX})`
        : `scale(${transform.scaleX}, ${transform.scaleY})`,
    );
  if (!isZero(transform.skewX) || !isZero(transform.skewY))
    parts.push(`skew(${transform.skewX}, ${transform.skewY})`);
  return parts.join(" ");
}

// ---------------------------------------------------------------------------
// transition

export interface Transition {
  property: string;
  duration: string;
  easing: string;
  delay: string;
}

export const EASINGS = ["ease", "linear", "ease-in", "ease-out", "ease-in-out"] as const;
export const NEW_TRANSITION: Transition = {
  property: "all",
  duration: "200ms",
  easing: "ease",
  delay: "0s",
};

const TIME = /^[+-]?(?:\d+\.?\d*|\.\d+)m?s$/i;
const isEasing = (token: string) =>
  (EASINGS as readonly string[]).includes(token.toLowerCase()) ||
  /^(cubic-bezier|steps|linear)\(/i.test(token) ||
  /^step-(start|end)$/i.test(token);

export function parseTransitions(value: string): Transition[] | null {
  if (isBlank(value)) return [];
  const out: Transition[] = [];
  for (const layer of splitTop(value, ",")) {
    const item: Transition = { property: "", duration: "", easing: "", delay: "" };
    for (const token of splitTop(layer, " ")) {
      if (TIME.test(token)) {
        if (item.duration === "") item.duration = token;
        else if (item.delay === "") item.delay = token;
        else return null;
      } else if (isEasing(token)) {
        if (item.easing !== "") return null;
        item.easing = token;
      } else if (/^-?[A-Za-z_][A-Za-z0-9_-]*$/.test(token) && item.property === "") {
        item.property = token;
      } else return null;
    }
    out.push({
      property: item.property || "all",
      duration: item.duration || "0s",
      easing: item.easing || "ease",
      delay: item.delay || "0s",
    });
  }
  return out;
}

export function formatTransitions(transitions: readonly Transition[]): string {
  return transitions
    .map((item) => {
      const parts = [item.property || "all", item.duration || "0s", item.easing || "ease"];
      if (item.delay !== "" && !isZero(item.delay)) parts.push(item.delay);
      return parts.join(" ");
    })
    .join(", ");
}

// ---------------------------------------------------------------------------
// gradients

export interface GradientStop {
  color: string;
  /** A percentage or length; "" lets the browser space the stop. */
  position: string;
}

export interface Gradient {
  kind: "linear" | "radial";
  repeating: boolean;
  /** linear: an angle (`135deg`) or a side (`to right`). radial: shape and place (`circle at center`). */
  direction: string;
  stops: GradientStop[];
}

const ANGLE = /^[+-]?(?:\d+\.?\d*|\.\d+)(deg|turn|rad|grad)$/i;

export function parseGradient(text: string): Gradient | null {
  const fn = parseFunction(text);
  if (!fn) return null;
  const match = /^(repeating-)?(linear|radial)-gradient$/.exec(fn.name);
  if (!match) return null;
  const kind = match[2] as Gradient["kind"];
  const args = splitTop(fn.args, ",");
  let direction = kind === "linear" ? "180deg" : "ellipse at center";
  const first = args[0] ?? "";
  const isDirection =
    kind === "linear"
      ? ANGLE.test(first) || /^to\s/i.test(first)
      : /^(circle|ellipse|closest-|farthest-|at\s)/i.test(first) || /\sat\s/i.test(first);
  if (isDirection) {
    direction = first;
    args.shift();
  }
  const stops: GradientStop[] = [];
  for (const arg of args) {
    const [color = "", ...position] = splitTop(arg, " ");
    // A bare position is a color hint (a midpoint), which the stop editor has no handle for.
    if (color === "" || isLength(color) || position.length > 1) return null;
    stops.push({ color, position: position[0] ?? "" });
  }
  if (stops.length < 2) return null;
  return { kind, repeating: match[1] !== undefined, direction, stops };
}

export function formatGradient(gradient: Gradient): string {
  const stops = gradient.stops.map((stop) =>
    stop.position === "" ? stop.color : `${stop.color} ${stop.position}`,
  );
  const name = `${gradient.repeating ? "repeating-" : ""}${gradient.kind}-gradient`;
  return `${name}(${[gradient.direction, ...stops].join(", ")})`;
}

/**
 * Where each stop sits along the gradient line, 0 to 100, for drawing its handle.
 * Stops without a position are spread evenly between their positioned neighbours, the
 * way a browser places them. A stop placed in a unit other than % gives null.
 */
export function stopPercents(stops: readonly GradientStop[]): number[] | null {
  const known: (number | null)[] = [];
  for (const stop of stops) {
    if (stop.position === "") known.push(null);
    else {
      const match = /^([+-]?(?:\d+\.?\d*|\.\d+))%$/.exec(stop.position);
      if (!match) return null;
      known.push(Number(match[1]));
    }
  }
  if (known.length === 0) return [];
  if (known[0] === null) known[0] = 0;
  if (known[known.length - 1] === null) known[known.length - 1] = 100;
  for (let i = 1; i < known.length; i++) {
    if (known[i] !== null) continue;
    let next = i;
    while (known[next] === null) next++;
    const from = known[i - 1]!;
    const step = (known[next]! - from) / (next - i + 1);
    for (let j = i; j < next; j++) known[j] = from + step * (j - i + 1);
  }
  return known as number[];
}

// ---------------------------------------------------------------------------
// background layers

export interface BackgroundLayer {
  /** `url("…")`, a gradient, or any other image value. */
  image: string;
  /** "" for the initial value of each. */
  size: string;
  position: string;
  repeat: string;
}

export const BACKGROUND_PROPERTIES = [
  "background-image",
  "background-size",
  "background-position",
  "background-repeat",
] as const;

/** A URL as a CSS `url()` token; quoted, so spaces and brackets in it are harmless. */
export function cssUrl(url: string): string {
  const escaped = url
    .trim()
    .replace(/[\\"]/g, (ch) => `\\${ch}`)
    .replace(/[\n\r\f]/g, "");
  return `url("${escaped}")`;
}

/** The address inside a `url()` value; null when the value is not one. */
export function urlOf(image: string): string | null {
  const match = /^url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^"')]*?))\s*\)$/i.exec(
    image.trim(),
  );
  if (!match) return null;
  return (match[1] ?? match[2] ?? match[3] ?? "").replace(/\\(.)/g, "$1");
}

export function layerKind(image: string): "image" | "linear" | "radial" | "other" {
  if (urlOf(image) !== null) return "image";
  const gradient = parseGradient(image);
  return gradient ? gradient.kind : "other";
}

/** The comma lists of the four background properties, as one record per layer. */
export function parseLayers(
  image: string,
  size: string,
  position: string,
  repeat: string,
): BackgroundLayer[] {
  if (isBlank(image)) return [];
  const sizes = splitTop(size, ",");
  const positions = splitTop(position, ",");
  const repeats = splitTop(repeat, ",");
  // A shorter list repeats, as it does in the browser.
  const at = (list: string[], index: number) =>
    list.length === 0 ? "" : list[index % list.length]!;
  return splitTop(image, ",").map((layer, index) => ({
    image: layer,
    size: at(sizes, index),
    position: at(positions, index),
    repeat: at(repeats, index),
  }));
}

/** The four declarations for a list of layers; "" for a property no layer sets. */
export function formatLayers(
  layers: readonly BackgroundLayer[],
): Record<(typeof BACKGROUND_PROPERTIES)[number], string> {
  const list = (key: "size" | "position" | "repeat", initial: string) =>
    layers.every((layer) => layer[key] === "")
      ? ""
      : layers.map((layer) => layer[key] || initial).join(", ");
  return {
    "background-image": layers.map((layer) => layer.image).join(", "),
    "background-size": list("size", "auto"),
    "background-position": list("position", "0% 0%"),
    "background-repeat": list("repeat", "repeat"),
  };
}

// ---------------------------------------------------------------------------
// grid tracks

/** One entry per track. null for a template the track list cannot show (named lines, auto-fill…). */
export function parseTracks(value: string): string[] | null {
  if (isBlank(value)) return [];
  const out: string[] = [];
  for (const token of splitTop(value, " ")) {
    if (token.startsWith("[") || /^(subgrid|masonry)$/i.test(token)) return null;
    const fn = parseFunction(token);
    if (fn?.name === "repeat") {
      const [count = "", ...tracks] = splitTop(fn.args, ",");
      const inner = splitTop(tracks.join(","), " ");
      if (!/^\d+$/.test(count) || tracks.length !== 1 || inner.some((t) => t.startsWith("[")))
        return null;
      const times = Number(count);
      if (times < 1 || times * inner.length > 48) return null;
      for (let i = 0; i < times; i++) out.push(...inner);
    } else out.push(token);
  }
  return out;
}

export function formatTracks(tracks: readonly string[]): string {
  if (tracks.length === 0) return "";
  const [first = ""] = tracks;
  if (tracks.length > 1 && tracks.every((track) => track === first))
    return `repeat(${tracks.length}, ${first})`;
  return tracks.join(" ");
}

/** `span N` as N; 1 when the value is not set; null for any other placement. */
export function parseSpan(value: string): number | null {
  if (value.trim() === "" || value.trim() === "auto") return 1;
  const match = /^span\s+(\d+)$/i.exec(value.trim());
  return match ? Number(match[1]) : null;
}

// ---------------------------------------------------------------------------
// box shorthands

/** `1px 2px` as [top, right, bottom, left]; null when it is not a list of one to four values. */
export function expandBox(value: string): [string, string, string, string] | null {
  if (value.trim() === "" || value.includes("/")) return null;
  const parts = splitTop(value, " ");
  if (parts.length < 1 || parts.length > 4) return null;
  const [a = "", b = a, c = a, d = b] = parts;
  return [a, b, c, d];
}

/** The shortest shorthand for four sides. */
export function collapseBox(sides: readonly [string, string, string, string]): string {
  const [top, right, bottom, left] = sides;
  if (right === left) {
    if (top === bottom) return top === right ? top : `${top} ${right}`;
    return `${top} ${right} ${bottom}`;
  }
  return `${top} ${right} ${bottom} ${left}`;
}
