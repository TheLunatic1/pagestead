import { getRecord, isLeafKind, subtree } from "@pagestead/doc";
import {
  type Component,
  componentIdOfTag,
  type Document,
  emptySite,
  isId,
  type JsonValue,
  type Node,
  type Page,
  SITE_ID,
  type Site as SiteRecord,
  variantSourceId,
} from "@pagestead/schema";
import { writeConfig } from "./config.ts";
import { writeContent } from "./content.ts";
import {
  type Breakpoints,
  classOwners,
  indexBreakpoints,
  indexStyles,
  type StyleIndex,
  writeClassesCss,
  writePageCss,
  writeSubtreeCss,
  writeTokensCss,
} from "./css.ts";
import { buildNodes, readHtml } from "./html-read.ts";
import { META_COMPONENT, META_CSS, META_HEAD, RAW_TEXT } from "./html-shared.ts";
import {
  elementName,
  type Modes,
  newModes,
  type WriteEnv,
  writeHtml,
  writeNode,
  writesOwnTag,
} from "./html-write.ts";
import { writeLanguages } from "./languages.ts";
import {
  CLASSES_FILE,
  CONFIG_FILE,
  componentFiles,
  pageFiles,
  routeToStem,
  TOKENS_FILE,
} from "./paths.ts";
import { compareStrings, derivedId, fileSafe, SourceError, setKey, stableJson } from "./util.ts";

/** site-relative POSIX path -> file text */
export type SiteFiles = Record<string, string>;

export interface PageFiles {
  htmlPath: string;
  html: string;
  cssPath: string;
  css: string;
}

interface Site {
  breakpoints: Breakpoints;
  styles: StyleIndex;
  /** Class name -> the class `.name` and `class="name"` stand for. */
  owners: Map<string, string>;
  record: SiteRecord;
  /** The site's custom CSS that goes below the marker of its own file. */
  classesCss: string | undefined;
  tokensCss: string | undefined;
  /** The custom CSS no CSS file can hold, which stays in the config file. */
  keptCss: SiteRecord["customCss"];
}

/** CSS kept verbatim in a file: any non-empty text that a UTF-8, LF-only file can hold. */
function customCss(value: JsonValue | undefined): string | undefined {
  return typeof value === "string" && value !== "" && fileSafe(value) ? value : undefined;
}

// Documents are immutable, so everything derived from one can be kept while it is alive.
const sites = new WeakMap<Document, Site>();

function siteOf(doc: Document): Site {
  let site = sites.get(doc);
  if (!site) {
    const record = getRecord(doc.site, SITE_ID) ?? emptySite();
    const classesCss = customCss(record.customCss.classes);
    const tokensCss = customCss(record.customCss.tokens);
    const keptCss: SiteRecord["customCss"] = {};
    if (classesCss === undefined && record.customCss.classes !== undefined)
      keptCss.classes = record.customCss.classes;
    if (tokensCss === undefined && record.customCss.tokens !== undefined)
      keptCss.tokens = record.customCss.tokens;
    site = {
      breakpoints: indexBreakpoints(doc.breakpoints),
      styles: indexStyles(doc),
      owners: classOwners(doc.styleSources),
      record,
      classesCss,
      tokensCss,
      keptCss,
    };
    sites.set(doc, site);
  }
  return site;
}

// Text placed directly in these is moved, dropped or read raw by the parser.
const TEXT_HOSTILE = new Set([
  ...RAW_TEXT,
  "table",
  "tbody",
  "thead",
  "tfoot",
  "tr",
  "colgroup",
  "select",
  "optgroup",
]);

const TEXT_ONLY = new Set([...RAW_TEXT, "textarea", "title"]);

interface Problem {
  /** The file did not parse at all (an unterminated comment or script). */
  broken?: true;
  head?: true;
  /** The first node, in document order, that did not come back as it was written. */
  node?: Node;
  propsOnly?: boolean;
  /** The node came back with children it does not have. */
  extra?: boolean;
}

/**
 * Write the page and read it back. HTML parsing has many rules about what may nest in
 * what; rather than restate them, anything that does not survive the trip is rewritten in
 * a more guarded form until the file reads back as exactly this page.
 */
function writeVerified(
  doc: Document,
  site: Site,
  page: Page,
  meta: Record<string, JsonValue>,
  nodes: Node[],
  file: string,
  stylesheets: string[],
): { html: string; modes: Modes } {
  const env = writeEnv(doc, site);
  const modes = newModes();
  // Only the fields of the schema: anything else on a record is not part of the format.
  const known = (n: Node): Node => ({
    id: n.id,
    pageId: n.pageId,
    parentId: n.parentId,
    order: n.order,
    kind: n.kind,
    tag: n.tag,
    text: n.text,
    props: n.props,
    bindings: n.bindings,
    classes: n.classes,
  });
  const want = new Map(nodes.map((n) => [n.id, stableJson(known(n))]));
  const wantPage = stableJson({
    id: page.id,
    title: page.title,
    collectionId: page.collectionId,
    meta,
  });
  const bare = (n: Node) => stableJson({ ...known(n), props: null, bindings: null });

  const check = (html: string): Problem | undefined => {
    let ir: ReturnType<typeof readHtml>;
    try {
      ir = readHtml(file, html);
    } catch (error) {
      if (error instanceof SourceError) return { broken: true };
      throw error;
    }
    const gotPage = { id: ir.id, title: ir.title, collectionId: ir.collectionId, meta: ir.meta };
    if (stableJson(gotPage) !== wantPage) return { head: true };
    const got: Record<string, Node> = {};
    buildNodes(
      ir,
      page.id,
      {
        nodeId: (stated, seed, natural) => {
          if (stated !== undefined && !Object.hasOwn(got, stated)) return stated;
          if (natural !== undefined && isId(natural) && !Object.hasOwn(got, natural))
            return natural;
          return derivedId(seed, (id) => want.has(id) || Object.hasOwn(got, id));
        },
        classId: (name) => site.owners.get(name) ?? "",
        hasClass: () => true,
        componentTag: env.componentTag,
      },
      got,
    );
    for (const node of nodes) {
      const back = got[node.id];
      if (!back) return { node };
      if (stableJson(back) !== want.get(node.id))
        return { node, propsOnly: bare(back) === bare(node) };
    }
    for (const back of Object.values(got)) {
      if (want.has(back.id)) continue;
      let parent = back.parentId === null ? undefined : got[back.parentId];
      while (parent && !want.has(parent.id))
        parent = parent.parentId === null ? undefined : got[parent.parentId];
      return { node: doc.nodes[parent?.id ?? page.rootNodeId], extra: true };
    }
    return undefined;
  };

  const parentName = (n: Node) => {
    const parent = n.parentId === null ? undefined : doc.nodes[n.parentId];
    return parent ? elementName(parent, modes) : "";
  };
  const wrap = (n: Node): boolean => {
    if (n.parentId === null || !writesOwnTag(n, modes)) return false;
    // The same tag under the same kind of parent fails the same way; do them together.
    const under = parentName(n);
    for (const other of nodes)
      if (other.tag === n.tag && writesOwnTag(other, modes) && parentName(other) === under)
        modes.wrapped.add(other.id);
    return true;
  };
  const wrapText = (n: Node): boolean => {
    if (isLeafKind(n.kind) || modes.wrappedText.has(n.id)) return false;
    modes.wrappedText.add(n.id);
    return true;
  };
  const jsonProps = (n: Node): boolean => {
    if (modes.jsonProps.has(n.id)) return false;
    if (Object.keys(n.props).length + Object.keys(n.bindings).length === 0) return false;
    modes.jsonProps.add(n.id);
    return true;
  };

  /** Make one thing more guarded. False when nothing is left to try. */
  const guard = (problem: Problem): boolean => {
    if (problem.broken) {
      // Only two things can swallow the rest of the file: extra head markup, and elements
      // whose content is text to the parser even when it was written as elements.
      if (!modes.safeHead && typeof meta[META_HEAD] === "string") {
        modes.safeHead = true;
        return true;
      }
      const raw = nodes.filter((n) => writesOwnTag(n, modes) && TEXT_ONLY.has(n.tag!));
      for (const n of raw) modes.wrapped.add(n.id);
      if (raw.length > 0) return true;
    }
    if (problem.broken || problem.head || !problem.node) {
      if (modes.safeHead) return false;
      modes.safeHead = true;
      return true;
    }
    const at = problem.node;
    if (problem.propsOnly && jsonProps(at)) return true;

    // Text or a comment that went astray is the fault of the element it sits in.
    const host = problem.extra
      ? at
      : isLeafKind(at.kind) && at.parentId
        ? doc.nodes[at.parentId]
        : undefined;
    if (host) {
      const hostile = TEXT_HOSTILE.has(elementName(host, modes));
      if (hostile ? wrap(host) || wrapText(host) : wrapText(host) || wrap(host)) return true;
    }

    // The node itself, then what contains it, then everything written before it (an
    // element that swallows what follows), then the rest.
    const index = nodes.indexOf(at);
    const order: Node[] = [at];
    for (let up = at.parentId; up !== null; ) {
      const parent: Node | undefined = doc.nodes[up];
      if (!parent) break;
      order.push(parent);
      up = parent.parentId;
    }
    for (let i = index - 1; i >= 0; i--) order.push(nodes[i]!);
    for (let i = index + 1; i < nodes.length; i++) order.push(nodes[i]!);
    for (const n of order) if (wrap(n) || wrapText(n) || jsonProps(n)) return true;
    return false;
  };

  for (;;) {
    const html = writeHtml(env, page, meta, stylesheets, modes);
    const problem = check(html);
    if (!problem) return { html, modes };
    if (!guard(problem))
      throw new Error(`page ${page.id} cannot be written as HTML that reads back unchanged`);
  }
}

function writeEnv(doc: Document, site: Site): WriteEnv & { componentTag(tag: string): boolean } {
  return {
    doc,
    className: (id) => classNameOf(doc, site, id),
    componentTag: (tag) => {
      const id = componentIdOfTag(tag);
      return id !== undefined && Object.hasOwn(doc.components ?? {}, id);
    },
  };
}

function classNameOf(doc: Document, site: Site, id: string): string | undefined {
  const source = doc.styleSources[id];
  return source && site.owners.get(source.name) === id ? source.name : undefined;
}

interface WrittenPage extends PageFiles {
  nodes: Node[];
  modes: Modes;
}

function writePage(doc: Document, site: Site, page: Page): WrittenPage {
  const { htmlPath, cssPath } = pageFiles(page.path);

  // Meta that has a better home than a <meta> tag: this page's CSS file.
  const meta: Record<string, JsonValue> = {};
  let custom: string | undefined;
  for (const [key, value] of Object.entries(page.meta)) {
    if (key === META_CSS && customCss(value) !== undefined) custom = customCss(value);
    else setKey(meta, key, value);
  }

  const nodes = subtree(doc, page.rootNodeId);
  const stem = routeToStem(page.path);
  const up = "../".repeat(stem.split("/").length);
  const cssName = `${stem.slice(stem.lastIndexOf("/") + 1)}.page.css`.replace(/%/g, "%25");
  const stylesheets = [`${up}${TOKENS_FILE}`, `${up}${CLASSES_FILE}`, cssName];
  const { html, modes } = writeVerified(doc, site, page, meta, nodes, htmlPath, stylesheets);

  return {
    htmlPath,
    html,
    cssPath,
    css: writePageCss(
      nodes.map((n) => n.id),
      site.styles,
      site.breakpoints,
      custom,
    ),
    nodes,
    modes,
  };
}

/**
 * A component's two files. The HTML has the form of a page file: the master's frame is
 * its `<body>`, the component's name its title, and its props, variants and slots one
 * JSON value in the head. The CSS holds the rules of the master's nodes, each followed by
 * what the variants change about it.
 */
function writeComponent(doc: Document, site: Site, component: Component): WrittenPage {
  const { htmlPath, cssPath } = componentFiles(component.id);
  const page: Page = {
    id: component.id,
    path: "/",
    title: component.name,
    meta: {},
    rootNodeId: component.rootNodeId,
  };
  const meta: Record<string, JsonValue> = {
    [META_COMPONENT]: {
      props: component.props,
      variants: component.variants,
      slots: component.slots,
    } as unknown as JsonValue,
  };
  const nodes = subtree(doc, component.rootNodeId);
  const stylesheets = [`../${TOKENS_FILE}`, `../${CLASSES_FILE}`, `${component.id}.css`];
  const { html, modes } = writeVerified(doc, site, page, meta, nodes, htmlPath, stylesheets);
  const sources: string[] = [];
  for (const node of nodes) {
    sources.push(node.id);
    for (const variant of component.variants) {
      const sourceId = variantSourceId(node.id, variant.id);
      // An id that is a node's is that node's, whatever it looks like.
      if (!Object.hasOwn(doc.nodes, sourceId)) sources.push(sourceId);
    }
  }
  return {
    htmlPath,
    html,
    cssPath,
    css: writePageCss(sources, site.styles, site.breakpoints, undefined),
    nodes,
    modes,
  };
}

function scopeFiles(doc: Document, site: Site, scopeId: string): WrittenPage | undefined {
  const page = getRecord(doc.pages, scopeId);
  if (page) return writePage(doc, site, page);
  const component = getRecord(doc.components ?? {}, scopeId);
  return component ? writeComponent(doc, site, component) : undefined;
}

export function serializePage(doc: Document, pageId: string): PageFiles {
  const page = Object.hasOwn(doc.pages, pageId) ? doc.pages[pageId] : undefined;
  if (!page) throw new Error(`page ${pageId} does not exist`);
  const { htmlPath, html, cssPath, css } = writePage(doc, siteOf(doc), page);
  return { htmlPath, html, cssPath, css };
}

/**
 * One node and everything inside it, in the form the site's files use: the markup exactly
 * as its page file has it (from the node's own line, indented from zero), and one sheet
 * with the rules of the classes used inside it followed by the nodes' own rules. For
 * showing part of a page to a person or an agent; it is not a file of the site.
 */
export function serializeSubtree(doc: Document, nodeId: string): { html: string; css: string } {
  const node = Object.hasOwn(doc.nodes, nodeId) ? doc.nodes[nodeId] : undefined;
  if (!node) throw new Error(`node ${nodeId} does not exist`);
  const site = siteOf(doc);
  // The page decides how guarded each node must be written; a part of it follows suit.
  const written = scopeFiles(doc, site, node.pageId);
  if (!written) throw new Error(`page ${node.pageId} does not exist`);
  const { modes } = written;
  const nodes = subtree(doc, node.id);
  const classIds = new Set<string>();
  for (const inside of nodes)
    for (const id of inside.classes) if (Object.hasOwn(doc.styleSources, id)) classIds.add(id);
  return {
    html: writeNode(writeEnv(doc, site), node, modes),
    css: writeSubtreeCss(
      doc,
      nodes.map((n) => n.id),
      classIds,
      site.styles,
      site.breakpoints,
    ),
  };
}

/** Every file of the site. The document must be valid (`validate(doc)` has no issues). */
export function serializeSite(doc: Document): SiteFiles {
  const site = siteOf(doc);
  const files: SiteFiles = {
    [CONFIG_FILE]: writeConfig(doc, site.record, site.keptCss),
    [TOKENS_FILE]: writeTokensCss(doc, site.tokensCss),
    [CLASSES_FILE]: writeClassesCss(doc, site.styles, site.breakpoints, site.classesCss),
  };
  Object.assign(files, writeLanguages(site.record.settings).files);
  const pages = Object.values(doc.pages).sort((a, b) => compareStrings(a.path, b.path));
  for (const page of pages) {
    const { htmlPath, html, cssPath, css } = serializePage(doc, page.id);
    files[htmlPath] = html;
    files[cssPath] = css;
  }
  const components = Object.values(doc.components ?? {}).sort((a, b) => compareStrings(a.id, b.id));
  for (const component of components) {
    const { htmlPath, html, cssPath, css } = writeComponent(doc, site, component);
    files[htmlPath] = html;
    files[cssPath] = css;
  }
  Object.assign(files, writeContent(doc));
  return files;
}
