/**
 * Color maths for the picker. Colors are held as sRGB with alpha; every format the
 * picker can show (hex, rgb, hsl, OKLCH) converts to and from that.
 */

export interface Rgba {
  /** 0 to 255 */
  r: number;
  g: number;
  b: number;
  /** 0 to 1 */
  a: number;
}

export interface Hsva {
  /** 0 to 360 */
  h: number;
  /** 0 to 1 */
  s: number;
  v: number;
  a: number;
}

export interface Hsl {
  /** 0 to 360 */
  h: number;
  /** 0 to 100 */
  s: number;
  l: number;
}

export interface Oklch {
  /** 0 to 1 */
  l: number;
  /** 0 to about 0.4 */
  c: number;
  /** 0 to 360 */
  h: number;
}

export type ColorFormat = "hex" | "rgb" | "hsl" | "oklch";
export const COLOR_FORMATS: readonly ColorFormat[] = ["hex", "rgb", "hsl", "oklch"];

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const round = (n: number, places: number) => {
  const factor = 10 ** places;
  const rounded = Math.round(n * factor) / factor;
  return rounded === 0 ? 0 : rounded;
};

// ---------------------------------------------------------------------------
// HSV (what the picker's square and hue slider work in)

export function rgbaToHsva({ r, g, b, a }: Rgba): Hsva {
  const red = r / 255;
  const green = g / 255;
  const blue = b / 255;
  const max = Math.max(red, green, blue);
  const delta = max - Math.min(red, green, blue);
  let h = 0;
  if (delta > 0) {
    if (max === red) h = ((green - blue) / delta) % 6;
    else if (max === green) h = (blue - red) / delta + 2;
    else h = (red - green) / delta + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max === 0 ? 0 : delta / max, v: max, a };
}

export function hsvaToRgba({ h, s, v, a }: Hsva): Rgba {
  const sector = (((h % 360) + 360) % 360) / 60;
  const chroma = v * s;
  const second = chroma * (1 - Math.abs((sector % 2) - 1));
  const base = v - chroma;
  const [red, green, blue] =
    sector < 1
      ? [chroma, second, 0]
      : sector < 2
        ? [second, chroma, 0]
        : sector < 3
          ? [0, chroma, second]
          : sector < 4
            ? [0, second, chroma]
            : sector < 5
              ? [second, 0, chroma]
              : [chroma, 0, second];
  return { r: (red + base) * 255, g: (green + base) * 255, b: (blue + base) * 255, a };
}

// ---------------------------------------------------------------------------
// HSL

export function rgbToHsl({ r, g, b }: Pick<Rgba, "r" | "g" | "b">): Hsl {
  const red = r / 255;
  const green = g / 255;
  const blue = b / 255;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const delta = max - min;
  const l = (max + min) / 2;
  let h = 0;
  if (delta > 0) {
    if (max === red) h = ((green - blue) / delta) % 6;
    else if (max === green) h = (blue - red) / delta + 2;
    else h = (red - green) / delta + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = delta === 0 ? 0 : delta / (1 - Math.abs(2 * l - 1));
  return { h, s: s * 100, l: l * 100 };
}

export function hslToRgb({ h, s, l }: Hsl): Pick<Rgba, "r" | "g" | "b"> {
  const sat = clamp(s, 0, 100) / 100;
  const light = clamp(l, 0, 100) / 100;
  const chroma = (1 - Math.abs(2 * light - 1)) * sat;
  const sector = (((h % 360) + 360) % 360) / 60;
  const second = chroma * (1 - Math.abs((sector % 2) - 1));
  const base = light - chroma / 2;
  const [red, green, blue] =
    sector < 1
      ? [chroma, second, 0]
      : sector < 2
        ? [second, chroma, 0]
        : sector < 3
          ? [0, chroma, second]
          : sector < 4
            ? [0, second, chroma]
            : sector < 5
              ? [second, 0, chroma]
              : [chroma, 0, second];
  return { r: (red + base) * 255, g: (green + base) * 255, b: (blue + base) * 255 };
}

// ---------------------------------------------------------------------------
// OKLCH (Björn Ottosson's OKLab, in its polar form)

const toLinear = (channel: number) => {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const fromLinear = (c: number) =>
  (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.max(c, 0) ** (1 / 2.4) - 0.055) * 255;

export function rgbToOklch({ r, g, b }: Pick<Rgba, "r" | "g" | "b">): Oklch {
  const lr = toLinear(r);
  const lg = toLinear(g);
  const lb = toLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const c = Math.hypot(A, B);
  let h = (Math.atan2(B, A) * 180) / Math.PI;
  if (h < 0) h += 360;
  // A grey has no hue; report 0 instead of the noise atan2 gives for a tiny vector.
  return { l: L, c, h: c < 1e-4 ? 0 : h };
}

function oklchToLinear({ l, c, h }: Oklch): [number, number, number] {
  const rad = (h * Math.PI) / 180;
  const A = c * Math.cos(rad);
  const B = c * Math.sin(rad);
  const l_ = (l + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m_ = (l - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s_ = (l - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ];
}

const inGamut = (rgb: readonly number[]) => rgb.every((c) => c >= -1e-4 && c <= 1 + 1e-4);

/**
 * OKLCH to sRGB. A color outside the sRGB gamut keeps its lightness and hue and loses
 * chroma until it fits, which is what a browser does when it has to show it on an sRGB screen.
 */
export function oklchToRgb(color: Oklch): Pick<Rgba, "r" | "g" | "b"> {
  const l = clamp(color.l, 0, 1);
  let linear = oklchToLinear({ ...color, l });
  if (!inGamut(linear)) {
    let low = 0;
    let high = color.c;
    for (let i = 0; i < 24; i++) {
      const mid = (low + high) / 2;
      if (inGamut(oklchToLinear({ l, c: mid, h: color.h }))) low = mid;
      else high = mid;
    }
    linear = oklchToLinear({ l, c: low, h: color.h });
  }
  return {
    r: clamp(fromLinear(linear[0]), 0, 255),
    g: clamp(fromLinear(linear[1]), 0, 255),
    b: clamp(fromLinear(linear[2]), 0, 255),
  };
}

// ---------------------------------------------------------------------------
// Text

const HEX = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FUNCTION = /^(rgba?|hsla?|oklch)\(\s*([^()]*?)\s*\)$/i;
const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(%|deg|turn|rad|grad)?$/i;

function number(token: string | undefined, percentOf: number): number | null {
  if (token === undefined) return null;
  if (token.toLowerCase() === "none") return 0;
  const match = NUMBER.exec(token);
  if (!match) return null;
  const value = Number.parseFloat(token);
  const unit = (match[1] ?? "").toLowerCase();
  if (unit === "%") return (value / 100) * percentOf;
  if (unit === "turn") return value * 360;
  if (unit === "rad") return (value * 180) / Math.PI;
  if (unit === "grad") return value * 0.9;
  return value;
}

/** The arguments of a color function, in either syntax: `a, b, c, alpha` or `a b c / alpha`. */
function channels(body: string): { parts: string[]; alpha: string | undefined } | null {
  if (body.includes(",")) {
    const parts = body.split(",").map((part) => part.trim());
    if (parts.length !== 3 && parts.length !== 4) return null;
    return { parts: parts.slice(0, 3), alpha: parts[3] };
  }
  const [main = "", alpha, ...extra] = body.split("/").map((part) => part.trim());
  if (extra.length > 0) return null;
  const parts = main.split(/\s+/);
  return parts.length === 3 ? { parts, alpha } : null;
}

/**
 * Reads hex, rgb(), hsl() and oklch() colors and `transparent`. Named colors, var()
 * and anything else give null: only a browser knows what those resolve to.
 */
export function parseCssColor(value: string): Rgba | null {
  const text = value.trim();
  if (text.toLowerCase() === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  const hex = HEX.exec(text)?.[1];
  if (hex) {
    const full =
      hex.length <= 4
        ? Array.from(hex)
            .map((digit) => digit + digit)
            .join("")
        : hex;
    const channel = (index: number) => Number.parseInt(full.slice(index, index + 2), 16);
    return {
      r: channel(0),
      g: channel(2),
      b: channel(4),
      a: full.length === 8 ? round(channel(6) / 255, 3) : 1,
    };
  }
  // How a browser reports a computed color-mix(): `color(srgb 0.66 0.3 0)`, 0 to 1.
  const srgb = /^color\(\s*srgb\s+(.+)\)$/i.exec(text)?.[1];
  if (srgb !== undefined) {
    const parts = srgb
      .split(/[\s/]+/)
      .filter(Boolean)
      .map(Number);
    const [r, g, b, a = 1] = parts;
    if (r === undefined || g === undefined || b === undefined || !parts.every(Number.isFinite))
      return null;
    const channel = (value: number) => clamp(Math.round(value * 255), 0, 255);
    return { r: channel(r), g: channel(g), b: channel(b), a: clamp(a, 0, 1) };
  }
  const match = FUNCTION.exec(text);
  if (!match) return null;
  const read = channels(match[2] ?? "");
  if (!read) return null;
  const a = read.alpha === undefined ? 1 : number(read.alpha, 1);
  if (a === null) return null;
  const alpha = clamp(a, 0, 1);
  const name = (match[1] ?? "").toLowerCase();
  const [p0, p1, p2] = read.parts;
  if (name.startsWith("rgb")) {
    const r = number(p0, 255);
    const g = number(p1, 255);
    const b = number(p2, 255);
    if (r === null || g === null || b === null) return null;
    return { r: clamp(r, 0, 255), g: clamp(g, 0, 255), b: clamp(b, 0, 255), a: alpha };
  }
  if (name.startsWith("hsl")) {
    const h = number(p0, 360);
    const s = number(p1, 100);
    const l = number(p2, 100);
    if (h === null || s === null || l === null) return null;
    return { ...hslToRgb({ h, s, l }), a: alpha };
  }
  const l = number(p0, 1);
  const c = number(p1, 0.4);
  const h = number(p2, 360);
  if (l === null || c === null || h === null) return null;
  return { ...oklchToRgb({ l, c: Math.max(0, c), h }), a: alpha };
}

/** The format a color is written in, so an edit keeps the author's notation. */
export function colorFormatOf(value: string): ColorFormat | null {
  const text = value.trim().toLowerCase();
  if (text.startsWith("#")) return "hex";
  if (text.startsWith("rgb")) return "rgb";
  if (text.startsWith("hsl")) return "hsl";
  if (text.startsWith("oklch")) return "oklch";
  return null;
}

const hexPair = (channel: number) =>
  Math.round(clamp(channel, 0, 255))
    .toString(16)
    .padStart(2, "0");

export function formatColor(rgba: Rgba, format: ColorFormat = "hex"): string {
  const alpha = round(clamp(rgba.a, 0, 1), 3);
  const opaque = alpha >= 1;
  switch (format) {
    case "hex": {
      const base = `#${hexPair(rgba.r)}${hexPair(rgba.g)}${hexPair(rgba.b)}`;
      return opaque ? base : `${base}${hexPair(alpha * 255)}`;
    }
    case "rgb": {
      const body = `${Math.round(rgba.r)} ${Math.round(rgba.g)} ${Math.round(rgba.b)}`;
      return opaque ? `rgb(${body})` : `rgb(${body} / ${alpha})`;
    }
    case "hsl": {
      const hsl = rgbToHsl(rgba);
      const body = `${round(hsl.h, 1)} ${round(hsl.s, 1)}% ${round(hsl.l, 1)}%`;
      return opaque ? `hsl(${body})` : `hsl(${body} / ${alpha})`;
    }
    case "oklch": {
      const lch = rgbToOklch(rgba);
      const body = `${round(lch.l * 100, 2)}% ${round(lch.c, 4)} ${round(lch.h, 2)}`;
      return opaque ? `oklch(${body})` : `oklch(${body} / ${alpha})`;
    }
  }
}

/** The three channel values a format shows, as the text of its input boxes. */
export function channelsOf(rgba: Rgba, format: Exclude<ColorFormat, "hex">): string[] {
  if (format === "rgb") return [rgba.r, rgba.g, rgba.b].map((c) => String(Math.round(c)));
  if (format === "hsl") {
    const hsl = rgbToHsl(rgba);
    return [String(round(hsl.h, 1)), String(round(hsl.s, 1)), String(round(hsl.l, 1))];
  }
  const lch = rgbToOklch(rgba);
  return [String(round(lch.l * 100, 2)), String(round(lch.c, 4)), String(round(lch.h, 2))];
}

/** A color from three typed channel values; null when one is not a number. */
export function fromChannels(
  format: Exclude<ColorFormat, "hex">,
  values: readonly string[],
  alpha: number,
): Rgba | null {
  const numbers = values.map((value) => Number(value.trim()));
  if (numbers.length !== 3 || numbers.some((n) => !Number.isFinite(n))) return null;
  const [a = 0, b = 0, c = 0] = numbers;
  if (format === "rgb")
    return { r: clamp(a, 0, 255), g: clamp(b, 0, 255), b: clamp(c, 0, 255), a: alpha };
  if (format === "hsl") return { ...hslToRgb({ h: a, s: b, l: c }), a: alpha };
  return { ...oklchToRgb({ l: clamp(a, 0, 100) / 100, c: Math.max(0, b), h: c }), a: alpha };
}

// ---------------------------------------------------------------------------
// Tokens

/** How a value refers to a token: the CSS variable of that name. */
export function tokenReference(name: string): string {
  return `var(--${name})`;
}

/** The token a value points at (`var(--name)` or `var(--name, fallback)`), if it is one. */
export function tokenNameOf(value: string): string | null {
  const match = /^var\(\s*--([A-Za-z0-9_-]+)\s*(?:,[\s\S]*)?\)$/.exec(value.trim());
  return match?.[1] ?? null;
}
