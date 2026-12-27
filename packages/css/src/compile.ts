import { componentOrder, masterOf, siteMedia, UPLOADS_URL, variantSource } from "@pagestead/doc";
import {
  BASE_BREAKPOINT,
  type Breakpoint,
  type Document,
  type StyleDecl,
  type StyleSource,
  variantSourceId,
} from "@pagestead/schema";
import { compileCustom } from "./custom.ts";
import {
  DARK_MODE,
  darkModeOf,
  explicitClassOrder,
  FONT_URL_BASE,
  type FontFace,
  LIGHT_MODE,
  siteFonts,
} from "./design.ts";
import { compileMotion } from "./motion.ts";
import { type CssMode, componentSelector, nodeSelector } from "./selector.ts";
import { escapeIdent, escapeString, isValidState, safeProperty, safeValue } from "./value.ts";

/**
 * Cascade model
 * -------------
 * The sheet is: the site's font faces and tokens, the site's custom CSS for tokens, every
 * tag source (base element styles), every class source, the site's custom CSS for classes, every local (per-node) source, then the page's own
 * custom CSS. Each source is printed whole: its base rules, then one @media block per
 * breakpoint. Custom CSS is printed as written (see custom.ts).
 *
 * Precedence therefore comes from source order alone, using plain selectors of equal
 * weight: `.name` for a class, and one attribute (`[data-n="id"]`, canvas) or one
 * class (`.n\:id`, publish) for a local style. Both are (0,1,0), so a local style
 * always beats a class, a later class beats an earlier one, and canvas and publish
 * resolve identically. A tag source is a bare type selector (`h1`), weight (0,0,1), so
 * any class and any local style beats it wherever it is printed.
 *
 * Why not `@layer`: layered rules lose to every unlayered rule, so pasted embed CSS
 * or a component's own stylesheet would override the whole design; and a layer wins
 * regardless of specificity, which would silence a class's `:hover` as soon as the
 * same property is set locally. Source order keeps ordinary CSS behaviour.
 *
 * Why per source instead of one sheet-wide @media block per breakpoint: the canvas
 * patches one <style> per source (`compileSource`). Printing the full sheet as the
 * same per-source text in the same order means a patched canvas and a full build are
 * the same cascade by construction.
 */

export interface CssOptions {
  /** canvas: selectors use [data-n="id"]. publish: no data-n in output; a short generated class. */
  mode: CssMode;
  /** Only this page's local styles and custom CSS (classes and tokens are always included). */
  pageId?: string;
  /** Applies to the generated rules. Custom CSS is never rewritten for size. */
  minify?: boolean;
  /** Trusted rules to put before everything else, such as the renderer's own. */
  preamble?: string;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

interface OrderedBreakpoint {
  id: string;
  /** null: no media query (the base breakpoint). */
  min: number | null;
  max: number | null;
}

/**
 * Cascade-correct breakpoint order: unconditional first, then max-width queries from
 * widest to narrowest (a narrower one must override a wider one), then min-width from
 * narrowest to widest, then ranges, which are the most specific.
 */
function orderBreakpoints(doc: Document): OrderedBreakpoint[] {
  const group = (bp: Breakpoint): number => {
    if (bp.minWidth === undefined && bp.maxWidth === undefined) return 0;
    if (bp.minWidth === undefined) return 1;
    if (bp.maxWidth === undefined) return 2;
    return 3;
  };
  return Object.values(doc.breakpoints)
    .sort((a, b) => {
      const ga = group(a);
      const gb = group(b);
      if (ga !== gb) return ga - gb;
      if (ga === 0 && a.id !== b.id) {
        if (a.id === BASE_BREAKPOINT) return -1;
        if (b.id === BASE_BREAKPOINT) return 1;
      }
      if (ga === 1 && a.maxWidth !== b.maxWidth) return b.maxWidth! - a.maxWidth!;
      if (ga >= 2 && a.minWidth !== b.minWidth) return a.minWidth! - b.minWidth!;
      if (ga === 3 && a.maxWidth !== b.maxWidth) return b.maxWidth! - a.maxWidth!;
      return compareText(a.id, b.id);
    })
    .map((bp) => ({ id: bp.id, min: bp.minWidth ?? null, max: bp.maxWidth ?? null }));
}

function mediaQuery(bp: OrderedBreakpoint, minify: boolean): string | null {
  const sep = minify ? ":" : ": ";
  const parts: string[] = [];
  if (bp.min !== null) parts.push(`(min-width${sep}${Number(bp.min)}px)`);
  if (bp.max !== null) parts.push(`(max-width${sep}${Number(bp.max)}px)`);
  return parts.length > 0 ? parts.join(" and ") : null;
}

/**
 * Shorthands whose longhands do not share their prefix. Declarations are sorted by
 * name for reproducible output, and a plain sort already puts `margin` before
 * `margin-top`; these few would otherwise land after the longhands they reset.
 */
const EARLY_SHORTHANDS = new Set([
  "all",
  "inset",
  "gap",
  "place-items",
  "place-content",
  "place-self",
  "columns",
  "flex-flow",
]);

function propertyRank(property: string): number {
  if (property === "all") return 0;
  return EARLY_SHORTHANDS.has(property) ? 1 : 2;
}

function compareDecl(a: StyleDecl, b: StyleDecl): number {
  return (
    propertyRank(a.property) - propertyRank(b.property) ||
    compareText(a.property, b.property) ||
    compareText(a.id, b.id)
  );
}

/** Link states in the order that makes them override each other the usual way (LVHFA). */
const STATE_ORDER = [
  ":link",
  ":visited",
  ":hover",
  ":focus-within",
  ":focus",
  ":focus-visible",
  ":active",
  ":disabled",
];

function compareState(a: string, b: string): number {
  if (a === b) return 0;
  if (a === "") return -1;
  if (b === "") return 1;
  const ra = STATE_ORDER.indexOf(a);
  const rb = STATE_ORDER.indexOf(b);
  if (ra !== rb) return (ra < 0 ? STATE_ORDER.length : ra) - (rb < 0 ? STATE_ORDER.length : rb);
  return compareText(a, b);
}

/** sourceId -> breakpointId -> state -> declarations. */
type StyleIndex = Map<string, Map<string, Map<string, StyleDecl[]>>>;
const indexCache = new WeakMap<Document["styles"], StyleIndex>();

function styleIndex(doc: Document): StyleIndex {
  const hit = indexCache.get(doc.styles);
  if (hit) return hit;
  const index: StyleIndex = new Map();
  for (const decl of Object.values(doc.styles)) {
    let byBreakpoint = index.get(decl.sourceId);
    if (!byBreakpoint) {
      byBreakpoint = new Map();
      index.set(decl.sourceId, byBreakpoint);
    }
    let byState = byBreakpoint.get(decl.breakpointId);
    if (!byState) {
      byState = new Map();
      byBreakpoint.set(decl.breakpointId, byState);
    }
    const list = byState.get(decl.state);
    if (list) list.push(decl);
    else byState.set(decl.state, [decl]);
  }
  indexCache.set(doc.styles, index);
  return index;
}

function printRule(
  selector: string,
  decls: readonly [property: string, value: string][],
  depth: number,
  minify: boolean,
): string {
  if (minify) return `${selector}{${decls.map(([p, v]) => `${p}:${v}`).join(";")}}`;
  const pad = "  ".repeat(depth);
  const body = decls.map(([p, v]) => `${pad}  ${p}: ${v};\n`).join("");
  return `${pad}${selector} {\n${body}${pad}}\n`;
}

function sourceSelector(doc: Document, sourceId: string, mode: CssMode): string | null {
  const source = doc.styleSources[sourceId];
  if (source)
    return source.kind === "tag" ? escapeIdent(source.name) : `.${escapeIdent(source.name)}`;
  const node = doc.nodes[sourceId];
  if (node)
    return (masterOf(doc, node) ? componentSelector : nodeSelector)(sourceId, mode).selector;
  return variantSource(doc, sourceId) ? componentSelector(sourceId, mode).selector : null;
}

/** Properties that move an element without the page around it moving. */
const MOVES: ReadonlySet<string> = new Set(["translate", "scale", "rotate", "transform"]);
/** States the mouse alone brings about; `:checked` and the like are how a thing looks. */
const POINTER_STATE = /:(hover|active)\b/;

function printSource(
  doc: Document,
  breakpoints: readonly OrderedBreakpoint[],
  sourceId: string,
  mode: CssMode,
  minify: boolean,
): string {
  const selector = sourceSelector(doc, sourceId, mode);
  const byBreakpoint = styleIndex(doc).get(sourceId);
  if (selector === null || !byBreakpoint) return "";
  let out = "";
  for (const bp of breakpoints) {
    const byState = byBreakpoint.get(bp.id);
    if (!byState) continue;
    const query = mediaQuery(bp, minify);
    let rules = "";
    for (const state of [...byState.keys()].sort(compareState)) {
      // A state that is not a plain pseudo suffix could select something else entirely.
      if (!isValidState(state)) continue;
      const decls = [...byState.get(state)!]
        // An element that moves away from the mouse cannot be placed with it: on the canvas such
        // an effect shows while its state is being designed, not whenever the pointer passes.
        .filter((d) => mode === "publish" || !POINTER_STATE.test(state) || !MOVES.has(d.property))
        .sort(compareDecl)
        .map((d): [string, string] => [
          safeProperty(d.property),
          safeValue(d.value, d.property.startsWith("--")),
        ]);
      rules += printRule(selector + state, decls, query === null ? 0 : 1, minify);
    }
    if (rules === "") continue;
    if (query === null) out += rules;
    else out += minify ? `@media ${query}{${rules}}` : `@media ${query} {\n${rules}}\n`;
  }
  return out;
}

function fontFace(family: string, face: FontFace, minify: boolean): string {
  const decls: [string, string][] = [
    ["font-family", `"${escapeString(family)}"`],
    ["font-style", face.style],
    ["font-weight", face.weight],
  ];
  const width = face.axes?.find((axis) => axis.tag === "wdth");
  if (width && width.min > 0 && width.max >= width.min)
    decls.push(["font-stretch", `${Number(width.min)}% ${Number(width.max)}%`]);
  decls.push(
    ["font-display", "swap"],
    ["src", `url("${FONT_URL_BASE}${escapeString(face.file)}") format("${face.format}")`],
  );
  return printRule("@font-face", decls, 0, minify);
}

/** One `@font-face` per file of the site's self-hosted fonts. The files are in `public/fonts`. */
export function compileFonts(doc: Document, minify = false): string {
  let out = "";
  for (const font of siteFonts(doc))
    for (const face of font.faces) out += fontFace(font.family, face, minify);
  return out;
}

/**
 * The point of an image that stays in view when it is cropped. Follows the image to every
 * place it is used, and weighs nothing (`:where`), so any `object-position` goes before it.
 */
function compileFocus(doc: Document, minify: boolean): string {
  let out = "";
  for (const [name, { focus }] of siteMedia(doc))
    if (focus)
      out += printRule(
        `:where(img[src="${UPLOADS_URL}${name}"])`,
        [["object-position", `${focus[0]}% ${focus[1]}%`]],
        0,
        minify,
      );
  return out;
}

/**
 * The token sheet: the site's font faces, then CSS variables on `:root`, then one block
 * per token mode.
 *
 * Modes. A token's own value is the light one. `[data-theme="<mode>"]` on any element
 * switches that element and what is inside it to a mode. The `dark` mode is also what a
 * visitor whose system asks for dark gets, unless the page names a theme itself
 * (`:root:not([data-theme])`) or the site turned that off. So that a part of a page can
 * be kept light on a dark page, `[data-theme="light"]` restates the light value of every
 * token that has a dark one.
 */
export function compileTokens(doc: Document, minify = false): string {
  const fonts = compileFonts(doc, minify) + compileFocus(doc, minify);
  const tokens = Object.values(doc.tokens).sort(
    (a, b) => compareText(a.name, b.name) || compareText(a.id, b.id),
  );
  if (tokens.length === 0) return fonts;
  const variable = (name: string) => safeProperty(`--${name}`);
  const hasDark = tokens.some((t) => Object.hasOwn(t.modes, DARK_MODE));
  // Form controls and scrollbars follow `color-scheme`, so they change with the tokens.
  const scheme = (value: string): [string, string][] => (hasDark ? [["color-scheme", value]] : []);
  let out =
    fonts +
    printRule(
      ":root",
      [
        ...scheme("light"),
        ...tokens.map((t): [string, string] => [variable(t.name), safeValue(t.value, true)]),
      ],
      0,
      minify,
    );
  const modes = new Set(tokens.flatMap((t) => Object.keys(t.modes)));
  if (hasDark) modes.add(LIGHT_MODE);
  for (const mode of [...modes].sort(compareText)) {
    const decls: [string, string][] = [];
    for (const t of tokens) {
      if (Object.hasOwn(t.modes, mode))
        decls.push([variable(t.name), safeValue(t.modes[mode]!, true)]);
      else if (mode === LIGHT_MODE && Object.hasOwn(t.modes, DARK_MODE))
        decls.push([variable(t.name), safeValue(t.value, true)]);
    }
    if (mode === DARK_MODE || (mode === LIGHT_MODE && hasDark)) decls.unshift(...scheme(mode));
    if (mode === DARK_MODE && darkModeOf(doc) === "auto") {
      const rule = printRule(":root:not([data-theme])", decls, 1, minify);
      out += minify
        ? `@media (prefers-color-scheme:dark){${rule}}`
        : `@media (prefers-color-scheme: dark) {\n${rule}}\n`;
    }
    out += printRule(`[data-theme="${escapeString(mode)}"]`, decls, 0, minify);
  }
  return out;
}

/**
 * Class sources in cascade order: a later class overrides an earlier one. `node.classes`
 * lists a node's classes in the order they should override each other, so a class that
 * follows another on some node is always printed after it. Where no node says anything,
 * the order the site asked for (`settings.classOrder`) decides, then the name.
 * Contradictions between nodes fall back to that same order.
 */
function isClass(doc: Document, id: string): boolean {
  return Object.hasOwn(doc.styleSources, id) && doc.styleSources[id]!.kind !== "tag";
}

/** Tag sources (base element styles), by tag name. */
export function tagOrder(doc: Document): string[] {
  return Object.values(doc.styleSources)
    .filter((source) => source.kind === "tag")
    .sort((a, b) => compareText(a.name, b.name) || compareText(a.id, b.id))
    .map((source) => source.id);
}

export function classOrder(doc: Document): string[] {
  const rank = new Map(explicitClassOrder(doc).map((id, index) => [id, index]));
  const rankOf = (source: StyleSource) => rank.get(source.id) ?? Number.MAX_SAFE_INTEGER;
  const byName = (a: StyleSource, b: StyleSource) =>
    rankOf(a) - rankOf(b) || compareText(a.name, b.name) || compareText(a.id, b.id);
  const remaining = Object.values(doc.styleSources)
    .filter((source) => source.kind !== "tag")
    .sort(byName);
  const after = new Map<string, Set<string>>();
  const blockers = new Map<string, number>();
  for (const node of Object.values(doc.nodes)) {
    for (let i = 1; i < node.classes.length; i++) {
      const before = node.classes[i - 1]!;
      const next = node.classes[i]!;
      if (before === next || !isClass(doc, before) || !isClass(doc, next)) continue;
      let set = after.get(before);
      if (!set) {
        set = new Set();
        after.set(before, set);
      }
      if (set.has(next)) continue;
      set.add(next);
      blockers.set(next, (blockers.get(next) ?? 0) + 1);
    }
  }
  const out: string[] = [];
  while (remaining.length > 0) {
    let at = remaining.findIndex((s) => (blockers.get(s.id) ?? 0) === 0);
    // Two nodes disagree about the order (a cycle): take the first by name.
    if (at < 0) at = 0;
    const [source] = remaining.splice(at, 1);
    out.push(source!.id);
    for (const next of after.get(source!.id) ?? [])
      blockers.set(next, (blockers.get(next) ?? 0) - 1);
  }
  return out;
}

/**
 * Every style source that prints something, in sheet order: tags, classes, the sources of
 * the components the page draws (see `componentOrder`), then the local source of each node
 * of the page that has styles. `pageId` may name a component: its master is then the page. The canvas keeps one <style> per entry, in
 * this order, after the token sheet.
 */
export function sourceOrder(doc: Document, pageId?: string): string[] {
  const classes = classOrder(doc);
  const index = styleIndex(doc);
  const byScope = new Map<string, string[]>();
  for (const sourceId of index.keys()) {
    const node = doc.nodes[sourceId];
    if (!node || doc.styleSources[sourceId]) continue;
    const list = byScope.get(node.pageId);
    if (list) list.push(sourceId);
    else byScope.set(node.pageId, [sourceId]);
  }
  // Components first, each after the ones it uses: all their rules weigh the same as a
  // page's, so an instance's own style and a containing component's must come later.
  const locals: string[] = [];
  const all = doc.components ?? {};
  for (const componentId of componentOrder(doc, pageId)) {
    const component = all[componentId]!;
    const nodes = (byScope.get(componentId) ?? []).sort(compareText);
    locals.push(...nodes);
    // A variant restyles any node of the master, styled or not; a later variant wins.
    const masters = Object.values(doc.nodes)
      .filter((node) => node.pageId === componentId)
      .map((node) => node.id)
      .sort(compareText);
    for (const variant of component.variants)
      for (const nodeId of masters) {
        const sourceId = variantSourceId(nodeId, variant.id);
        if (index.has(sourceId) && !doc.nodes[sourceId]) locals.push(sourceId);
      }
  }
  const pages: string[] = [];
  for (const [scope, list] of byScope)
    if (!Object.hasOwn(all, scope) && (pageId === undefined || scope === pageId))
      pages.push(...list);
  return [...tagOrder(doc), ...classes, ...locals, ...pages.sort(compareText)];
}

/**
 * The stylesheet as the independent sheets it is made of, in cascade order. Each
 * block of custom CSS is a sheet of its own, so what is written in one (an `@import`
 * at its top, a block left open) behaves as it would in a file. The published page
 * and the canvas both use one <style> element per entry.
 */
export function compileSheets(doc: Document, options: CssOptions): string[] {
  const minify = options.minify ?? false;
  const { mode, pageId } = options;
  const breakpoints = orderBreakpoints(doc);
  let classes = "";
  let locals = "";
  for (const sourceId of sourceOrder(doc, pageId)) {
    const css = printSource(doc, breakpoints, sourceId, mode, minify);
    if (doc.styleSources[sourceId]) classes += css;
    else locals += css;
  }
  const pageIds = pageId === undefined ? Object.keys(doc.pages).sort(compareText) : [pageId];
  const parts: [custom: boolean, css: string][] = [
    [
      false,
      (options.preamble ?? "") +
        compileTokens(doc, minify) +
        (mode === "publish" ? compileMotion(doc, minify) : ""),
    ],
    [true, compileCustom(doc, "tokens", mode)],
    [false, classes],
    [true, compileCustom(doc, "classes", mode)],
    [false, locals],
    ...pageIds.map((id): [boolean, string] => [true, compileCustom(doc, { pageId: id }, mode)]),
  ];
  const sheets: string[] = [];
  let joinable = false;
  for (const [custom, css] of parts) {
    if (css === "") continue;
    // Generated rules with no custom CSS between them are one sheet.
    if (joinable && !custom) sheets[sheets.length - 1] += css;
    else sheets.push(css);
    joinable = !custom;
  }
  return sheets;
}

/** What a component takes from the page around it: the text styles CSS inherits, and the ground. */
const SURROUNDINGS: ReadonlySet<string> = new Set([
  "background",
  "background-color",
  "color",
  "direction",
  "font",
  "font-family",
  "font-size",
  "font-style",
  "font-weight",
  "letter-spacing",
  "line-height",
  "text-align",
  "word-spacing",
]);

/**
 * For showing a master by itself (the canvas while it is edited, a thumbnail): the text
 * styles and the background of a page's body, on the frame around the master. The page is
 * the one given, or the home page. A master is drawn inside pages, so without this it
 * would be edited in a font no visitor sees. Never part of what is stored or published.
 */
export function compileSurroundings(doc: Document, componentId: string, pageId?: string): string {
  const component = doc.components?.[componentId];
  const page =
    (pageId === undefined ? undefined : doc.pages[pageId]) ??
    Object.values(doc.pages).sort((a, b) => compareText(a.path, b.path))[0];
  const byBreakpoint = page && styleIndex(doc).get(page.rootNodeId);
  if (!component || !byBreakpoint) return "";
  const { selector } = nodeSelector(component.rootNodeId, "canvas");
  let out = "";
  for (const bp of orderBreakpoints(doc)) {
    const decls = (byBreakpoint.get(bp.id)?.get("") ?? [])
      .filter((decl) => SURROUNDINGS.has(decl.property))
      .sort(compareDecl)
      .map((decl): [string, string] => [decl.property, safeValue(decl.value, false)]);
    if (decls.length === 0) continue;
    const query = mediaQuery(bp, false);
    const rule = printRule(selector, decls, query === null ? 0 : 1, false);
    out += query === null ? rule : `@media ${query} {\n${rule}}\n`;
  }
  return out;
}

/** The whole stylesheet as one text: the sheets of `compileSheets`, joined. */
export function compileCss(doc: Document, options: CssOptions): string {
  return compileSheets(doc, options).join("");
}

/**
 * For the canvas: CSS text for a single style source, so one edit patches one rule
 * instead of rebuilding the sheet. `compileTokens`, this for every id in `sourceOrder`
 * and `compileCustom` for each block, in sheet order, give exactly `compileCss`.
 */
export function compileSource(doc: Document, sourceId: string, mode: CssMode): string {
  return printSource(doc, orderBreakpoints(doc), sourceId, mode, false);
}
