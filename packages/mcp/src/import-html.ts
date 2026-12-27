import type { NodeInput } from "@pagestead/commands";
import { children, classSources, LIST_PROPS } from "@pagestead/doc";
import { BASE_BREAKPOINT, type Breakpoint, type Document, type JsonValue } from "@pagestead/schema";
import { type DefaultTreeAdapterTypes, parseFragment } from "parse5";
import {
  type CssRule,
  type Matchable,
  matches,
  parseCss,
  parseDeclarations,
  parseMedia,
  parseSelector,
  type Report,
  type Selector,
} from "./css.ts";
import { type Executor, ToolError } from "./host.ts";
import { INLINE_TAGS as INLINE } from "./html.ts";

type ChildNode = DefaultTreeAdapterTypes.ChildNode;
type Element = DefaultTreeAdapterTypes.Element;

const PRESERVE = new Set(["pre", "textarea"]);
const METADATA = new Set(["title", "meta", "link", "base", "head"]);
/** A binding is a path into what the page is drawn with, and nothing else. */
const BINDING = /^[A-Za-z_][\w-]*(\.[A-Za-z_][\w-]*)+$/;
const LIST_KIND = "collection-list";

/** The JSON object an attribute holds, or undefined when it holds something else. */
function jsonMap(text: string): Record<string, JsonValue> | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, JsonValue>)
      : undefined;
  } catch {
    return undefined;
  }
}

const DANGEROUS_URL = /^(javascript|vbscript):|^data:text\/html/i;

/** Browsers ignore whitespace and control characters when they read a URL's scheme. */
function withoutControls(value: string): string {
  let out = "";
  for (const ch of value) if (ch.charCodeAt(0) > 0x20) out += ch;
  return out;
}

/** Later and stronger declarations win: !important, then inline, then specificity, then order. */
type Weight = [important: number, inline: number, specificity: number, order: number];

function outranks(a: Weight, b: Weight): boolean {
  for (let i = 0; i < 4; i++) if (a[i] !== b[i]) return a[i]! > b[i]!;
  return true;
}

interface Winner {
  value: string;
  weight: Weight;
  /** Set when the declaration came from a rule whose whole selector is this one class. */
  from?: string;
}

/** "breakpointId\nstate" -> property -> value. */
type ClassStyles = Map<string, Map<string, string>>;

/** One node of the fragment, on its way to becoming a document node. */
export interface ImportNode {
  input: NodeInput;
  children: ImportNode[];
  /** "breakpointId\nstate" -> property -> winning declaration. */
  styles: Map<string, Map<string, Winner>>;
  /** Every name in the element's `class` attribute, in order. */
  classNames?: string[];
  match?: Matchable;
}

/** A class the fragment brings with it, to be created on the site. */
export interface ImportClass {
  name: string;
  styles: ClassStyles;
  /** How many inserted elements carry it. */
  uses: number;
}

export interface HtmlImport {
  roots: ImportNode[];
  /** Classes to create before the nodes that use them. */
  classes: ImportClass[];
  /** Ids of the site's own classes, by name, as they were when the fragment was read. */
  siteClasses: ReadonlyMap<string, string>;
  /** Things the model cannot hold, each with the reason. */
  skipped: Report[];
  /** Things removed for safety. */
  stripped: Report[];
  /** Things that were changed on the way in but not lost. */
  notes: string[];
}

const styleKey = (breakpointId: string, state: string) => `${breakpointId}\n${state}`;

function addStyle(
  node: ImportNode,
  key: string,
  property: string,
  value: string,
  weight: Weight,
  from?: string,
): void {
  let bucket = node.styles.get(key);
  if (!bucket) {
    bucket = new Map();
    node.styles.set(key, bucket);
  }
  const current = bucket.get(property);
  if (!current || outranks(weight, current.weight))
    bucket.set(property, from === undefined ? { value, weight } : { value, weight, from });
}

function nearestBreakpoint(doc: Document, kind: "max" | "min", px: number): Breakpoint | undefined {
  let best: Breakpoint | undefined;
  let distance = Number.POSITIVE_INFINITY;
  for (const bp of Object.values(doc.breakpoints)) {
    const width = kind === "max" ? bp.maxWidth : bp.minWidth;
    if (width === undefined) continue;
    // A site breakpoint that mixes min and max is a range, not a plain query.
    if ((kind === "max" ? bp.minWidth : bp.maxWidth) !== undefined) continue;
    const d = Math.abs(width - px);
    if (d < distance) {
      best = bp;
      distance = d;
    }
  }
  return best;
}

const CLASS_NAME = /^-?[_a-zA-Z][_a-zA-Z0-9-]*$/;

/** The class a selector stands for when it is that class and nothing else (`.btn`, `.btn:hover`). */
function soleClass(selector: Selector): string | undefined {
  const compound = selector.parts.length === 1 ? selector.parts[0]!.compound : undefined;
  if (!compound || compound.tag !== undefined || compound.id !== undefined) return undefined;
  if (compound.dataN !== undefined || compound.classes.length !== 1) return undefined;
  return compound.classes[0];
}

class Importer {
  readonly skipped: Report[] = [];
  readonly stripped: Report[] = [];
  readonly notes: string[] = [];
  private readonly css: string[] = [];
  private readonly elements: ImportNode[] = [];
  private readonly classIds = new Map<string, string>();
  private readonly unknownClasses = new Set<string>();
  /** For each class name with a rule of its own: the declarations that rule set gives it. */
  private readonly ruled = new Map<string, Map<string, Map<string, Winner>>>();
  private siteStyles: Map<string, ClassStyles> | undefined;
  private comments = 0;
  private important = false;

  constructor(private readonly doc: Document) {
    // Classes only: `class="h1"` in pasted HTML is not the site's base style of <h1>.
    for (const source of classSources(doc)) {
      const owner = this.classIds.get(source.name);
      if (owner === undefined || source.id < owner) this.classIds.set(source.name, source.id);
    }
  }

  run(html: string): HtmlImport {
    if (/<(html|body|head)[\s>]/i.test(html))
      this.notes.push(
        "<html>, <head> and <body> wrappers were ignored: a page already has its body, so only their content was inserted",
      );
    const fragment = parseFragment(html);
    const roots = this.convert(fragment.childNodes, undefined, false, true);
    const classes = this.applyCss();
    if (this.important)
      this.notes.push(
        "!important flags decided which declaration won and were then removed: a node's local style already wins over its classes",
      );
    if (this.comments > 0) this.notes.push(`${this.comments} HTML comment(s) were dropped`);
    return {
      roots,
      classes,
      siteClasses: this.classIds,
      skipped: this.skipped,
      stripped: this.stripped,
      notes: this.notes,
    };
  }

  private convert(
    nodes: ChildNode[],
    parent: Matchable | undefined,
    preserve: boolean,
    parentIsBlock: boolean,
  ): ImportNode[] {
    // First decide what stays, so whitespace is judged against real neighbours only.
    const kept: (Element | { text: string })[] = [];
    for (const node of nodes) {
      if (node.nodeName === "#text") {
        const value = (node as DefaultTreeAdapterTypes.TextNode).value;
        const last = kept[kept.length - 1];
        if (last && "text" in last) last.text += value;
        else kept.push({ text: value });
      } else if (node.nodeName === "#comment") {
        this.comments++;
      } else if ("tagName" in node) {
        if (node.tagName === "cms-text") {
          // How get_page_html writes text that cannot stand bare in a page file.
          const stated = node.attrs.find((attr) => attr.name === "data-text")?.value;
          const value =
            stated ??
            node.childNodes
              .map((kid) =>
                kid.nodeName === "#text" ? (kid as DefaultTreeAdapterTypes.TextNode).value : "",
              )
              .join("");
          const last = kept[kept.length - 1];
          if (last && "text" in last) last.text += value;
          else kept.push({ text: value });
        } else if (this.keepElement(node)) kept.push(node);
      }
    }

    const isBlock = (item: Element | { text: string } | undefined, edge: boolean) =>
      item === undefined ? edge : "tagName" in item && !INLINE.has(item.tagName);

    const out: ImportNode[] = [];
    kept.forEach((item, i) => {
      if ("tagName" in item) {
        out.push(this.element(item, parent, preserve));
        return;
      }
      let text = item.text;
      if (!preserve) {
        text = text.replace(/[ \t\n\r\f]+/g, " ");
        if (isBlock(kept[i - 1], parentIsBlock)) text = text.replace(/^ /, "");
        if (isBlock(kept[i + 1], parentIsBlock)) text = text.replace(/ $/, "");
      }
      if (text !== "") out.push({ input: { kind: "text", text }, children: [], styles: new Map() });
    });
    return out;
  }

  /** False for elements that are handled here and leave no node behind. */
  private keepElement(el: Element): boolean {
    const tag = el.tagName;
    if (tag === "script") {
      this.stripped.push({ what: "<script>", reason: "scripts are never imported" });
      return false;
    }
    if (tag === "style") {
      this.css.push(
        el.childNodes
          .map((kid) =>
            kid.nodeName === "#text" ? (kid as DefaultTreeAdapterTypes.TextNode).value : "",
          )
          .join(""),
      );
      return false;
    }
    if (METADATA.has(tag)) {
      this.skipped.push({
        what: `<${tag}>`,
        reason: "document metadata is not page content; page titles are set on the page",
      });
      return false;
    }
    if (tag === "template") {
      this.skipped.push({ what: "<template>", reason: "inert template content is not imported" });
      return false;
    }
    return true;
  }

  private element(el: Element, parent: Matchable | undefined, preserve: boolean): ImportNode {
    const tag = el.tagName;
    const props: Record<string, JsonValue> = {};
    const bindings: Record<string, string> = {};
    const isList = el.attrs.some((attr) => attr.name === "data-kind" && attr.value === LIST_KIND);
    const bind = (name: string, path: JsonValue, where: string) => {
      if (/^on|^srcdoc$/i.test(name))
        this.stripped.push({ what: where, reason: "event handler attributes are never imported" });
      else if (typeof path !== "string" || !BINDING.test(path))
        this.skipped.push({ what: where, reason: "a binding is a path such as entry.title" });
      else bindings[name] = path;
    };
    const classNames: string[] = [];
    const match: { -readonly [K in keyof Matchable]: Matchable[K] } = {
      tag,
      classes: classNames,
      parent,
    };
    const node: ImportNode = {
      input: {
        kind: isList ? LIST_KIND : tag.startsWith("c-") ? "code-component" : "element",
        tag,
      },
      children: [],
      styles: new Map(),
      classNames,
      match,
    };

    for (const attr of el.attrs) {
      const name = attr.prefix ? `${attr.prefix}:${attr.name}` : attr.name;
      const lower = name.toLowerCase();
      const where = `${lower} on <${tag}>`;
      if (lower.startsWith("on")) {
        this.stripped.push({ what: where, reason: "event handler attributes are never imported" });
      } else if (lower === "srcdoc") {
        this.stripped.push({ what: where, reason: "inline documents can carry scripts" });
      } else if (DANGEROUS_URL.test(withoutControls(attr.value))) {
        this.stripped.push({ what: where, reason: "script URLs are never imported" });
      } else if (lower === "style") {
        const base = styleKey(BASE_BREAKPOINT, "");
        for (const decl of parseDeclarations(attr.value, this.skipped)) {
          this.important ||= decl.important;
          addStyle(node, base, decl.property, decl.value, [decl.important ? 1 : 0, 1, 0, 0]);
        }
      } else if (lower === "class") {
        for (const className of attr.value.split(/\s+/).filter(Boolean)) {
          if (classNames.includes(className)) continue;
          classNames.push(className);
          if (!this.classIds.has(className)) this.unknownClasses.add(className);
        }
      } else if (lower === "data-n") {
        // Node ids are assigned by the document; the old one only serves selector matching.
        match.dataN = attr.value;
      } else if (lower === "data-o") {
        // An order key from get_page_html: position in the fragment decides the order here.
      } else if (lower === "data-kind" && isList) {
        // Already the kind of the node.
      } else if (lower.startsWith("data-bind-")) {
        bind(lower.slice("data-bind-".length), attr.value, where);
      } else if (lower === "data-bindings") {
        const map = jsonMap(attr.value);
        if (!map) this.skipped.push({ what: where, reason: "it is not a JSON object" });
        for (const [key, path] of Object.entries(map ?? {})) bind(key, path, `${key} in ${where}`);
      } else if (lower === "data-props" && isList) {
        const map = jsonMap(attr.value);
        if (!map) this.skipped.push({ what: where, reason: "it is not a JSON object" });
        for (const key of LIST_PROPS) if (map?.[key] !== undefined) props[key] = map[key];
      } else {
        if (lower === "id") match.id = attr.value;
        props[name] = attr.value;
      }
    }

    if (Object.keys(props).length > 0) node.input.props = props;
    if (Object.keys(bindings).length > 0) node.input.bindings = bindings;
    this.elements.push(node);
    node.children = this.convert(
      el.childNodes,
      match,
      preserve || PRESERVE.has(tag),
      !INLINE.has(tag),
    );
    return node;
  }

  /** The site's own declarations for one of its classes. */
  private siteClassStyles(name: string): ClassStyles | undefined {
    const id = this.classIds.get(name);
    if (id === undefined) return undefined;
    if (!this.siteStyles) {
      this.siteStyles = new Map();
      for (const decl of Object.values(this.doc.styles)) {
        if (!Object.hasOwn(this.doc.styleSources, decl.sourceId)) continue;
        let styles = this.siteStyles.get(decl.sourceId);
        if (!styles) {
          styles = new Map();
          this.siteStyles.set(decl.sourceId, styles);
        }
        const key = styleKey(decl.breakpointId, decl.state);
        let bucket = styles.get(key);
        if (!bucket) {
          bucket = new Map();
          styles.set(key, bucket);
        }
        bucket.set(decl.property, decl.value);
      }
    }
    return this.siteStyles.get(id) ?? new Map();
  }

  private applyCss(): ImportClass[] {
    const used = new Set<string>();
    let order = 0;
    for (const sheet of this.css)
      for (const rule of parseCss(sheet, this.skipped)) this.applyRule(rule, ++order, used);

    const uses = new Map<string, number>();
    for (const node of this.elements)
      for (const name of node.classNames ?? []) uses.set(name, (uses.get(name) ?? 0) + 1);

    // A class is worth keeping as a class when it is shared: one rule then styles every
    // element that carries it, in the fragment and in whatever is added later. A class on
    // a single element says nothing a local style does not, so it stays one.
    const created = new Map<string, ImportClass>();
    for (const [name, buckets] of this.ruled) {
      if (!this.unknownClasses.has(name) || !CLASS_NAME.test(name)) continue;
      const count = uses.get(name) ?? 0;
      if (count < 2) continue;
      const styles: ClassStyles = new Map();
      for (const [key, bucket] of buckets)
        styles.set(key, new Map([...bucket].map(([property, won]) => [property, won.value])));
      created.set(name, { name, styles, uses: count });
    }

    // What a class on the node already gives it is not repeated as a local style, unless
    // the local style is what settles a disagreement between two of its classes.
    const stylesOf = (name: string) => created.get(name)?.styles ?? this.siteClassStyles(name);
    for (const node of this.elements) {
      const attached = (node.classNames ?? []).filter((name) => stylesOf(name) !== undefined);
      if (attached.length === 0) continue;
      for (const [key, bucket] of node.styles)
        for (const [property, won] of [...bucket]) {
          if (won.from === undefined || !attached.includes(won.from)) continue;
          if (stylesOf(won.from)?.get(key)?.get(property) !== won.value) continue;
          const contested = attached.some(
            (name) => name !== won.from && stylesOf(name)?.get(key)?.has(property),
          );
          if (!contested) bucket.delete(property);
        }
    }

    for (const made of created.values())
      this.notes.push(
        `class ${made.name} was created as a site class: ${made.uses} inserted elements share it, and its own rules (.${made.name} { … }) are now the class's styles`,
      );
    const dropped = [...this.unknownClasses].filter((name) => !created.has(name));
    const matched = dropped.filter((name) => used.has(name));
    const unmatched = dropped.filter((name) => !used.has(name));
    if (matched.length > 0)
      this.notes.push(
        `class names ${matched.join(", ")} only served to match the <style> rules: their declarations are now local styles on each node, and the names were not kept (a class is created when 2 or more inserted elements share it and it has a rule of its own)`,
      );
    if (unmatched.length > 0)
      this.skipped.push({
        what: `class ${unmatched.join(", ")}`,
        reason: "no site class has this name and the fragment has no rule for it",
      });
    return [...created.values()];
  }

  private ruleClass(
    name: string,
    key: string,
    property: string,
    value: string,
    weight: Weight,
  ): void {
    let buckets = this.ruled.get(name);
    if (!buckets) {
      buckets = new Map();
      this.ruled.set(name, buckets);
    }
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = new Map();
      buckets.set(key, bucket);
    }
    const current = bucket.get(property);
    if (!current || outranks(weight, current.weight)) bucket.set(property, { value, weight });
  }

  private applyRule(rule: CssRule, order: number, used: Set<string>): void {
    let breakpointId = BASE_BREAKPOINT;
    if (rule.media !== undefined) {
      const condition = parseMedia(rule.media);
      const bp = condition && nearestBreakpoint(this.doc, condition.kind, condition.px);
      if (!condition || !bp) {
        this.skipped.push({
          what: `${rule.media} { ${rule.selectors.join(", ")} }`,
          reason: !condition
            ? "only a single (max-width: N) or (min-width: N) condition maps onto a breakpoint"
            : `the site has no ${condition.kind}-width breakpoint (breakpoints are desktop-first: put desktop styles in plain rules and narrower overrides in max-width queries)`,
        });
        return;
      }
      breakpointId = bp.id;
      const width = condition.kind === "max" ? bp.maxWidth : bp.minWidth;
      const note = `${rule.media} was mapped onto the "${bp.id}" breakpoint (${condition.kind}-width ${width}px)`;
      if (width !== condition.px && !this.notes.includes(note)) this.notes.push(note);
    }

    for (const text of rule.selectors) {
      const selector = parseSelector(text);
      if ("error" in selector) {
        this.skipped.push({ what: `selector ${text}`, reason: selector.error });
        continue;
      }
      const targets = this.elements.filter((node) => matches(node.match!, selector));
      if (targets.length === 0) {
        this.skipped.push({
          what: `selector ${text}`,
          reason:
            "matched none of the inserted elements (rules only apply inside the fragment; style the page body with set_styles)",
        });
        continue;
      }
      for (const part of selector.parts) for (const name of part.compound.classes) used.add(name);
      const key = styleKey(breakpointId, selector.state);
      this.important ||= rule.declarations.some((decl) => decl.important);
      const from = soleClass(selector);
      for (const decl of rule.declarations) {
        const weight: Weight = [decl.important ? 1 : 0, 0, selector.specificity, order];
        for (const node of targets) addStyle(node, key, decl.property, decl.value, weight, from);
        if (from !== undefined) this.ruleClass(from, key, decl.property, decl.value, weight);
      }
    }
  }
}

/** Turn an HTML fragment into nodes ready for `node.insert`, with a report of what was left out. */
export function importHtml(html: string, doc: Document): HtmlImport {
  return new Importer(doc).run(html);
}

function toNodeInput(node: ImportNode, classIds: ReadonlyMap<string, string>): NodeInput {
  const input: NodeInput = { ...node.input };
  const classes = (node.classNames ?? []).flatMap((name) => classIds.get(name) ?? []);
  if (classes.length > 0) input.classes = classes;
  const base = node.styles.get(styleKey(BASE_BREAKPOINT, ""));
  if (base && base.size > 0)
    input.styles = Object.fromEntries([...base].map(([property, decl]) => [property, decl.value]));
  if (node.children.length > 0)
    input.children = node.children.map((child) => toNodeInput(child, classIds));
  return input;
}

export function countNodes(nodes: readonly ImportNode[]): number {
  let count = 0;
  for (const node of nodes) count += 1 + countNodes(node.children);
  return count;
}

/**
 * Insert what was imported: a `class.create` per class the fragment brings (and a
 * `style.set` for each of its breakpoints and states beyond the base), then one
 * `node.insert` per top-level node, which carries its classes and base styles, then one
 * `style.set` per node, breakpoint and state that has more styles. Classes come first
 * because a node can only be given a class that exists.
 */
export function insertImported(
  exec: Executor,
  imported: Pick<HtmlImport, "roots" | "classes" | "siteClasses">,
  parentId: string,
  index: number | undefined,
): { rootIds: string[]; classes: { id: string; name: string }[] } {
  const classIds = new Map(imported.siteClasses);
  const made: { id: string; name: string }[] = [];
  for (const cls of imported.classes) {
    const base = cls.styles.get(styleKey(BASE_BREAKPOINT, ""));
    const { result } = exec.execute("class.create", {
      name: cls.name,
      declarations: Object.fromEntries(base ?? []),
    });
    const id = (result as { id?: unknown } | undefined)?.id;
    if (typeof id !== "string") throw new ToolError("[internal_error] class.create returned no id");
    classIds.set(cls.name, id);
    made.push({ id, name: cls.name });
    for (const [key, bucket] of cls.styles) {
      const [breakpointId, state] = key.split("\n") as [string, string];
      if ((breakpointId === BASE_BREAKPOINT && state === "") || bucket.size === 0) continue;
      exec.execute("style.set", {
        sourceId: id,
        breakpointId,
        state,
        declarations: Object.fromEntries(bucket),
      });
    }
  }

  const rootIds: string[] = [];
  const later: { sourceId: string; node: ImportNode }[] = [];

  // node.insert only reports the top id; the rest are found by walking the new subtree
  // beside the input, which has the same shape and order.
  const pair = (node: ImportNode, id: string): void => {
    later.push({ sourceId: id, node });
    const created = children(exec.getDoc(), id);
    if (created.length !== node.children.length)
      throw new ToolError(`[internal_error] inserted subtree of ${id} has an unexpected shape`);
    node.children.forEach((child, i) => {
      pair(child, created[i]!.id);
    });
  };

  imported.roots.forEach((root, i) => {
    const input: Record<string, unknown> = { parentId, node: toNodeInput(root, classIds) };
    if (index !== undefined) input.index = index + i;
    const { result } = exec.execute("node.insert", input);
    const id = (result as { id?: unknown } | undefined)?.id;
    if (typeof id !== "string") throw new ToolError("[internal_error] node.insert returned no id");
    rootIds.push(id);
    pair(root, id);
  });

  for (const { sourceId, node } of later)
    for (const [key, bucket] of node.styles) {
      const [breakpointId, state] = key.split("\n") as [string, string];
      if ((breakpointId === BASE_BREAKPOINT && state === "") || bucket.size === 0) continue;
      exec.execute("style.set", {
        sourceId,
        breakpointId,
        state,
        declarations: Object.fromEntries(
          [...bucket].map(([property, decl]) => [property, decl.value]),
        ),
      });
    }
  return { rootIds, classes: made };
}
