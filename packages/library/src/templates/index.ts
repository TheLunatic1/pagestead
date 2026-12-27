import {
  type CommandRegistry,
  createRegistry,
  type ExecuteOptions,
  type NodeInput,
} from "@pagestead/commands";
import { type Document, emptyDocument, type JsonValue } from "@pagestead/schema";
import { getStarterComponent, starterSteps } from "../components.ts";
import { getLibraryItem, libraryNode } from "../index.ts";
import { type TokenName, token } from "../tokens.ts";
import { withButtonInstances } from "./buttons.ts";
import { TEMPLATE_LIST } from "./list.ts";
import { PICTURES, type PictureName, pictureFile } from "./pictures.ts";

/**
 * A starter site: pages put together from the built-in sections, with its own words and
 * its own theme. A template is data; `buildTemplate` turns it into a document with the
 * same commands a person would use, so what it makes is an ordinary site.
 */
export interface Template {
  id: string;
  name: string;
  description: string;
  /** The theme preset the site starts from (`theme.applyPreset`). Default: the neutral one. */
  preset?: string;
  /**
   * Token values that differ from the preset: one value, or the light and the dark one.
   * Only tokens the library reads, so a template cannot depend on a name nothing prints.
   */
  theme: Partial<Record<TokenName, string | readonly [light: string, dark: string]>>;
  /** The site's name where the built-in copy says "Acme", in every section. */
  brand?: string;
  /**
   * Words replaced in every section, built-in copy on the left: for what repeats across
   * pages, such as the links of the header and the footer. Each must match somewhere.
   */
  words?: Record<string, string>;
  /** Where links go in every section, by their words. A section's own `links` win. */
  links?: Record<string, string>;
  pages: TemplatePage[];
}

export interface TemplatePage {
  path: string;
  title: string;
  description: string;
  /** What the pictures of the sections show, in the order they are on the page. */
  pictures?: PictureName[];
  sections: TemplateSection[];
}

export interface TemplateSection {
  /** Id of a built-in library item. */
  item: string;
  /**
   * The section's words, replaced: the built-in copy on the left, this site's on the
   * right. It applies to text and to the attributes people read (alt text, labels,
   * placeholders). A key ending in "…" names a passage by its opening words. Every entry
   * must match something, so a template cannot fall out of step with its section.
   */
  text?: Record<string, string>;
  /** Where links go, by the words of the link as they are after `text`. */
  links?: Record<string, string>;
  /**
   * The section opens a page that has no hero: its heading becomes the page's `h1` and
   * the ones under it move up a level. Sizes are set by styles, so it looks the same.
   */
  lead?: boolean;
}

export interface TemplateBuild {
  doc: Document;
  /** The pages in the template's order. */
  pages: { path: string; pageId: string }[];
}

export const TEMPLATES: readonly Template[] = TEMPLATE_LIST;

export function getTemplate(id: string): Template | undefined {
  return TEMPLATES.find((template) => template.id === id);
}

/** Ends a `text` key that names a long passage by how it opens. */
const OPENING = "…";

/** Attributes whose value is words for a person, which a template may therefore rewrite. */
const WORD_PROPS = ["alt", "aria-label", "placeholder", "title"];

function rewrite(
  node: NodeInput,
  text: Record<string, string>,
  links: Record<string, string>,
  used: Set<string>,
): NodeInput {
  const swap = (value: string): string => {
    if (Object.hasOwn(text, value)) {
      used.add(value);
      return text[value] as string;
    }
    for (const key of Object.keys(text)) {
      if (!key.endsWith(OPENING) || !value.startsWith(key.slice(0, -OPENING.length))) continue;
      used.add(key);
      return text[key] as string;
    }
    return value;
  };
  const out: NodeInput = { ...node };
  if (node.text !== undefined) out.text = swap(node.text);
  if (node.children) out.children = node.children.map((child) => rewrite(child, text, links, used));
  if (node.props) {
    const props: Record<string, JsonValue> = { ...node.props };
    for (const key of WORD_PROPS) {
      const value = props[key];
      if (typeof value === "string") props[key] = swap(value);
    }
    if (node.tag === "a") {
      const label = wordsOf(out).trim();
      if (Object.hasOwn(links, label)) {
        used.add(`link:${label}`);
        props.href = links[label] as string;
      }
    }
    out.props = props;
  }
  return out;
}

/** The same tree with every piece of text and every readable attribute passed through `swap`. */
function mapWords(node: NodeInput, swap: (value: string) => string): NodeInput {
  const out: NodeInput = { ...node };
  if (node.text !== undefined) out.text = swap(node.text);
  if (node.children) out.children = node.children.map((child) => mapWords(child, swap));
  if (node.props) {
    const props: Record<string, JsonValue> = { ...node.props };
    for (const key of WORD_PROPS) {
      const value = props[key];
      if (typeof value === "string") props[key] = swap(value);
    }
    out.props = props;
  }
  return out;
}

const BUILT_IN_BRAND = /\bAcme\b/g;
const BUILT_IN_HANDLE = /\bacme\b/g;

/** What a template says for the whole site, and a note of which of its words were used. */
export interface SiteWords {
  brand?: string;
  words?: Record<string, string>;
  links?: Record<string, string>;
  used?: Set<string>;
}

function wordsOf(node: NodeInput): string {
  return `${node.text ?? ""}${(node.children ?? []).map(wordsOf).join("")}`;
}

/** The node of one template section: the library item with this site's words and links. */
export function templateSectionNode(
  section: TemplateSection,
  doc: Document,
  suffix: string,
  site: SiteWords = {},
): NodeInput {
  const item = getLibraryItem(section.item);
  if (!item) throw new Error(`template section "${section.item}" is not a library item`);
  const text = section.text ?? {};
  const links = section.links ?? {};
  const used = new Set<string>();
  // The site's words first, so a section's own overrides are written in the site's terms.
  const words = site.words ?? {};
  const named = mapWords(libraryNode(item, doc, suffix), (value) => {
    let next = value;
    if (Object.hasOwn(words, next)) {
      site.used?.add(next);
      next = words[next] as string;
    }
    if (!site.brand) return next;
    // Lower case is the name as a command or a handle, which has no spaces.
    const handle = site.brand.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    return next.replace(BUILT_IN_BRAND, site.brand).replace(BUILT_IN_HANDLE, handle);
  });
  const siteLinks = Object.fromEntries(
    Object.entries(site.links ?? {}).filter(([label]) => !Object.hasOwn(links, label)),
  );
  const node = rewrite(named, text, { ...siteLinks, ...links }, used);
  const unused = [
    ...Object.keys(text).filter((key) => !used.has(key)),
    ...Object.keys(links)
      .filter((key) => !used.has(`link:${key}`))
      .map((key) => `link "${key}"`),
  ];
  if (unused.length > 0)
    throw new Error(
      `template section "${section.item}" has nothing that reads: ${unused.join(" | ")}`,
    );
  return section.lead ? promoted(node, section.item) : node;
}

/** The section with every heading one level up, so its `h2` leads the page as the `h1`. */
function promoted(node: NodeInput, item: string): NodeInput {
  let leads = 0;
  const walk = (current: NodeInput): NodeInput => {
    const level = /^h([1-6])$/.exec(current.tag ?? "")?.[1];
    if (level === "1") throw new Error(`template section "${item}" already has an h1`);
    if (level === "2") leads++;
    const out = level ? { ...current, tag: `h${Number(level) - 1}` } : current;
    return out.children ? { ...out, children: out.children.map(walk) } : out;
  };
  const out = walk(node);
  if (leads !== 1)
    throw new Error(`template section "${item}" needs exactly one h2 to lead a page, has ${leads}`);
  return out;
}

export interface BuildOptions {
  /** The site's name. Default: the template's. */
  name?: string;
  registry?: CommandRegistry;
  /**
   * Put before every node and page id. For drawing several templates in one document
   * (the "New site" previews), where the same ids would share each other's styles.
   */
  idPrefix?: string;
  /** Where the pictures are, with a slash at the end. Default: the site's uploads. */
  pictureBase?: string;
}

/** The next pictures of the page in place of the drawn stand-ins, for as long as there are any. */
function withPictures(node: NodeInput, pictures: PictureName[], base: string): NodeInput {
  if (node.tag === "img") {
    const name = pictures.shift();
    if (!name) return node;
    return {
      ...node,
      props: { ...node.props, src: `${base}${pictureFile(name)}`, alt: PICTURES[name] },
    };
  }
  if (!node.children) return node;
  return { ...node, children: node.children.map((child) => withPictures(child, pictures, base)) };
}

/**
 * The document of a new site made from `template`. Ids are counted, not drawn, so the
 * same template always gives the same document and the same files.
 */
export function buildTemplate(template: Template, options: BuildOptions = {}): TemplateBuild {
  const registry = options.registry ?? createRegistry();
  let doc = emptyDocument();
  let count = 0;
  const prefix = options.idPrefix ?? "";
  const context = (): ExecuteOptions => ({
    doc,
    actor: { kind: "system", id: "template" },
    permissions: "*",
    newId: () => `${prefix}t${(count++).toString(36)}`,
  });
  const run = (name: string, input: unknown): JsonValue | undefined => {
    const done = registry.execute(name, input, context());
    doc = done.doc;
    return done.result;
  };

  run("site.update", { name: options.name ?? template.name, set: { template: template.id } });
  // The whole token set first, so the Theme panel of a new site has every token to edit.
  run("theme.applyPreset", { preset: template.preset ?? "default" });
  for (const [name, value] of Object.entries(template.theme)) {
    const made = Object.values(doc.tokens).find((entry) => entry.name === name);
    if (!made) throw new Error(`template "${template.id}" sets a token no preset has: ${name}`);
    const [light, dark] = typeof value === "string" ? [value, undefined] : value;
    run("token.update", { id: made.id, value: light, ...(dark ? { modes: { dark } } : {}) });
  }
  const site: SiteWords = {
    words: template.words,
    links: template.links,
    used: new Set(),
    // A site made under another name still reads as that site, not as the template.
    brand: template.brand,
  };

  const button = getStarterComponent("button")!;
  const pages: TemplateBuild["pages"] = [];
  let copies = 0;
  for (const page of template.pages) {
    const made = run("page.create", { path: page.path, title: page.title }) as {
      pageId: string;
      rootNodeId: string;
    };
    pages.push({ path: page.path, pageId: made.pageId });
    run("page.update", { id: made.pageId, meta: { description: page.description } });
    run("style.set", {
      sourceId: made.rootNodeId,
      declarations: {
        margin: "0",
        "background-color": token("color-bg"),
        color: token("color-text"),
        "font-family": token("font-body"),
      },
    });
    if (!Object.hasOwn(doc.components, button.id)) {
      // Placing a component for the first time makes it; the copy that leaves is not needed.
      const { steps, instance } = starterSteps(button, doc, { parentId: made.rootNodeId });
      const done = registry.executeBatch(steps, context());
      doc = done.doc;
      const results = done.result as Record<string, string>[];
      run("node.remove", { id: results[instance.step]?.[instance.key] });
    }
    const pictures = [...(page.pictures ?? [])];
    for (const section of page.sections) {
      const suffix = `${prefix}s${(copies++).toString(36)}`;
      run("node.insert", {
        parentId: made.rootNodeId,
        node: withPictures(
          withButtonInstances(templateSectionNode(section, doc, suffix, site), doc),
          pictures,
          options.pictureBase ?? "/uploads/",
        ),
      });
    }
    if (page.pictures && pictures.length > 0)
      throw new Error(`template "${template.id}" has more pictures than ${page.path} shows`);
  }
  const unused = Object.keys(template.words ?? {}).filter((key) => !site.used?.has(key));
  if (unused.length > 0)
    throw new Error(`template "${template.id}" has words nothing reads: ${unused.join(" | ")}`);
  return { doc, pages };
}
