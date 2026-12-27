import {
  Breakpoint,
  CONFIG_KEYS,
  type Document,
  emptyDocument,
  FORMAT_VERSION,
  isId,
  type JsonValue,
  type Site,
} from "@pagestead/schema";
import { breakpointOrder } from "./css.ts";
import { writeLanguages } from "./languages.ts";
import { isMap, SourceError, setKey, sortKeys } from "./util.ts";

export interface Config {
  breakpoints: Document["breakpoints"];
  name: string;
  settings: Record<string, JsonValue>;
  /** Custom CSS that its own file could not hold (see `cssFileHolds`). */
  customCss: Site["customCss"];
  /** Top-level keys this package does not know. */
  extra: Record<string, JsonValue>;
}

function errorLine(text: string, error: unknown): number {
  const message = error instanceof Error ? error.message : "";
  const line = /line (\d+)/.exec(message);
  if (line) return Number(line[1]);
  const position = /position (\d+)/.exec(message);
  return position ? text.slice(0, Number(position[1])).split("\n").length : 1;
}

export function readConfig(file: string, text: string | undefined): Config {
  const config: Config = {
    breakpoints: emptyDocument().breakpoints,
    name: "",
    settings: {},
    customCss: {},
    extra: {},
  };
  if (text === undefined) return config;
  let value: JsonValue;
  try {
    value = JSON.parse(text) as JsonValue;
  } catch (error) {
    throw new SourceError(file, errorLine(text, error), "not valid JSON");
  }
  if (!isMap(value)) throw new SourceError(file, 1, "expected a JSON object");
  for (const [key, item] of Object.entries(value)) {
    if (key === "version") {
      if (item !== FORMAT_VERSION)
        throw new SourceError(file, 1, `unsupported format version ${JSON.stringify(item)}`);
    } else if (key === "name") {
      if (typeof item !== "string") throw new SourceError(file, 1, "name must be a string");
      config.name = item;
    } else if (key === "settings") {
      if (!isMap(item)) throw new SourceError(file, 1, "settings must be an object");
      config.settings = item;
    } else if (key === "customCss") {
      if (!isMap(item)) throw new SourceError(file, 1, "customCss must be an object");
      for (const [part, css] of Object.entries(item)) {
        if ((part !== "classes" && part !== "tokens") || typeof css !== "string")
          throw new SourceError(
            file,
            1,
            'customCss can only hold the strings "classes" and "tokens"',
          );
        config.customCss[part] = css;
      }
    } else if (key === "breakpoints") {
      if (!Array.isArray(item)) throw new SourceError(file, 1, "breakpoints must be an array");
      config.breakpoints = {};
      for (const entry of item) {
        const parsed = Breakpoint.safeParse(entry);
        if (!parsed.success || !isId(parsed.data.id))
          throw new SourceError(file, 1, `invalid breakpoint ${JSON.stringify(entry)}`);
        if (Object.hasOwn(config.breakpoints, parsed.data.id))
          throw new SourceError(file, 1, `breakpoint ${parsed.data.id} is defined twice`);
        config.breakpoints[parsed.data.id] = parsed.data;
      }
    } else setKey(config.extra, key, item);
  }
  return config;
}

/**
 * `customCss` is the part of the site's custom CSS that the CSS files cannot hold, which
 * therefore stays here as JSON.
 */
export function writeConfig(doc: Document, site: Site, customCss: Site["customCss"]): string {
  const out: Record<string, JsonValue> = { version: doc.version };
  if (site.name !== "") out.name = site.name;
  // Translations have files of their own.
  const settings = writeLanguages(site.settings).rest;
  if (Object.keys(settings).length > 0) out.settings = sortKeys(settings);
  out.breakpoints = breakpointOrder(doc.breakpoints).map((bp) => {
    const entry: Record<string, JsonValue> = { id: bp.id, label: bp.label };
    if (bp.minWidth !== undefined) entry.minWidth = bp.minWidth;
    if (bp.maxWidth !== undefined) entry.maxWidth = bp.maxWidth;
    return entry;
  });
  const kept: Record<string, JsonValue> = {};
  if (customCss.tokens !== undefined) kept.tokens = customCss.tokens;
  if (customCss.classes !== undefined) kept.classes = customCss.classes;
  if (Object.keys(kept).length > 0) out.customCss = sortKeys(kept);
  for (const key of Object.keys(site.config).sort())
    if (!(CONFIG_KEYS as readonly string[]).includes(key))
      setKey(out, key, sortKeys(site.config[key]!));
  return `${JSON.stringify(out, null, 2)}\n`;
}
