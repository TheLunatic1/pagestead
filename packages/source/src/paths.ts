import { LANGUAGE_CODE } from "@pagestead/doc";
import { ComponentId, Slug } from "@pagestead/schema";

/**
 * The paths this package reads and writes, site-relative and POSIX. Everything else in a
 * site folder (`code/**`, `public/**`, a README) belongs to the person.
 */
export const PAGE_DIR = "pages/";
export const STYLE_DIR = "styles/";
export const HTML_SUFFIX = ".page.html";
export const CSS_SUFFIX = ".page.css";
export const CLASSES_FILE = `${STYLE_DIR}classes.css`;
export const TOKENS_FILE = `${STYLE_DIR}tokens.css`;
export const CONFIG_FILE = "cms.config.json";
/** Components designed in the Studio: `components/<id>.html` and `components/<id>.css`. */
export const COMPONENT_DIR = "components/";
export const COMPONENT_HTML_SUFFIX = ".html";
export const COMPONENT_CSS_SUFFIX = ".css";
/** Collections of content: `collections/<id>.json` says what an entry has. */
export const COLLECTION_DIR = "collections/";
export const COLLECTION_SUFFIX = ".json";
/** Their entries: `content/<collection>/<slug>.md`. */
export const CONTENT_DIR = "content/";
export const ENTRY_SUFFIX = ".md";
/** Translations of the site's texts: `languages/<code>.json`. */
export const LANGUAGE_DIR = "languages/";
export const LANGUAGE_SUFFIX = ".json";
/** Folders whose files are listed when a site is read, with the trailing slash. */
export const OWNED_DIRS: readonly string[] = [
  PAGE_DIR,
  COMPONENT_DIR,
  COLLECTION_DIR,
  CONTENT_DIR,
  LANGUAGE_DIR,
];
/** The owned files that are not pages. */
export const SITE_FILES: readonly string[] = [CONFIG_FILE, TOKENS_FILE, CLASSES_FILE];
/** Folders that hold owned files, without the trailing slash. */
export const SITE_DIRS: readonly string[] = [
  PAGE_DIR.slice(0, -1),
  STYLE_DIR.slice(0, -1),
  COMPONENT_DIR.slice(0, -1),
  COLLECTION_DIR.slice(0, -1),
  CONTENT_DIR.slice(0, -1),
  LANGUAGE_DIR.slice(0, -1),
];

/** The language a file holds the translations of, or undefined. */
export function languageOf(path: string): string | undefined {
  if (!path.startsWith(LANGUAGE_DIR) || !path.endsWith(LANGUAGE_SUFFIX)) return undefined;
  const code = path.slice(LANGUAGE_DIR.length, -LANGUAGE_SUFFIX.length);
  return LANGUAGE_CODE.test(code) ? code : undefined;
}

/** The id of the collection a file describes, or undefined. */
export function collectionFileId(path: string): string | undefined {
  if (!path.startsWith(COLLECTION_DIR) || !path.endsWith(COLLECTION_SUFFIX)) return undefined;
  const id = path.slice(COLLECTION_DIR.length, -COLLECTION_SUFFIX.length);
  return ComponentId.safeParse(id).success ? id : undefined;
}

/**
 * The collection and slug of an entry's file, or undefined. Any other file in `content/`
 * (a README, a folder inside a collection's) is left alone.
 */
export function entryFile(path: string): { collectionId: string; slug: string } | undefined {
  if (!path.startsWith(CONTENT_DIR) || !path.endsWith(ENTRY_SUFFIX)) return undefined;
  const [collectionId = "", slug = "", ...rest] = path
    .slice(CONTENT_DIR.length, -ENTRY_SUFFIX.length)
    .split("/");
  if (rest.length > 0 || !ComponentId.safeParse(collectionId).success) return undefined;
  return Slug.safeParse(slug).success ? { collectionId, slug } : undefined;
}

/** The id of the component a file belongs to (its HTML or its CSS), or undefined. */
export function componentFileId(path: string): string | undefined {
  if (!path.startsWith(COMPONENT_DIR)) return undefined;
  const name = path.slice(COMPONENT_DIR.length);
  for (const suffix of [COMPONENT_HTML_SUFFIX, COMPONENT_CSS_SUFFIX])
    if (name.endsWith(suffix) && !name.includes("/")) {
      const id = name.slice(0, -suffix.length);
      return ComponentId.safeParse(id).success ? id : undefined;
    }
  return undefined;
}

export function componentFiles(id: string): { htmlPath: string; cssPath: string } {
  return {
    htmlPath: `${COMPONENT_DIR}${id}${COMPONENT_HTML_SUFFIX}`,
    cssPath: `${COMPONENT_DIR}${id}${COMPONENT_CSS_SUFFIX}`,
  };
}

/** True for a path `serializeSite` can write and `parseSite` reads. */
export function isSiteFile(path: string): boolean {
  if (SITE_FILES.includes(path)) return true;
  if (componentFileId(path) !== undefined) return true;
  if (languageOf(path) !== undefined) return true;
  if (collectionFileId(path) !== undefined || entryFile(path) !== undefined) return true;
  return path.startsWith(PAGE_DIR) && (path.endsWith(HTML_SUFFIX) || path.endsWith(CSS_SUFFIX));
}

/** True for a path inside a folder that holds site files, whether or not it is one itself. */
export function isSiteArea(path: string): boolean {
  return path === CONFIG_FILE || SITE_DIRS.includes(path.split("/")[0] ?? "");
}

/** The route of a page file (its HTML or its CSS), or undefined for any other path. */
export function pageRoute(path: string): string | undefined {
  if (!path.startsWith(PAGE_DIR)) return undefined;
  for (const suffix of [HTML_SUFFIX, CSS_SUFFIX])
    if (path.endsWith(suffix)) return stemToRoute(path.slice(PAGE_DIR.length, -suffix.length));
  return undefined;
}

const encoder = new TextEncoder();
// ignoreBOM: a route may contain U+FEFF, and the default decoder would drop it.
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

// Device names that Windows refuses as a file or folder name, with or without an extension.
const RESERVED = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i;
const PLAIN = /[A-Za-z0-9_\-[\]~+@(),=]/;

function percent(text: string): string {
  let out = "";
  for (const byte of encoder.encode(text))
    out += `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
  return out;
}

function encodeSegment(segment: string): string {
  if (segment === "") return "%";
  let out = "";
  for (let i = 0; i < segment.length; i++) {
    const char = segment[i]!;
    const unit = segment.charCodeAt(i);
    if (PLAIN.test(char)) out += char;
    // A dot at either end makes ".", ".." or a name Windows silently trims.
    else if (char === "." && i > 0 && i < segment.length - 1) out += char;
    else if (unit >= 0xd800 && unit <= 0xdfff) {
      const next = segment.charCodeAt(i + 1);
      if (unit <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
        out += percent(char + segment[i + 1]!);
        i++;
      } else out += `%u${unit.toString(16).toUpperCase()}`;
    } else out += percent(char);
  }
  return RESERVED.test(out) ? percent(out[0]!) + out.slice(1) : out;
}

function decodeSegment(segment: string): string {
  if (segment === "%") return "";
  return segment.replace(/%u([0-9A-Fa-f]{4})|(?:%[0-9A-Fa-f]{2})+/g, (run, unit?: string) => {
    if (unit !== undefined) return String.fromCharCode(Number.parseInt(unit, 16));
    const bytes = new Uint8Array(run.length / 3);
    for (let i = 0; i < bytes.length; i++)
      bytes[i] = Number.parseInt(run.slice(i * 3 + 1, i * 3 + 3), 16);
    return decoder.decode(bytes);
  });
}

/**
 * The file name of a page, without `pages/` and the suffix. Every route has exactly one
 * stem and `stemToRoute` undoes it, so the route needs no second home inside the file.
 */
export function routeToStem(route: string): string {
  if (route === "/") return "index";
  const stem = route.slice(1).split("/").map(encodeSegment).join("/");
  // "pages/index" is the home page; a page at "/index" must not land on the same file.
  return stem === "index" ? "%69ndex" : stem;
}

export function stemToRoute(stem: string): string {
  if (stem === "index") return "/";
  return `/${stem.split("/").map(decodeSegment).join("/")}`;
}

export function pageFiles(route: string): { htmlPath: string; cssPath: string } {
  const stem = routeToStem(route);
  return {
    htmlPath: `${PAGE_DIR}${stem}${HTML_SUFFIX}`,
    cssPath: `${PAGE_DIR}${stem}${CSS_SUFFIX}`,
  };
}
