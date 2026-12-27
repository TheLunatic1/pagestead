import { type Document, isId, type JsonValue, SITE_ID } from "@pagestead/schema";

/**
 * Design settings
 * ---------------
 * What the design system keeps about the site as a whole and has no table for. They are
 * keys of `site.settings`, so they are written to `cms.config.json`, travel with a clone
 * and change through commands like everything else. They are read defensively: a
 * settings value is free JSON, and a hand-edited config must never break the sheet.
 */
export const FONTS_SETTING = "fonts";
export const DARK_MODE_SETTING = "darkMode";
/** How one page gives way to the next: a key of `PAGE_TRANSITIONS`. */
export const PAGE_TRANSITION_SETTING = "pageTransition";
export const CLASS_ORDER_SETTING = "classOrder";
export const TOKEN_ORDER_SETTING = "tokenOrder";
export const TOKEN_GROUPS_SETTING = "tokenGroups";
export const THEME_PRESET_SETTING = "themePreset";

/** The mode the sheet switches to by itself when the visitor's system asks for dark. */
export const DARK_MODE = "dark";
export const LIGHT_MODE = "light";

/** Site-relative folder (inside `public/`) of self-hosted font files, and its URL. */
export const FONT_URL_BASE = "/fonts/";

export interface FontAxis {
  tag: string;
  min: number;
  max: number;
  default: number;
}

export interface FontFace {
  /** Bare file name inside `public/fonts/`. */
  file: string;
  /** "400", or a range such as "100 900" for a variable weight axis. */
  weight: string;
  style: "normal" | "italic";
  format: "woff2" | "woff" | "truetype" | "opentype";
  axes?: FontAxis[];
}

export interface FontFamily {
  family: string;
  fallback: "sans-serif" | "serif" | "monospace" | "cursive" | "system-ui";
  source: "catalog" | "upload";
  catalogId?: string;
  license?: string;
  faces: FontFace[];
}

export const FONT_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
export const FONT_WEIGHT = /^[1-9][0-9]{0,3}(?: [1-9][0-9]{0,3})?$/;
const FORMATS = ["woff2", "woff", "truetype", "opentype"];
const FALLBACKS = ["sans-serif", "serif", "monospace", "cursive", "system-ui"];

type Map = { [key: string]: JsonValue };

function isMap(value: unknown): value is Map {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function settings(doc: Document): Map {
  const site = Object.hasOwn(doc.site, SITE_ID) ? doc.site[SITE_ID] : undefined;
  return site?.settings ?? {};
}

export const settingOf = (doc: Document, key: string) => setting(doc, key);

function setting(doc: Document, key: string): JsonValue | undefined {
  const all = settings(doc);
  return Object.hasOwn(all, key) ? all[key] : undefined;
}

function readAxis(value: JsonValue): FontAxis | undefined {
  if (!isMap(value)) return undefined;
  const { tag, min, max } = value;
  const def = value.default;
  if (typeof tag !== "string" || !/^[A-Za-z0-9 ]{4}$/.test(tag)) return undefined;
  if (![min, max, def].every((n) => typeof n === "number" && Number.isFinite(n))) return undefined;
  return { tag, min: min as number, max: max as number, default: def as number };
}

function readFace(value: JsonValue): FontFace | undefined {
  if (!isMap(value)) return undefined;
  const { file, weight, style, format, axes } = value;
  if (typeof file !== "string" || !FONT_FILE.test(file) || file.includes("..")) return undefined;
  if (typeof weight !== "string" || !FONT_WEIGHT.test(weight)) return undefined;
  if (style !== "normal" && style !== "italic") return undefined;
  if (typeof format !== "string" || !FORMATS.includes(format)) return undefined;
  const face: FontFace = { file, weight, style, format: format as FontFace["format"] };
  if (Array.isArray(axes)) {
    const read = axes.flatMap((axis) => readAxis(axis) ?? []);
    if (read.length > 0) face.axes = read;
  }
  return face;
}

function readFamily(value: JsonValue): FontFamily | undefined {
  if (!isMap(value)) return undefined;
  const { family, fallback, source, catalogId, license, faces } = value;
  if (typeof family !== "string" || family.trim() === "" || family.length > 100) return undefined;
  if (/[\n\r\0]/.test(family) || !Array.isArray(faces)) return undefined;
  const out: FontFamily = {
    family,
    fallback:
      typeof fallback === "string" && FALLBACKS.includes(fallback)
        ? (fallback as FontFamily["fallback"])
        : "sans-serif",
    source: source === "upload" ? "upload" : "catalog",
    faces: faces.flatMap((face) => readFace(face) ?? []),
  };
  if (typeof catalogId === "string") out.catalogId = catalogId;
  if (typeof license === "string") out.license = license;
  return out;
}

const fontCache = new WeakMap<object, FontFamily[]>();

/** The site's self-hosted font families, each family once (the first wins). */
export function siteFonts(doc: Document): FontFamily[] {
  const value = setting(doc, FONTS_SETTING);
  if (!Array.isArray(value)) return [];
  const hit = fontCache.get(value);
  if (hit) return hit;
  const seen = new Set<string>();
  const fonts: FontFamily[] = [];
  for (const entry of value) {
    const font = readFamily(entry);
    if (!font || seen.has(font.family.toLowerCase())) continue;
    seen.add(font.family.toLowerCase());
    fonts.push(font);
  }
  fontCache.set(value, fonts);
  return fonts;
}

/**
 * "auto": the dark values apply when the visitor's system asks for dark, unless the page
 * names a theme itself (`data-theme`). "manual": only when the page names it.
 */
export function darkModeOf(doc: Document): "auto" | "manual" {
  return setting(doc, DARK_MODE_SETTING) === "manual" ? "manual" : "auto";
}

function idList(value: JsonValue | undefined): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((id): id is string => typeof id === "string" && isId(id)))];
}

/** Class ids in the order the site asked for. Classes it does not name follow, by name. */
export function explicitClassOrder(doc: Document): string[] {
  return idList(setting(doc, CLASS_ORDER_SETTING));
}

/** Token ids in the order the Theme panel lists them. */
export function explicitTokenOrder(doc: Document): string[] {
  return idList(setting(doc, TOKEN_ORDER_SETTING));
}

/** Token id -> the name of the group it is filed under, for tokens someone moved. */
export function tokenGroups(doc: Document): Record<string, string> {
  const value = setting(doc, TOKEN_GROUPS_SETTING);
  const out: Record<string, string> = {};
  if (!isMap(value)) return out;
  for (const [id, group] of Object.entries(value))
    if (isId(id) && typeof group === "string" && group !== "") out[id] = group;
  return out;
}

/** The id of the theme preset last applied, if the site recorded one. */
export function themePresetOf(doc: Document): string | undefined {
  const value = setting(doc, THEME_PRESET_SETTING);
  return typeof value === "string" ? value : undefined;
}
