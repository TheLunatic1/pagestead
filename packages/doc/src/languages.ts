import type { Document, Entry, JsonValue, Node, Page } from "@pagestead/schema";
import { getRecord } from "./apply.ts";
import { entryPath } from "./content.ts";

/**
 * A site in several languages. The site is made once, in its main language. A translation
 * belongs to a text and not to a place: "Read more" is translated once, wherever it stands,
 * and a text that was changed has none until somebody gives it one, so that a page never
 * says something in one language that is no longer true in the other.
 *
 * Another language is the same document with its texts replaced and its pages one folder
 * down: `localized(doc, "fr")` is what `/fr/...` shows. Everything that draws or lists a
 * document works on it as on any other.
 */

export const LANGUAGES_SETTING = "languages";
export const LANGUAGE_CODE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/;
/** On the page of a localized document: the address it has in the main language. */
export const MAIN_PATH_META = "cms:path";
/** An element whose first child is the design of a link to one language. */
export const LANGUAGES_ATTRIBUTE = "data-languages";

export interface Language {
  code: string;
  /** What its speakers call it. */
  name: string;
}
export interface SiteLanguages {
  main: Language;
  others: Language[];
}

/** The name of a language in itself, as far as the runtime knows. */
export function languageName(code: string): string {
  try {
    const name = new Intl.DisplayNames([code], { type: "language" }).of(code) ?? code;
    return name.charAt(0).toLocaleUpperCase(code) + name.slice(1);
  } catch {
    return code;
  }
}

const readLanguage = (value: JsonValue | undefined): Language | undefined => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const { code, name } = value;
  if (typeof code !== "string" || !LANGUAGE_CODE.test(code)) return undefined;
  return { code, name: typeof name === "string" && name.trim() ? name.trim() : languageName(code) };
};

export function siteLanguages(doc: Pick<Document, "site">): SiteLanguages {
  const raw = getRecord(doc.site.site?.settings ?? {}, LANGUAGES_SETTING);
  const value: Record<string, JsonValue> =
    typeof raw === "object" && raw !== null && !Array.isArray(raw) ? raw : {};
  const main = readLanguage(value.main) ?? { code: "en", name: "English" };
  const others: Language[] = [];
  for (const item of Array.isArray(value.others) ? value.others : []) {
    const language = readLanguage(item);
    if (language && ![main, ...others].some(({ code }) => code === language.code))
      others.push(language);
  }
  return { main, others };
}

// ---- Translations ----------------------------------------------------------------

/** Settings keys of translations: `t:<language>:<hash of the text>`, value `[text, translation]`. */
const PREFIX = "t:";

/** Short and stable (cyrb53). Two texts with one hash are told apart by the text beside it. */
function hash(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** A text as it is looked up: how it is broken into lines in a file makes no difference. */
export const sourceText = (text: string): string => text.replace(/[ \t]+/g, " ").trim();

export const translationKey = (language: string, text: string): string =>
  `${PREFIX}${language}:${hash(text)}`;

export function readTranslation(
  key: string,
  value: JsonValue | undefined,
): { language: string; text: string; translation: string } | undefined {
  if (!key.startsWith(PREFIX) || !Array.isArray(value) || value.length !== 2) return undefined;
  const language = key.slice(PREFIX.length, key.lastIndexOf(":"));
  const [text, translation] = value;
  if (typeof text !== "string" || typeof translation !== "string") return undefined;
  if (!LANGUAGE_CODE.test(language) || key !== translationKey(language, text)) return undefined;
  return { language, text, translation };
}

const NONE: ReadonlyMap<string, string> = new Map();
const translations = new WeakMap<object, Map<string, Map<string, string>>>();

/** Every translation into a language, by its text. */
export function translationsOf(
  doc: Pick<Document, "site">,
  language: string,
): ReadonlyMap<string, string> {
  const settings = doc.site.site?.settings ?? {};
  let all = translations.get(settings);
  if (!all) {
    all = new Map();
    for (const [key, value] of Object.entries(settings)) {
      const read = readTranslation(key, value);
      if (!read) continue;
      let texts = all.get(read.language);
      if (!texts) {
        texts = new Map();
        all.set(read.language, texts);
      }
      texts.set(read.text, read.translation);
    }
    translations.set(settings, all);
  }
  return all.get(language) ?? NONE;
}

// ---- What there is to translate -----------------------------------------------------

/** Attributes people read or hear. */
const PROPS = ["alt", "title", "placeholder", "aria-label", "label"];
const META = ["description", "og:title", "og:description"];
const TEXT_FIELDS = new Set(["text", "longtext", "richtext"]);
const SILENT = new Set(["script", "style", "code", "pre", "svg"]);

/** Whether there is a word in it. What stands in braces is filled in and not read. */
const hasWords = (text: string) => /\p{L}/u.test(text.replace(/\{[^{}]*\}/g, ""));

function* nodeTexts(doc: Document, node: Node): Generator<string> {
  if (node.kind === "text") {
    const parent = node.parentId ? getRecord(doc.nodes, node.parentId) : undefined;
    if (node.text && !SILENT.has(parent?.tag?.toLowerCase() ?? "")) yield node.text;
    return;
  }
  for (const name of PROPS) {
    const value = getRecord(node.props, name);
    if (typeof value === "string") yield value;
  }
  if (node.kind === "component") {
    const component = getRecord(doc.components, (node.tag ?? "").replace(/^x-/, ""));
    for (const prop of component?.props ?? []) {
      const value = getRecord(node.props, prop.name);
      if (typeof value === "string" && prop.type === "text" && !PROPS.includes(prop.name))
        yield value;
    }
  }
}

export interface TextGroup {
  /** The page, component or collection the texts are first met in. */
  id: string;
  kind: "page" | "component" | "collection";
  name: string;
  texts: string[];
}

/** Every text of the site, once, where it is first met: pages, shared components, content. */
export function siteTexts(doc: Document): TextGroup[] {
  const seen = new Set<string>();
  const byScope = new Map<string, string[]>();
  for (const node of Object.values(doc.nodes)) {
    let texts = byScope.get(node.pageId);
    if (!texts) {
      texts = [];
      byScope.set(node.pageId, texts);
    }
    texts.push(...nodeTexts(doc, node));
  }
  const group = (
    id: string,
    kind: TextGroup["kind"],
    name: string,
    texts: Iterable<string>,
  ): TextGroup => {
    const own: string[] = [];
    for (const raw of texts) {
      const text = sourceText(raw);
      if (text === "" || seen.has(text) || !hasWords(text)) continue;
      seen.add(text);
      own.push(text);
    }
    return { id, kind, name, texts: own };
  };
  const groups: TextGroup[] = [];
  const pages = Object.values(doc.pages).sort((a, b) => (a.path < b.path ? -1 : 1));
  for (const page of pages) {
    const meta = META.map((name) => page.meta[name]).filter((value) => typeof value === "string");
    groups.push(
      group(page.id, "page", page.title || page.path, [
        page.title,
        ...(meta as string[]),
        ...(byScope.get(page.id) ?? []),
      ]),
    );
  }
  for (const component of Object.values(doc.components ?? {})) {
    const defaults = component.props.flatMap(({ type, default: value }) =>
      type === "text" && typeof value === "string" ? [value] : [],
    );
    groups.push(
      group(component.id, "component", component.name, [
        ...defaults,
        ...(byScope.get(component.id) ?? []),
      ]),
    );
  }
  for (const collection of Object.values(doc.collections ?? {})) {
    const fields = collection.fields.filter(({ type }) => TEXT_FIELDS.has(type));
    const texts = Object.values(doc.entries ?? {})
      .filter(
        ({ collectionId, status }) => collectionId === collection.id && status === "published",
      )
      .flatMap((entry) => fields.map(({ name }) => getRecord(entry.values, name)))
      .filter((value): value is string => typeof value === "string");
    groups.push(group(collection.id, "collection", collection.name, texts));
  }
  return groups.filter(({ texts }) => texts.length > 0);
}

// ---- The site in another language ------------------------------------------------------

export const localPath = (language: string, path: string): string =>
  path === "/" ? `/${language}` : `/${language}${path}`;

const versions = new WeakMap<Document, Map<string, Document>>();

/** The document as visitors of `/<language>/` get it. Kept as long as the document is. */
export function localized(doc: Document, language: string): Document {
  let known = versions.get(doc);
  if (!known) {
    known = new Map();
    versions.set(doc, known);
  }
  let made = known.get(language);
  if (!made) {
    made = localize(doc, language);
    known.set(language, made);
  }
  return made;
}

function localize(doc: Document, language: string): Document {
  const words = translationsOf(doc, language);
  const text = (raw: string): string => {
    const found = words.get(sourceText(raw));
    if (!found) return raw;
    // The space around a text is layout and not language.
    return `${/^\s*/.exec(raw)![0]}${found}${/\s*$/.exec(raw)![0]}`;
  };
  const paths = new Set(Object.values(doc.pages).map(({ path }) => path));
  const patterns = Object.values(doc.pages)
    .filter(({ path, collectionId }) => collectionId !== undefined && path.includes("["))
    .map(({ path }) => {
      const [before = "", after = ""] = path.split(/\[[^\]]*\]/);
      return { before, after };
    });
  /** A link inside the site stays in the language; one to a file or elsewhere is as it was. */
  const link = (href: string): string => {
    const [, path = "", rest = ""] = /^([^?#]*)(.*)$/s.exec(href) ?? [];
    if (!path.startsWith("/") || path.startsWith("//")) return href;
    const ours =
      paths.has(path) ||
      patterns.some(
        ({ before, after }) =>
          path.startsWith(before) &&
          path.endsWith(after) &&
          path.length > before.length + after.length &&
          !path.slice(before.length, path.length - after.length).includes("/"),
      );
    return ours ? `${localPath(language, path)}${rest}` : href;
  };

  const nodes: Document["nodes"] = {};
  for (const [id, node] of Object.entries(doc.nodes)) {
    let next = node;
    if (node.kind === "text") {
      const translated = node.text === undefined ? undefined : text(node.text);
      if (translated !== node.text) next = { ...node, text: translated };
    } else {
      const props: Node["props"] = { ...node.props };
      let changed = false;
      for (const [name, value] of Object.entries(node.props)) {
        if (typeof value !== "string") continue;
        const read =
          name === "href" || name === "action"
            ? link(value)
            : PROPS.includes(name) || node.kind === "component" || node.kind === "code-component"
              ? text(value)
              : value;
        if (read === value) continue;
        props[name] = read;
        changed = true;
      }
      if (changed) next = { ...node, props };
    }
    nodes[id] = next;
  }

  const pages: Document["pages"] = {};
  for (const [id, page] of Object.entries(doc.pages)) {
    const meta: Page["meta"] = { ...page.meta, lang: language, [MAIN_PATH_META]: page.path };
    for (const name of META) if (typeof meta[name] === "string") meta[name] = text(meta[name]);
    // It named the page in the main language.
    delete meta.canonical;
    pages[id] = {
      ...page,
      title: text(page.title),
      // The page for missing addresses is found by its name.
      path: page.path === "/404" ? page.path : localPath(language, page.path),
      meta,
    };
  }

  const components: Document["components"] = {};
  for (const [id, component] of Object.entries(doc.components ?? {}))
    components[id] = {
      ...component,
      props: component.props.map((prop) =>
        prop.type === "text" && typeof prop.default === "string"
          ? { ...prop, default: text(prop.default) }
          : prop,
      ),
    };

  const entries: Document["entries"] = {};
  for (const [id, entry] of Object.entries(doc.entries ?? {})) {
    const fields = getRecord(doc.collections, entry.collectionId)?.fields ?? [];
    const values: Entry["values"] = { ...entry.values };
    for (const { name, type } of fields) {
      const value = getRecord(values, name);
      if (typeof value !== "string" || !TEXT_FIELDS.has(type)) continue;
      const translated = text(value);
      values[name] =
        type === "richtext"
          ? translated.replace(
              /(\]\()(\/[^)\s]*)/g,
              (_all, before: string, href: string) => before + link(href),
            )
          : translated;
    }
    entries[id] = { ...entry, values };
  }
  return { ...doc, nodes, pages, components, entries };
}

/** The document an address belongs to: that of its language, else the site itself. */
export function versionFor(doc: Document, pathname: string): Document {
  const first = /^\/([^/]+)/.exec(pathname)?.[1];
  if (first === undefined) return doc;
  const { others } = siteLanguages(doc);
  if (!others.some(({ code }) => code === first)) return doc;
  // A page somebody made at this very address goes first.
  if (Object.values(doc.pages).some(({ path }) => path === pathname)) return doc;
  return localized(doc, first);
}

/** The site and each of its other languages. */
export const siteVersions = (doc: Document): Document[] => [
  doc,
  ...siteLanguages(doc).others.map(({ code }) => localized(doc, code)),
];

export interface LanguageLink extends Language {
  path: string;
  current: boolean;
}

/** The same page in every language the site has; empty for a site with one. */
export function languageLinks(doc: Document, page: Page, entry?: Entry): LanguageLink[] {
  const { main, others } = siteLanguages(doc);
  if (others.length === 0) return [];
  const own = page.meta[MAIN_PATH_META];
  const design = typeof own === "string" ? own : page.path;
  const lang = typeof own === "string" ? page.meta.lang : main.code;
  const path = design === "/404" ? "/" : entry ? entryPath(design, entry.slug) : design;
  return [main, ...others].map((language) => ({
    ...language,
    path: language === main ? path : localPath(language.code, path),
    current: language.code === lang,
  }));
}
