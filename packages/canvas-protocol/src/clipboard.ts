import type { BatchStep, NodeInput, StyleRuleInput } from "@pagestead/commands";
import { children, classSource, classSources, isAncestor } from "@pagestead/doc";
import { BASE_BREAKPOINT, type Document, type JsonValue, type Node } from "@pagestead/schema";
import { VOID_TAGS } from "./rules.ts";

/**
 * Nodes on the clipboard. What is copied is self-contained: structure, attributes, each
 * node's own styles and the classes it names together with what those classes declare,
 * so it can be pasted into another page or another site. It travels as JSON inside the
 * HTML flavour of the system clipboard (in an attribute of an empty element), followed
 * by the same content as ordinary HTML for every other program.
 */

export const CLIPBOARD_ATTR = "data-cms-clipboard";
export const CLIPBOARD_VERSION = 1;

export interface ClipClass {
  name: string;
  rules: StyleRuleInput[];
}

export interface ClipboardPayload {
  cms: typeof CLIPBOARD_VERSION;
  nodes: NodeInput[];
  /** The classes the nodes name, by the id they have in the site they were copied from. */
  classes: Record<string, ClipClass>;
}

type Rules = Map<string, Record<string, string>>;

function rulesBySource(doc: Document, wanted: ReadonlySet<string>): Map<string, Rules> {
  const out = new Map<string, Rules>();
  for (const decl of Object.values(doc.styles)) {
    if (!wanted.has(decl.sourceId)) continue;
    let rules = out.get(decl.sourceId);
    if (!rules) {
      rules = new Map();
      out.set(decl.sourceId, rules);
    }
    const key = `${decl.breakpointId}\n${decl.state}`;
    let declarations = rules.get(key);
    if (!declarations) {
      declarations = {};
      rules.set(key, declarations);
    }
    declarations[decl.property] = decl.value;
  }
  return out;
}

function ruleList(rules: Rules | undefined): StyleRuleInput[] {
  return [...(rules ?? [])]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, declarations]) => {
      const [breakpointId, state] = key.split("\n") as [string, string];
      return { breakpointId, state, declarations };
    });
}

/** The selected nodes worth acting on: on one page, no page root, nothing inside another. */
export function topNodes(doc: Document, ids: readonly string[]): Node[] {
  const nodes = [...new Set(ids)].flatMap((id) => {
    const node = doc.nodes[id];
    return node && node.parentId !== null ? [node] : [];
  });
  const first = nodes[0];
  if (!first) return [];
  const tops = nodes.filter(
    (node) =>
      node.pageId === first.pageId &&
      !nodes.some((other) => other.id !== node.id && isAncestor(doc, other.id, node.id)),
  );
  const rootId = doc.pages[first.pageId]?.rootNodeId;
  if (!rootId) return tops;
  const position = new Map<string, number>();
  const stack = [rootId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    position.set(id, position.size);
    const kids = children(doc, id);
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]!.id);
  }
  return tops.sort((a, b) => (position.get(a.id) ?? 0) - (position.get(b.id) ?? 0));
}

/** What copying `ids` puts on the clipboard, or null when none of them can be copied. */
export function copyPayload(doc: Document, ids: readonly string[]): ClipboardPayload | null {
  const tops = topNodes(doc, ids);
  if (tops.length === 0) return null;
  const all: Node[] = [];
  const walk = (node: Node) => {
    all.push(node);
    for (const kid of children(doc, node.id)) walk(kid);
  };
  for (const top of tops) walk(top);
  const wanted = new Set<string>();
  for (const node of all) {
    wanted.add(node.id);
    for (const classId of node.classes) if (classSource(doc, classId)) wanted.add(classId);
  }
  const rules = rulesBySource(doc, wanted);

  const capture = (node: Node): NodeInput => {
    if (node.kind === "text" || node.kind === "comment")
      return { kind: node.kind, text: node.text ?? "" };
    const out: NodeInput = {};
    if (node.kind !== "element") out.kind = node.kind;
    if (node.tag !== undefined) out.tag = node.tag;
    if (Object.keys(node.props).length > 0)
      out.props = JSON.parse(JSON.stringify(node.props)) as Record<string, JsonValue>;
    if (Object.keys(node.bindings).length > 0) out.bindings = { ...node.bindings };
    const classes = node.classes.filter((id) => classSource(doc, id));
    if (classes.length > 0) out.classes = classes;
    const own = ruleList(rules.get(node.id));
    const base = own.find((rule) => rule.breakpointId === BASE_BREAKPOINT && rule.state === "");
    if (base) out.styles = base.declarations;
    const rest = own.filter((rule) => rule !== base);
    if (rest.length > 0) out.styleRules = rest;
    const kids = children(doc, node.id);
    if (kids.length > 0) out.children = kids.map(capture);
    return out;
  };

  const classes: Record<string, ClipClass> = {};
  for (const id of wanted) {
    const source = classSource(doc, id);
    if (source) classes[id] = { name: source.name, rules: ruleList(rules.get(id)) };
  }
  return { cms: CLIPBOARD_VERSION, nodes: tops.map(capture), classes };
}

const escapeText = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttr = (text: string) => escapeText(text).replace(/"/g, "&quot;");
const TAG_NAME = /^[a-z][a-z0-9-]*$/i;
const ATTR_NAME = /^[^\s"'<>/=]+$/;

function baseOf(rules: readonly StyleRuleInput[] | undefined): Record<string, string> {
  const base = rules?.find(
    (rule) => (rule.breakpointId ?? BASE_BREAKPOINT) === BASE_BREAKPOINT && !rule.state,
  );
  return base?.declarations ?? {};
}

function nodeHtml(node: NodeInput, payload: ClipboardPayload): string {
  const kind = node.kind ?? (node.text !== undefined && !node.tag ? "text" : "element");
  if (kind === "text") return escapeText(node.text ?? "");
  if (kind === "comment") return `<!--${(node.text ?? "").replace(/--/g, "- -")}-->`;
  const tag = (node.tag ?? "div").toLowerCase();
  if (!TAG_NAME.test(tag)) return "";
  let attrs = "";
  for (const [name, value] of Object.entries(node.props ?? {})) {
    if (!ATTR_NAME.test(name)) continue;
    if (value === true) attrs += ` ${name}`;
    else if (typeof value === "string" || typeof value === "number")
      attrs += ` ${name}="${escapeAttr(String(value))}"`;
  }
  // Other programs know nothing of the site's classes: what they declare goes inline.
  const style: Record<string, string> = {};
  for (const id of node.classes ?? []) Object.assign(style, baseOf(payload.classes[id]?.rules));
  Object.assign(style, node.styles ?? {});
  const css = Object.entries(style)
    .map(([property, value]) => `${property}: ${value}`)
    .join("; ");
  if (css) attrs += ` style="${escapeAttr(css)}"`;
  if (VOID_TAGS.has(tag)) return `<${tag}${attrs}>`;
  const inner =
    (node.text !== undefined ? escapeText(node.text) : "") +
    (node.children ?? []).map((child) => nodeHtml(child, payload)).join("");
  return `<${tag}${attrs}>${inner}</${tag}>`;
}

/** The HTML flavour: the payload itself, then the same content for any other program. */
export function payloadHtml(payload: ClipboardPayload): string {
  const data = encodeURIComponent(JSON.stringify(payload));
  const html = payload.nodes.map((node) => nodeHtml(node, payload)).join("");
  return `<span ${CLIPBOARD_ATTR}="${data}"></span>${html}`;
}

/** The plain-text flavour: the words, one top-level node per line. */
export function payloadText(payload: ClipboardPayload): string {
  const text = (node: NodeInput): string =>
    node.kind === "comment"
      ? ""
      : (node.text ?? "") + (node.children ?? []).map(text).join(node.tag ? "" : " ");
  return payload.nodes
    .map((node) => text(node).replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

/** The payload carried by clipboard HTML, still unchecked; null when it carries none. */
export function readPayload(html: string): unknown {
  const match = new RegExp(`${CLIPBOARD_ATTR}="([^"]*)"`).exec(html);
  if (!match) return null;
  try {
    return JSON.parse(decodeURIComponent(match[1]!));
  } catch {
    return null;
  }
}

const DANGEROUS_URL = /^(javascript|vbscript):|^data:text\/html/i;
const PASTE_KINDS = new Set(["element", "text", "comment", "code-component"]);
const DROPPED_TAGS = new Set(["script", "style", "template", "body", "html", "head"]);

function withoutControls(value: string): string {
  let out = "";
  for (const ch of value) if (ch.charCodeAt(0) > 0x20) out += ch;
  return out;
}

/**
 * A clipboard can hold anything. Keep only what a page may hold: no scripts, no event
 * handlers, no script URLs, no inline documents, and only the kinds of node a person builds with.
 */
export function sanitizeClipNodes(nodes: readonly NodeInput[]): NodeInput[] {
  const out: NodeInput[] = [];
  for (const node of nodes) {
    const kind = node.kind ?? (node.text !== undefined && !node.tag ? "text" : "element");
    if (!PASTE_KINDS.has(kind)) continue;
    if (kind === "text" || kind === "comment") {
      out.push({ kind, text: node.text ?? "" });
      continue;
    }
    const tag = (node.tag ?? "div").toLowerCase();
    if (!TAG_NAME.test(tag) || DROPPED_TAGS.has(tag)) continue;
    const clean: NodeInput = { ...node, kind, tag };
    if (node.props) {
      const props: Record<string, JsonValue> = {};
      for (const [name, value] of Object.entries(node.props)) {
        const lower = name.toLowerCase();
        if (lower.startsWith("on") || lower === "srcdoc" || lower === "data-n") continue;
        if (typeof value === "string" && DANGEROUS_URL.test(withoutControls(value))) continue;
        Object.defineProperty(props, name, { value, enumerable: true });
      }
      clean.props = props;
    }
    // Bindings name data of the site they came from.
    delete clean.bindings;
    if (node.children) clean.children = sanitizeClipNodes(node.children);
    out.push(clean);
  }
  return out;
}

const CLASS_NAME = /^-?[_a-zA-Z][_a-zA-Z0-9-]*$/;

/**
 * The commands that paste `payload` under `parentId` from `index` on, to be run as one
 * batch. A class the site already has (the same id and name, or the same name) is used
 * as it is; any other is created with what it declared where it was copied.
 * `inserts` are the positions, among the steps, of the `node.insert` of each top node.
 */
export function pasteSteps(
  doc: Document,
  payload: ClipboardPayload,
  parentId: string,
  index: number,
): { steps: BatchStep[]; inserts: number[] } {
  const steps: BatchStep[] = [];
  // Classes only: a pasted class named "h1" is not the site's base style of <h1>.
  const byName = new Map(classSources(doc).map((s) => [s.name, s.id]));
  const hasBreakpoint = (rule: StyleRuleInput) =>
    Object.hasOwn(doc.breakpoints, rule.breakpointId ?? BASE_BREAKPOINT);
  const used = new Set<string>();
  const collect = (node: NodeInput) => {
    for (const id of node.classes ?? []) used.add(id);
    for (const child of node.children ?? []) collect(child);
  };
  payload.nodes.forEach(collect);

  const mapped = new Map<string, unknown>();
  const created = new Map<string, unknown>();
  for (const id of used) {
    const cls = Object.hasOwn(payload.classes, id) ? payload.classes[id] : undefined;
    if (!cls || !CLASS_NAME.test(cls.name)) continue;
    const own = classSource(doc, id);
    const existing =
      own?.name === cls.name ? own.id : (byName.get(cls.name) ?? created.get(cls.name));
    if (existing !== undefined) {
      mapped.set(id, existing);
      continue;
    }
    const at = steps.length;
    const ref = { $ref: `steps[${at}].result.id` };
    steps.push({
      name: "class.create",
      input: { name: cls.name, declarations: baseOf(cls.rules) },
    });
    for (const rule of cls.rules) {
      const breakpointId = rule.breakpointId ?? BASE_BREAKPOINT;
      if ((breakpointId === BASE_BREAKPOINT && !rule.state) || !hasBreakpoint(rule)) continue;
      if (Object.keys(rule.declarations).length === 0) continue;
      steps.push({
        name: "style.set",
        input: {
          sourceId: ref,
          breakpointId,
          state: rule.state ?? "",
          declarations: rule.declarations,
        },
      });
    }
    mapped.set(id, ref);
    created.set(cls.name, ref);
  }

  const fit = (node: NodeInput): NodeInput => {
    const out: NodeInput = { ...node };
    if (node.classes) {
      const classes = node.classes.flatMap((id) => (mapped.has(id) ? [mapped.get(id)] : []));
      if (classes.length > 0) out.classes = classes as string[];
      else delete out.classes;
    }
    if (node.styleRules) {
      const rules = node.styleRules.filter(hasBreakpoint);
      if (rules.length > 0) out.styleRules = rules;
      else delete out.styleRules;
    }
    if (node.children) out.children = node.children.map(fit);
    return out;
  };

  const inserts: number[] = [];
  payload.nodes.forEach((node, i) => {
    inserts.push(steps.length);
    steps.push({ name: "node.insert", input: { parentId, index: index + i, node: fit(node) } });
  });
  return { steps, inserts };
}
