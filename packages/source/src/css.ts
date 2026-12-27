import {
  type Breakpoint,
  type Document,
  isId,
  type StyleDecl,
  type StyleSource,
  styleDeclId,
  Token,
} from "@pagestead/schema";
import postcss, { type ChildNode, type Declaration, type Root, type Rule } from "postcss";
import {
  compareStrings,
  derivedId,
  isMap,
  isWellFormed,
  parseJson,
  SourceError,
  setKey,
  stableJson,
} from "./util.ts";

/**
 * Everything after this line is kept byte for byte and never parsed. CSS the model has no
 * place for (other selectors, @font-face, @keyframes, comments) is moved below it.
 */
export const CUSTOM_MARKER = "/* cms:custom */";
const MARKER_LINE = /(?:^|\n)\/\* cms:custom \*\/(?:\n|$)/;

/** A chain of pseudo-classes and pseudo-elements: the only selector suffix a style can have. */
const STATE_RE = /^(?::{1,2}[a-zA-Z][a-zA-Z0-9-]*(?:\((?:[^()"'\\]|\([^()"'\\]*\))*\))?)+$/;
const NODE_SELECTOR = /^\[data-n=(?:"([^"]*)"|'([^']*)'|([A-Za-z0-9_-]+))\]([\s\S]*)$/;
const CLASS_SELECTOR = /^\.(-?[_a-zA-Z][_a-zA-Z0-9-]*)([\s\S]*)$/;
const MODE_SELECTOR = /^\[data-theme="([A-Za-z0-9_-]+)"\]$/;
const MODE_NAME = /^[A-Za-z0-9_-]+$/;
const TOKEN_PROP = /^--([a-zA-Z0-9_-]+)$/;
const TOKEN_NOTE = /^cms:token (\S+) (color|size|font-size|font|shadow|other|spacing|radius)$/;
const CLASS_NOTE = /^cms:(class|tag) (\S+) (-?[_a-zA-Z][_a-zA-Z0-9-]*)$/;
/** A bare type selector: the base style of an element (`h1`, `a:hover`). */
const TAG_SELECTOR = /^(-?[_a-zA-Z][_a-zA-Z0-9-]*)([\s\S]*)$/;

/** The id a tag source has when no note states one: its name alone belongs to a class. */
export function tagSourceId(name: string): string {
  return `tag-${name}`;
}

interface Sheet {
  file: string;
  /** The parsed part: everything above the marker. */
  text: string;
  root: Root;
  /** Text below the marker. */
  custom: string;
}

function openSheet(file: string, source: string): Sheet {
  const at = source.search(MARKER_LINE);
  let text = source;
  let custom = "";
  if (at !== -1) {
    const start = source[at] === "\n" ? at + 1 : at;
    text = source.slice(0, start);
    custom = source.slice(start + CUSTOM_MARKER.length + 1);
  }
  try {
    return { file, text, custom, root: postcss.parse(text) };
  } catch (error) {
    const e = error as { name?: string; line?: number; reason?: string };
    if (e.name !== "CssSyntaxError") throw error;
    throw new SourceError(file, e.line ?? 1, e.reason ?? "invalid CSS");
  }
}

function slice(sheet: Sheet, node: ChildNode): string {
  return sheet.text.slice(node.source!.start!.offset, node.source!.end!.offset);
}

function lineOf(node: ChildNode): number {
  return node.source?.start?.line ?? 1;
}

/** The value exactly as written, with any comments and `!important`. */
function declValue(decl: Declaration): string {
  const raw = decl.raws.value;
  let value = raw && raw.value === decl.value ? raw.raw : decl.value;
  // postcss keeps the white space around a custom property's value.
  if (decl.prop.startsWith("--")) value = value.trim();
  return decl.important ? value + (decl.raws.important ?? " !important") : value;
}

/** White space before a node: its indentation, and whether a blank line came first. */
function lead(node: ChildNode): { indent: string; gap: boolean } {
  const before = node.raws.before ?? "";
  const at = before.lastIndexOf("\n");
  return { indent: before.slice(at + 1), gap: before.indexOf("\n") !== at };
}

/** Kept CSS, with the blank lines that separated its blocks. */
class Custom {
  private text = "";

  add(node: ChildNode, block: string): void {
    if (this.text !== "" && lead(node).gap) this.text += "\n";
    this.text += `${block}\n`;
  }

  finish(sheet: Sheet): string {
    return this.text + sheet.custom;
  }
}

function normalizeQuery(params: string): string {
  return params.toLowerCase().replace(/\s+/g, "");
}

export function mediaQuery(bp: Breakpoint): string | null {
  const parts: string[] = [];
  if (bp.minWidth !== undefined) parts.push(`(min-width: ${bp.minWidth}px)`);
  if (bp.maxWidth !== undefined) parts.push(`(max-width: ${bp.maxWidth}px)`);
  return parts.length > 0 ? parts.join(" and ") : null;
}

/** Base first, then max-width queries from wide to narrow, then min-width from narrow to wide. */
export function breakpointOrder(breakpoints: Document["breakpoints"]): Breakpoint[] {
  const rank = (bp: Breakpoint) =>
    bp.id === "base" ? 0 : bp.maxWidth !== undefined ? 1 : bp.minWidth !== undefined ? 2 : 3;
  return Object.values(breakpoints).sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (b.maxWidth ?? 0) - (a.maxWidth ?? 0) ||
      (a.minWidth ?? 0) - (b.minWidth ?? 0) ||
      compareStrings(a.id, b.id),
  );
}

export interface Breakpoints {
  ordered: Breakpoint[];
  /** Breakpoints that own an `@media` query: id -> query text. */
  query: Map<string, string>;
  /** Normalized query -> breakpoint id. */
  byQuery: Map<string, string>;
  has(id: string): boolean;
}

/**
 * Which breakpoints can be written as a plain `@media` block. Two breakpoints with the same
 * widths cannot both be: the first in order owns the query.
 */
export function indexBreakpoints(breakpoints: Document["breakpoints"]): Breakpoints {
  const ordered = breakpointOrder(breakpoints);
  const query = new Map<string, string>();
  const byQuery = new Map<string, string>();
  for (const bp of ordered) {
    if (bp.id === "base") continue;
    const text = mediaQuery(bp);
    if (text === null || byQuery.has(normalizeQuery(text))) continue;
    byQuery.set(normalizeQuery(text), bp.id);
    query.set(bp.id, text);
  }
  return { ordered, query, byQuery, has: (id) => Object.hasOwn(breakpoints, id) };
}

// ---------------------------------------------------------------------------------------
// Style rules: page files and classes.css

interface RuleTarget {
  /** Node id or class name. */
  key: string;
  state: string;
}

function matchSelector(selector: string, pattern: RegExp): RuleTarget | null {
  const match = pattern.exec(selector.trim());
  if (!match) return null;
  const key = match[1] ?? match[2] ?? match[3] ?? "";
  const state = match[match.length - 1] ?? "";
  if (state !== "" && !STATE_RE.test(state)) return null;
  return { key, state };
}

interface RuleKind {
  pattern: RegExp;
  /** The style source a selector key stands for, or undefined to drop the rule as an orphan. */
  source(key: string): string | undefined;
}

interface RuleOptions {
  /** The selectors this file maps, tried in order. */
  kinds: RuleKind[];
  breakpoints: Breakpoints;
  /** True if a `cms:style` comment may name this source. Asked after the whole file is read. */
  hasSource(id: string): boolean;
  /** Handle another `cms:*` comment. */
  note?(text: string, line: number): boolean;
}

interface FoundDecl {
  sourceId: string;
  breakpointId: string;
  state: string;
  property: string;
  value: string;
  /** From a `cms:style` comment: the source is checked once every class is known. */
  explicit: boolean;
}

function readRules(sheet: Sheet, options: RuleOptions): { decls: StyleDecl[]; custom: string } {
  const found: FoundDecl[] = [];
  const custom = new Custom();

  /** True when the rule was understood (and stored or dropped). */
  const mapRule = (rule: Rule, breakpointId: string): boolean => {
    if (rule.raws.selector) return false;
    let kind: RuleKind | undefined;
    let target: RuleTarget | null = null;
    for (kind of options.kinds) {
      target = matchSelector(rule.selector, kind.pattern);
      if (target) break;
    }
    if (!target || !kind) return false;
    const seen = new Set<string>();
    const decls: [string, string][] = [];
    for (const child of rule.nodes) {
      if (child.type !== "decl") return false;
      const value = declValue(child);
      // A repeated property is a fallback for older browsers; the model holds one value.
      if (value === "" || seen.has(child.prop)) return false;
      seen.add(child.prop);
      decls.push([child.prop, value]);
    }
    const sourceId = kind.source(target.key);
    if (sourceId === undefined) return true;
    for (const [property, value] of decls)
      found.push({ sourceId, breakpointId, state: target.state, property, value, explicit: false });
    return true;
  };

  for (const node of sheet.root.nodes) {
    if (node.type === "rule" && mapRule(node, "base")) continue;
    if (node.type === "atrule" && node.name.toLowerCase() === "media" && node.nodes) {
      const breakpointId = options.breakpoints.byQuery.get(normalizeQuery(node.params));
      if (breakpointId !== undefined) {
        const rest: string[] = [];
        for (const child of node.nodes)
          if (child.type !== "rule" || !mapRule(child, breakpointId))
            rest.push(lead(child).indent + slice(sheet, child));
        if (rest.length > 0) custom.add(node, `@media ${node.params} {\n${rest.join("\n")}\n}`);
        continue;
      }
    }
    if (node.type === "comment") {
      if (node.text.startsWith("cms:style ")) {
        const line = lineOf(node);
        const value = parseJson(node.text.slice(10), sheet.file, line, "cms:style");
        const fields = ["source", "breakpoint", "state", "property", "value"].map((key) =>
          isMap(value) ? value[key] : undefined,
        );
        if (!fields.every((f): f is string => typeof f === "string"))
          throw new SourceError(sheet.file, line, "cms:style needs five string fields");
        const [sourceId, breakpointId, state, property, text] = fields as string[];
        if (property === "" || text === "" || !isId(sourceId!) || !isId(breakpointId!))
          throw new SourceError(sheet.file, line, "cms:style has an empty or invalid field");
        found.push({
          sourceId: sourceId!,
          breakpointId: breakpointId!,
          state: state!,
          property: property!,
          value: text!,
          explicit: true,
        });
        continue;
      }
      if (options.note?.(node.text, lineOf(node))) continue;
    }
    custom.add(node, slice(sheet, node));
  }

  // Later declarations win, as in the cascade.
  const byId = new Map<string, StyleDecl>();
  for (const decl of found) {
    if (decl.explicit) {
      if (!options.hasSource(decl.sourceId) || !options.breakpoints.has(decl.breakpointId))
        continue;
    }
    const id = styleDeclId(decl.sourceId, decl.breakpointId, decl.state, decl.property);
    byId.delete(id);
    byId.set(id, {
      id,
      sourceId: decl.sourceId,
      breakpointId: decl.breakpointId,
      state: decl.state,
      property: decl.property,
      value: decl.value,
    });
  }
  return { decls: [...byId.values()], custom: custom.finish(sheet) };
}

const ORACLE_BREAKPOINTS: Breakpoints = {
  ordered: [],
  query: new Map(),
  byQuery: new Map(),
  has: () => true,
};
const plainCache = new Map<string, boolean>();

/**
 * True when `state { property: value; }` can be written as ordinary CSS and read back
 * unchanged. Decided by doing exactly that, so the writer and the reader cannot disagree.
 */
function isPlainDecl(state: string, property: string, value: string): boolean {
  // A declaration must stay on one line, or it could imitate the custom marker.
  if (/[\n\r\0]/.test(state + property + value)) return false;
  if (!isWellFormed(state) || !isWellFormed(property) || !isWellFormed(value)) return false;
  const key = `${state}\n${property}\n${value}`;
  const hit = plainCache.get(key);
  if (hit !== undefined) return hit;
  let plain = false;
  try {
    const sheet = openSheet("", `[data-n="x"]${state} {\n  ${property}: ${value};\n}\n`);
    const { decls, custom } = readRules(sheet, {
      kinds: [{ pattern: NODE_SELECTOR, source: (id) => id }],
      breakpoints: ORACLE_BREAKPOINTS,
      hasSource: () => true,
    });
    const only = decls[0];
    plain =
      custom === "" &&
      decls.length === 1 &&
      only !== undefined &&
      only.sourceId === "x" &&
      only.breakpointId === "base" &&
      only.state === state &&
      only.property === property &&
      only.value === value;
  } catch {
    plain = false;
  }
  if (plainCache.size > 50_000) plainCache.clear();
  plainCache.set(key, plain);
  return plain;
}

function styleNote(decl: StyleDecl): string {
  const json = JSON.stringify({
    source: decl.sourceId,
    breakpoint: decl.breakpointId,
    state: decl.state,
    property: decl.property,
    value: decl.value,
  });
  // "*/" would end the comment; "\/" is the same character to JSON.
  return `/* cms:style ${json.replace(/\*\//g, "*\\/")} */`;
}

function withCustom(lines: string[], custom: string | undefined): string {
  let text = lines.length > 0 ? `${lines.join("\n")}\n` : "";
  if (custom !== undefined) text += `${text === "" ? "" : "\n"}${CUSTOM_MARKER}\n${custom}`;
  return text;
}

interface RuleGroup {
  /** Selector without the state, in writing order. */
  selector: string;
  decls: StyleDecl[];
}

/**
 * Rules for the base breakpoint, then one `@media` block per breakpoint, then a comment
 * line for each declaration that is not writable as CSS.
 */
function writeRules(groups: RuleGroup[], breakpoints: Breakpoints, lead: string[]): string[] {
  const lines = [...lead];
  const notes: string[] = [];
  const blocks = new Map<string, string[]>();
  for (const group of groups) {
    const rules = new Map<string, StyleDecl[]>();
    const sorted = [...group.decls].sort(
      (a, b) =>
        compareStrings(a.breakpointId, b.breakpointId) ||
        compareStrings(a.state, b.state) ||
        compareStrings(a.property, b.property),
    );
    for (const decl of sorted) {
      const writable = decl.breakpointId === "base" || breakpoints.query.has(decl.breakpointId);
      if (!writable || !isPlainDecl(decl.state, decl.property, decl.value)) {
        notes.push(styleNote(decl));
        continue;
      }
      const key = `${decl.breakpointId}\n${decl.state}`;
      const list = rules.get(key);
      if (list) list.push(decl);
      else rules.set(key, [decl]);
    }
    for (const decls of rules.values()) {
      const first = decls[0]!;
      const pad = first.breakpointId === "base" ? "" : "  ";
      let block = blocks.get(first.breakpointId);
      if (!block) {
        block = [];
        blocks.set(first.breakpointId, block);
      }
      block.push(`${pad}${group.selector}${first.state} {`);
      for (const decl of decls) block.push(`${pad}  ${decl.property}: ${decl.value};`);
      block.push(`${pad}}`);
    }
  }
  lines.push(...(blocks.get("base") ?? []));
  for (const bp of breakpoints.ordered) {
    const query = breakpoints.query.get(bp.id);
    const block = blocks.get(bp.id);
    if (query === undefined || !block) continue;
    if (lines.length > 0) lines.push("");
    lines.push(`@media ${query} {`, ...block, "}");
  }
  lines.push(...notes);
  return lines;
}

export interface StyleIndex {
  bySource(id: string): StyleDecl[];
}

/** Declarations grouped by source. Records whose id does not match their fields are skipped. */
export function indexStyles(doc: Document): StyleIndex {
  const map = new Map<string, StyleDecl[]>();
  for (const decl of Object.values(doc.styles)) {
    if (decl.id !== styleDeclId(decl.sourceId, decl.breakpointId, decl.state, decl.property))
      continue;
    const list = map.get(decl.sourceId);
    if (list) list.push(decl);
    else map.set(decl.sourceId, [decl]);
  }
  return { bySource: (id) => map.get(id) ?? [] };
}

export function writePageCss(
  nodeIds: string[],
  styles: StyleIndex,
  breakpoints: Breakpoints,
  custom: string | undefined,
): string {
  const groups = nodeIds.map((id) => ({
    selector: `[data-n="${id}"]`,
    decls: styles.bySource(id),
  }));
  return withCustom(writeRules(groups, breakpoints, []), custom);
}

export function readPageCss(
  file: string,
  source: string,
  breakpoints: Breakpoints,
  hasNode: (id: string) => boolean,
  /** The id a node has now, for one whose stated id had to give way. */
  renamed: (id: string) => string | undefined = () => undefined,
): { decls: StyleDecl[]; custom: string } {
  return readRules(openSheet(file, source), {
    kinds: [
      {
        pattern: NODE_SELECTOR,
        // A rule for a node that is not on this page is dead CSS: the node was deleted.
        source: (stated) => {
          const id = renamed(stated) ?? stated;
          return hasNode(id) ? id : undefined;
        },
      },
    ],
    breakpoints,
    hasSource: hasNode,
  });
}

/**
 * Classes (or tag sources) by name. When several share a name, the one with the smallest
 * id owns it.
 */
export function classOwners(
  sources: Document["styleSources"],
  kind: StyleSource["kind"] = "class",
): Map<string, string> {
  const owners = new Map<string, string>();
  for (const source of Object.values(sources)) {
    if (source.kind !== kind) continue;
    const current = owners.get(source.name);
    if (current === undefined || source.id < current) owners.set(source.name, source.id);
  }
  return owners;
}

/**
 * The rules and notes that declare tag sources and classes, in file order: tags, then
 * classes. With `only`, just those sources: the rest are left out, not changed.
 */
function classRules(
  doc: Document,
  styles: StyleIndex,
  breakpoints: Breakpoints,
  only?: ReadonlySet<string>,
): { lead: string[]; groups: RuleGroup[] } {
  const lead: string[] = [];
  const groups: RuleGroup[] = [];
  for (const kind of ["tag", "class"] as const) {
    const owners = classOwners(doc.styleSources, kind);
    const names = new Map<string, number>();
    const sources = Object.values(doc.styleSources)
      .filter((source) => source.kind === kind)
      .sort((a, b) => compareStrings(a.name, b.name) || compareStrings(a.id, b.id));
    for (const source of sources) names.set(source.name, (names.get(source.name) ?? 0) + 1);
    for (const source of sources) {
      if (only && !only.has(source.id)) continue;
      const decls = styles.bySource(source.id);
      if (owners.get(source.name) !== source.id) {
        // The selector leads to the owner, so this source is spelled out with its id.
        lead.push(`/* cms:${kind} ${source.id} ${source.name} */`);
        for (const decl of decls) lead.push(styleNote(decl));
        continue;
      }
      // A source with the id its name implies and a rule needs no note: the rule declares it.
      const implied = kind === "tag" ? tagSourceId(source.name) : source.name;
      const selfEvident =
        source.id === implied &&
        names.get(source.name) === 1 &&
        decls.some(
          (d) =>
            (d.breakpointId === "base" || breakpoints.query.has(d.breakpointId)) &&
            isPlainDecl(d.state, d.property, d.value),
        );
      if (!selfEvident) lead.push(`/* cms:${kind} ${source.id} ${source.name} */`);
      groups.push({ selector: kind === "tag" ? source.name : `.${source.name}`, decls });
    }
  }
  return { lead, groups };
}

export function writeClassesCss(
  doc: Document,
  styles: StyleIndex,
  breakpoints: Breakpoints,
  custom: string | undefined,
): string {
  const { lead, groups } = classRules(doc, styles, breakpoints);
  return withCustom(writeRules(groups, breakpoints, lead), custom);
}

/**
 * The CSS of part of a page in one sheet: the rules of the classes its nodes use, as
 * `classes.css` has them, then the nodes' own rules, as the page's CSS file has them.
 */
export function writeSubtreeCss(
  doc: Document,
  nodeIds: string[],
  classIds: ReadonlySet<string>,
  styles: StyleIndex,
  breakpoints: Breakpoints,
): string {
  const { lead, groups } = classRules(doc, styles, breakpoints, classIds);
  for (const id of nodeIds)
    groups.push({ selector: `[data-n="${id}"]`, decls: styles.bySource(id) });
  return withCustom(writeRules(groups, breakpoints, lead), undefined);
}

export interface ClassSheet {
  sources: Record<string, StyleSource>;
  decls: StyleDecl[];
  custom: string;
  /** The class a name stands for, created on first use. */
  classId(name: string): string;
}

/** `reserved` is asked before a source takes an id nobody stated for it: true if a node has it. */
export function readClassesCss(
  file: string,
  source: string,
  breakpoints: Breakpoints,
  reserved: (id: string) => boolean,
): ClassSheet {
  const sheet = openSheet(file, source);
  const sources: Record<string, StyleSource> = {};
  const owners = { class: new Map<string, string>(), tag: new Map<string, string>() };
  const register = (kind: StyleSource["kind"], id: string, name: string) => {
    sources[id] = { id, kind, name };
    const current = owners[kind].get(name);
    if (current === undefined || id < current) owners[kind].set(name, id);
  };
  // Notes first: they fix which source a name belongs to before any rule is read.
  for (const node of sheet.root.nodes) {
    if (node.type !== "comment" || !/^cms:(?:class|tag)(?: |$)/.test(node.text)) continue;
    const match = CLASS_NOTE.exec(node.text);
    if (!match || !isId(match[2]!))
      throw new SourceError(
        file,
        lineOf(node),
        `expected /* ${node.text.split(" ")[0]} <id> <name> */`,
      );
    if (!Object.hasOwn(sources, match[2]!))
      register(match[1] as StyleSource["kind"], match[2]!, match[3]!);
  }
  const taken = (id: string) => Object.hasOwn(sources, id) || reserved(id);
  const sourceId = (kind: StyleSource["kind"], name: string): string => {
    const owner = owners[kind].get(name);
    if (owner !== undefined) return owner;
    const implied = kind === "tag" ? tagSourceId(name) : name;
    const id = isId(implied) && !taken(implied) ? implied : derivedId(`${kind}|${name}`, taken);
    register(kind, id, name);
    return id;
  };
  const classId = (name: string) => sourceId("class", name);
  const { decls, custom } = readRules(sheet, {
    kinds: [
      { pattern: CLASS_SELECTOR, source: classId },
      { pattern: TAG_SELECTOR, source: (name) => sourceId("tag", name) },
    ],
    breakpoints,
    hasSource: (id) => Object.hasOwn(sources, id),
    note: (text) => /^cms:(?:class|tag)(?: |$)/.test(text),
  });
  return { sources, decls, custom, classId };
}

// ---------------------------------------------------------------------------------------
// Tokens

interface TokenSheet {
  tokens: Record<string, Token>;
  custom: string;
}

export function readTokensCss(file: string, source: string): TokenSheet {
  const sheet = openSheet(file, source);
  const custom = new Custom();

  interface Def {
    name: string;
    value: string;
    id?: string;
    kind?: Token["kind"];
  }
  const defs = new Map<string, Def>();
  const modes: { mode: string; name: string; value: string }[] = [];
  const spelled: Token[] = [];

  const readRoot = (rule: Rule): boolean => {
    const local = new Map<string, Def>();
    let last: Def | undefined;
    for (const child of rule.nodes) {
      if (child.type === "decl") {
        const name = TOKEN_PROP.exec(child.prop)?.[1];
        if (name === undefined || local.has(name)) return false;
        last = { name, value: declValue(child) };
        local.set(name, last);
      } else if (child.type === "comment" && last && last.id === undefined) {
        const note = TOKEN_NOTE.exec(child.text);
        if (!note || !isId(note[1]!)) return false;
        last.id = note[1]!;
        last.kind = note[2] as Token["kind"];
      } else return false;
    }
    for (const [name, def] of local) defs.set(name, { ...defs.get(name), ...def });
    return true;
  };

  const rest: ChildNode[] = [];
  for (const node of sheet.root.nodes) {
    if (node.type === "rule" && !node.raws.selector && node.selector.trim() === ":root") {
      if (readRoot(node)) continue;
    } else if (node.type === "comment" && node.text.startsWith("cms:token ")) {
      const line = lineOf(node);
      const value = parseJson(node.text.slice(10), file, line, "cms:token");
      const parsed = Token.safeParse(value);
      if (!parsed.success || !isId(parsed.data.id) || !isMap(value) || !isMap(value.modes))
        throw new SourceError(file, line, "cms:token is not a valid token");
      // The modes come from the JSON itself: schema parsing drops a mode named "__proto__".
      spelled.push({ ...parsed.data, modes: value.modes as Record<string, string> });
      continue;
    }
    rest.push(node);
  }
  // Mode blocks can only override tokens that exist, so they are read once all are known.
  for (const node of rest) {
    const mode =
      node.type === "rule" && !node.raws.selector
        ? MODE_SELECTOR.exec(node.selector.trim())?.[1]
        : undefined;
    if (node.type === "rule" && mode !== undefined) {
      const local: { mode: string; name: string; value: string }[] = [];
      const ok = node.nodes.every((child) => {
        const name = child.type === "decl" ? TOKEN_PROP.exec(child.prop)?.[1] : undefined;
        if (child.type !== "decl" || name === undefined || !defs.has(name)) return false;
        if (local.some((m) => m.name === name)) return false;
        local.push({ mode, name, value: declValue(child) });
        return true;
      });
      if (ok) {
        modes.push(...local);
        continue;
      }
    }
    custom.add(node, slice(sheet, node));
  }

  const tokens: Record<string, Token> = {};
  for (const token of spelled) {
    if (Object.hasOwn(tokens, token.id))
      throw new SourceError(file, 1, `token id ${token.id} is used twice`);
    tokens[token.id] = token;
  }
  const stated = new Set([...defs.values()].map((d) => d.id).filter((id) => id !== undefined));
  const taken = (id: string) => Object.hasOwn(tokens, id) || stated.has(id);
  const byName = new Map<string, Token>();
  for (const def of defs.values()) {
    let id = def.id;
    if (id === undefined || Object.hasOwn(tokens, id))
      id = isId(def.name) && !taken(def.name) ? def.name : derivedId(`token|${def.name}`, taken);
    const token: Token = {
      id,
      kind: def.kind ?? "other",
      name: def.name,
      value: def.value,
      modes: {},
    };
    tokens[id] = token;
    byName.set(def.name, token);
  }
  for (const { mode, name, value } of modes) setKey(byName.get(name)!.modes, mode, value);
  return { tokens, custom: custom.finish(sheet) };
}

const tokenCache = new Map<string, boolean>();

/** As `isPlainDecl`, for `--name: value` in a token block. Unlike a style, it may be empty. */
function isPlainTokenValue(value: string): boolean {
  if (/[\n\r\0]/.test(value) || !isWellFormed(value)) return false;
  const hit = tokenCache.get(value);
  if (hit !== undefined) return hit;
  let plain = false;
  try {
    const { tokens, custom } = readTokensCss("", `:root {\n  --x: ${value};\n}\n`);
    const all = Object.values(tokens);
    plain = custom === "" && all.length === 1 && all[0]!.name === "x" && all[0]!.value === value;
  } catch {
    plain = false;
  }
  if (tokenCache.size > 50_000) tokenCache.clear();
  tokenCache.set(value, plain);
  return plain;
}

export function writeTokensCss(doc: Document, custom: string | undefined): string {
  const tokens = Object.values(doc.tokens).sort(
    (a, b) => compareStrings(a.name, b.name) || compareStrings(a.id, b.id),
  );
  const owners = new Map<string, string>();
  for (const token of tokens) if (!owners.has(token.name)) owners.set(token.name, token.id);

  const root: string[] = [];
  const modes = new Map<string, string[]>();
  const notes: string[] = [];
  for (const token of tokens) {
    const plain =
      owners.get(token.name) === token.id &&
      isPlainTokenValue(token.value) &&
      Object.entries(token.modes).every(([m, v]) => MODE_NAME.test(m) && isPlainTokenValue(v));
    if (!plain) {
      notes.push(`/* cms:token ${stableJson(token).replace(/\*\//g, "*\\/")} */`);
      continue;
    }
    const note =
      token.id === token.name && token.kind === "other"
        ? ""
        : ` /* cms:token ${token.id} ${token.kind} */`;
    root.push(`  --${token.name}: ${token.value};${note}`);
    for (const mode of Object.keys(token.modes)) {
      const list = modes.get(mode) ?? [];
      list.push(`  --${token.name}: ${token.modes[mode]};`);
      modes.set(mode, list);
    }
  }
  const lines: string[] = [];
  if (root.length > 0) lines.push(":root {", ...root, "}");
  for (const mode of [...modes.keys()].sort())
    lines.push(`[data-theme="${mode}"] {`, ...modes.get(mode)!, "}");
  lines.push(...notes);
  return withCustom(lines, custom);
}
