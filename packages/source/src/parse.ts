import {
  Component,
  componentIdOfTag,
  type Document,
  FORMAT_VERSION,
  isId,
  type Node,
  type Page,
  SITE_ID,
  type Site,
  type StyleDecl,
} from "@pagestead/schema";
import { readConfig } from "./config.ts";
import { readContent } from "./content.ts";
import { indexBreakpoints, readClassesCss, readPageCss, readTokensCss } from "./css.ts";
import { buildNodes, type IrPage, readHtml, statedIds } from "./html-read.ts";
import { META_COMPONENT, META_CSS } from "./html-shared.ts";
import { readLanguage } from "./languages.ts";
import {
  CLASSES_FILE,
  COMPONENT_DIR,
  COMPONENT_HTML_SUFFIX,
  CONFIG_FILE,
  CSS_SUFFIX,
  componentFileId,
  componentFiles,
  HTML_SUFFIX,
  languageOf,
  PAGE_DIR,
  stemToRoute,
  TOKENS_FILE,
} from "./paths.ts";
import type { SiteFiles } from "./serialize.ts";
import {
  conflictMarkerLine,
  derivedId,
  isMap,
  normalizeNewlines,
  SourceError,
  setKey,
} from "./util.ts";

function pageSlug(route: string): string {
  if (route === "/") return "index";
  return route
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

/**
 * Read a site. Files written by hand need no ids: missing ones are derived from where the
 * thing sits, so the same files always give the same document.
 */
export function parseSite(input: SiteFiles): Document {
  const files = new Map<string, string>();
  for (const [path, text] of Object.entries(input)) files.set(path, normalizeNewlines(text));

  // A file Git left half merged holds both versions and its markers. Read as content,
  // those would become part of the page and be written back; it is not a site file yet.
  for (const file of [...files.keys()].sort()) {
    const line = conflictMarkerLine(files.get(file)!);
    if (line !== undefined)
      throw new SourceError(
        file,
        line,
        "the file holds Git conflict markers (<<<<<<<, =======, >>>>>>>) from a merge that was " +
          "not finished. Abort the merge (git merge --abort), or keep the lines you want and " +
          "delete the marker lines",
      );
  }

  const config = readConfig(CONFIG_FILE, files.get(CONFIG_FILE));
  for (const [file, text] of files) {
    const language = languageOf(file);
    if (language !== undefined)
      config.settings = { ...config.settings, ...readLanguage(file, language, text) };
  }
  const breakpoints = indexBreakpoints(config.breakpoints);
  const tokens = readTokensCss(TOKENS_FILE, files.get(TOKENS_FILE) ?? "");

  interface Source {
    file: string;
    cssFile: string;
    path: string;
    ir: IrPage;
  }
  const sources: Source[] = [];
  const routes = new Map<string, string>();
  for (const file of [...files.keys()].sort()) {
    if (!file.startsWith(PAGE_DIR) || !file.endsWith(HTML_SUFFIX)) continue;
    const stem = file.slice(PAGE_DIR.length, -HTML_SUFFIX.length);
    const path = stemToRoute(stem);
    const other = routes.get(path);
    if (other !== undefined)
      throw new SourceError(file, 1, `the route ${path} is already defined by ${other}`);
    routes.set(path, file);
    sources.push({
      file,
      cssFile: `${PAGE_DIR}${stem}${CSS_SUFFIX}`,
      path,
      ir: readHtml(file, files.get(file)!),
    });
  }

  // A component is its two files, named after its id.
  interface MasterSource {
    id: string;
    file: string;
    ir: IrPage;
  }
  const masters: MasterSource[] = [];
  for (const file of [...files.keys()].sort()) {
    if (!file.startsWith(COMPONENT_DIR) || !file.endsWith(COMPONENT_HTML_SUFFIX)) continue;
    const id = componentFileId(file);
    if (id === undefined)
      throw new SourceError(
        file,
        1,
        "a component file is named after its id: a lowercase letter, then up to 29 lowercase letters, digits or hyphens",
      );
    masters.push({ id, file, ir: readHtml(file, files.get(file)!) });
  }
  const componentIds = new Set(masters.map((master) => master.id));
  const componentTag = (tag: string) => {
    const id = componentIdOfTag(tag);
    return id !== undefined && componentIds.has(id);
  };

  // Stated ids are set aside first, so a derived id never takes one that a later page uses.
  const statedNodes = new Set<string>();
  const statedPages = new Set<string>(componentIds);
  for (const { ir } of masters) for (const id of statedIds(ir.root)) statedNodes.add(id);
  for (const { ir } of sources) {
    if (ir.id !== undefined) statedPages.add(ir.id);
    for (const id of statedIds(ir.root)) statedNodes.add(id);
  }

  const pages: Record<string, Page> = {};
  const nodes: Record<string, Node> = {};
  const styles: Record<string, StyleDecl> = {};
  // A node and a class never share an id (a style's source would be ambiguous). A class
  // named in passing (`.btn { }`, `class="btn"`) would take its name as its id, so it
  // steps aside for a node that has that id; one with a stated id keeps it, and then it
  // is the node that gets another.
  const classes = readClassesCss(
    CLASSES_FILE,
    files.get(CLASSES_FILE) ?? "",
    breakpoints,
    (id) => statedNodes.has(id) || Object.hasOwn(nodes, id),
  );
  const isClass = (id: string) => Object.hasOwn(classes.sources, id);
  const takenPage = (id: string) => Object.hasOwn(pages, id) || statedPages.has(id);
  const takenNode = (id: string) => Object.hasOwn(nodes, id) || statedNodes.has(id) || isClass(id);

  const components: Document["components"] = {};
  for (const { id, file, ir } of masters) {
    const renamed = new Map<string, string>();
    const rootNodeId = buildNodes(
      ir,
      id,
      {
        nodeId(stated, seed, natural) {
          if (stated !== undefined && !Object.hasOwn(nodes, stated) && !isClass(stated))
            return stated;
          const derived =
            natural !== undefined && isId(natural) && !takenNode(natural)
              ? natural
              : derivedId(seed, takenNode);
          if (stated !== undefined && !renamed.has(stated)) renamed.set(stated, derived);
          return derived;
        },
        classId: classes.classId,
        hasClass: (classId) => isClass(classId) && classes.sources[classId]!.kind === "class",
        componentTag,
      },
      nodes,
    );
    const parts = ir.meta[META_COMPONENT];
    const record = Component.safeParse({
      id,
      name: ir.title === "" ? id : ir.title,
      rootNodeId,
      props: [],
      variants: [],
      slots: [],
      ...(isMap(parts) ? parts : {}),
    });
    if (!record.success) {
      const issue = record.error.issues[0];
      throw new SourceError(
        file,
        1,
        `the component's ${META_COMPONENT} value is not valid: ${issue?.path.join(".") ?? ""} ${issue?.message ?? ""}`.trim(),
      );
    }
    const component = record.data;
    // A slot names its element by id; one that had to give way is followed.
    for (const slot of component.slots) slot.nodeId = renamed.get(slot.nodeId) ?? slot.nodeId;
    components[id] = component;

    const { cssPath } = componentFiles(id);
    const css = files.get(cssPath);
    if (css === undefined) continue;
    const variantIds = new Set(component.variants.map((variant) => variant.id));
    const inMaster = (nodeId: string) =>
      Object.hasOwn(nodes, nodeId) && nodes[nodeId]!.pageId === id;
    // `[data-n="<node>.<variant>"]` is that node in that variant, unless a node has the id.
    const hasSource = (sourceId: string): boolean => {
      if (Object.hasOwn(nodes, sourceId)) return inMaster(sourceId);
      const dot = sourceId.lastIndexOf(".");
      return dot > 0 && variantIds.has(sourceId.slice(dot + 1)) && inMaster(sourceId.slice(0, dot));
    };
    const sheet = readPageCss(cssPath, css, breakpoints, hasSource, (stated) => {
      const whole = renamed.get(stated);
      if (whole !== undefined) return whole;
      const dot = stated.lastIndexOf(".");
      const node = dot > 0 ? renamed.get(stated.slice(0, dot)) : undefined;
      return node === undefined ? undefined : node + stated.slice(dot);
    });
    if (sheet.custom !== "")
      throw new SourceError(
        cssPath,
        1,
        "a component's CSS file holds only the rules of its own elements; put other CSS in styles/classes.css",
      );
    for (const decl of sheet.decls) styles[decl.id] = decl;
  }

  for (const { cssFile, path, ir } of sources) {
    let id = ir.id;
    // A copied file keeps its ids; the first page in path order keeps them, the copy gets new ones.
    if (id === undefined || Object.hasOwn(pages, id) || componentIds.has(id)) {
      const slug = pageSlug(path);
      id = isId(slug) && !takenPage(slug) ? slug : derivedId(`page|${path}`, takenPage);
    }
    // Stated ids that went to a class instead: this page's CSS still means the node.
    const renamed = new Map<string, string>();
    const rootNodeId = buildNodes(
      ir,
      id,
      {
        nodeId(stated, seed, natural) {
          if (stated !== undefined && !Object.hasOwn(nodes, stated) && !isClass(stated))
            return stated;
          const derived =
            natural !== undefined && isId(natural) && !takenNode(natural)
              ? natural
              : derivedId(seed, takenNode);
          if (stated !== undefined && isClass(stated) && !renamed.has(stated))
            renamed.set(stated, derived);
          return derived;
        },
        classId: classes.classId,
        hasClass: (id) => isClass(id) && classes.sources[id]!.kind === "class",
        componentTag,
      },
      nodes,
    );
    const page: Page = { id, path, title: ir.title, meta: ir.meta, rootNodeId };
    if (ir.collectionId !== undefined) page.collectionId = ir.collectionId;

    const css = files.get(cssFile);
    if (css !== undefined) {
      const onPage = (nodeId: string) =>
        Object.hasOwn(nodes, nodeId) && nodes[nodeId]!.pageId === id;
      const sheet = readPageCss(cssFile, css, breakpoints, onPage, (stated) => renamed.get(stated));
      for (const decl of sheet.decls) styles[decl.id] = decl;
      if (sheet.custom !== "") setKey(page.meta, META_CSS, sheet.custom);
    }
    pages[id] = page;
  }
  for (const decl of classes.decls) styles[decl.id] = decl;

  // Custom CSS lives in its own file when that file can hold it; the config file keeps
  // the rest (an empty string, text with a carriage return).
  const customCss: Site["customCss"] = {};
  const tokensCss = tokens.custom !== "" ? tokens.custom : config.customCss.tokens;
  const classesCss = classes.custom !== "" ? classes.custom : config.customCss.classes;
  if (tokensCss !== undefined) customCss.tokens = tokensCss;
  if (classesCss !== undefined) customCss.classes = classesCss;

  return {
    version: FORMAT_VERSION,
    site: {
      [SITE_ID]: {
        id: SITE_ID,
        name: config.name,
        settings: config.settings,
        customCss,
        config: config.extra,
      },
    },
    pages,
    nodes,
    styleSources: classes.sources,
    styles,
    breakpoints: config.breakpoints,
    tokens: tokens.tokens,
    components,
    ...readContent(files),
  };
}
