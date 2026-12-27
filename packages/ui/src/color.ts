export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface Hsva {
  /** 0 to 360 */
  h: number;
  /** 0 to 1 */
  s: number;
  /** 0 to 1 */
  v: number;
  /** 0 to 1 */
  a: number;
}

const HEX = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGB_FUNCTION = /^rgba?\(\s*([^()]*?)\s*\)$/i;
const CHANNEL = /^[+-]?(?:\d+\.?\d*|\.\d+)%?$/;

function clamp(number: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, number));
}

function parseHex(digits: string): Rgba {
  const full =
    digits.length <= 4
      ? Array.from(digits)
          .map((digit) => digit + digit)
          .join("")
      : digits;
  const channel = (index: number) => Number.parseInt(full.slice(index, index + 2), 16);
  return {
    r: channel(0),
    g: channel(2),
    b: channel(4),
    a: full.length === 8 ? Math.round((channel(6) / 255) * 1000) / 1000 : 1,
  };
}

function parseChannel(token: string, percentOf: number): number | null {
  if (!CHANNEL.test(token)) return null;
  const number = Number.parseFloat(token);
  return token.endsWith("%") ? (number / 100) * percentOf : number;
}

/** Reads hex and rgb()/rgba() colors (comma or space syntax). Anything else gives null. */
export function parseColor(value: string): Rgba | null {
  const text = value.trim();
  const hex = HEX.exec(text);
  if (hex?.[1]) return parseHex(hex[1]);

  const body = RGB_FUNCTION.exec(text)?.[1];
  if (body === undefined) return null;

  let tokens: string[];
  if (body.includes(",")) {
    tokens = body.split(",").map((token) => token.trim());
  } else {
    const [channels = "", alpha, ...extra] = body.split("/").map((token) => token.trim());
    if (extra.length > 0) return null;
    tokens = channels.split(/\s+/);
    if (alpha !== undefined) tokens.push(alpha);
  }
  if (tokens.length !== 3 && tokens.length !== 4) return null;

  const [r, g, b] = tokens.slice(0, 3).map((token) => parseChannel(token, 255));
  const alphaToken = tokens[3];
  const a = alphaToken === undefined ? 1 : parseChannel(alphaToken, 1);
  if (r == null || g == null || b == null || a == null) return null;
  return { r: clamp(r, 0, 255), g: clamp(g, 0, 255), b: clamp(b, 0, 255), a: clamp(a, 0, 1) };
}

function hexPair(channel: number): string {
  return Math.round(clamp(channel, 0, 255))
    .toString(16)
    .padStart(2, "0");
}

/** "#rrggbb" for opaque colors, "rgba(r, g, b, a)" otherwise. */
export function formatColor(rgba: Rgba): string {
  const alpha = Math.round(clamp(rgba.a, 0, 1) * 1000) / 1000;
  if (alpha >= 1) return `#${hexPair(rgba.r)}${hexPair(rgba.g)}${hexPair(rgba.b)}`;
  const channel = (value: number) => Math.round(clamp(value, 0, 255));
  return `rgba(${channel(rgba.r)}, ${channel(rgba.g)}, ${channel(rgba.b)}, ${alpha})`;
}

/** Hex with the alpha pair when translucent: what the picker's hex box shows. */
export function formatHex(rgba: Rgba): string {
  const base = `#${hexPair(rgba.r)}${hexPair(rgba.g)}${hexPair(rgba.b)}`;
  return rgba.a >= 1 ? base : `${base}${hexPair(rgba.a * 255)}`;
}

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
  return {
    r: Math.round((red + base) * 255),
    g: Math.round((green + base) * 255),
    b: Math.round((blue + base) * 255),
    a,
  };
}
