import { children, isLeafKind } from "@pagestead/doc";
import { type Document, type JsonValue, leafNodeId, type Node, type Page } from "@pagestead/schema";
import {
  BIND_PREFIX,
  COMMENT_NOTE,
  EATS_NEWLINE,
  inferKind,
  isInlineName,
  KIND_WRAPPER,
  META_HEAD,
  META_HTML,
  PRESERVE,
  RAW_TEXT,
  RESERVED_ATTRS,
  SVG_ATTRS,
  SVG_TAGS,
  UNWRITABLE_TAGS,
  VOID,
  WS_ONLY,
} from "./html-shared.ts";
import {
  CLASS_NAME_RE,
  escapeAttr,
  escapeJsonAttr,
  escapeText,
  fileSafe,
  htmlSafe,
  isMap,
  nextOrder,
  stableJson,
} from "./util.ts";

/**
 * How cautiously to write a page. Everything starts in its most readable form; the
 * serializer reads its own output back and moves whatever did not survive into a safer one.
 */
export interface Modes {
  /** Nodes written as a `cms-*` element with `data-tag` instead of their own tag. */
  wrapped: Set<string>;
  /** Nodes whose props and bindings are all written as JSON. */
  jsonProps: Set<string>;
  /** Parents whose text and comment children are all written as `cms-*` elements. */
  wrappedText: Set<string>;
  /** Title and meta written as JSON only. */
  safeHead: boolean;
}

export function newModes(): Modes {
  return { wrapped: new Set(), jsonProps: new Set(), wrappedText: new Set(), safeHead: false };
}

export interface WriteEnv {
  doc: Document;
  /** The name to write for a class, if `class="name"` leads back to exactly this class. */
  className(id: string): string | undefined;
  /** True for the tag of a component of this site: the reader takes such an element for an instance. */
  componentTag?(tag: string): boolean;
}

const LOWER_TAG = /^[a-z][a-z0-9-]*$/;
const LOWER_ATTR = /^[a-z_][a-z0-9_.:-]*$/;
const BIND_KEY = /^[a-z][a-z0-9_.:-]*$/;
const HTML_ATTR = /^[a-z][a-z0-9_.:-]*$/;

/** True when the node is written as an element of its own tag. */
export function writesOwnTag(node: Node, modes: Modes): boolean {
  const tag = node.tag;
  return (
    tag !== undefined &&
    !isLeafKind(node.kind) &&
    !modes.wrapped.has(node.id) &&
    (LOWER_TAG.test(tag) || SVG_TAGS.has(tag)) &&
    !tag.startsWith("cms-") &&
    !UNWRITABLE_TAGS.has(tag)
  );
}

export function elementName(node: Node, modes: Modes): string {
  if (node.parentId === null) return "body";
  return writesOwnTag(node, modes) ? node.tag! : KIND_WRAPPER[node.kind];
}

function attr(name: string, value: string): string {
  return ` ${name}="${escapeAttr(value)}"`;
}

function jsonAttr(name: string, value: unknown): string {
  return ` ${name}='${escapeJsonAttr(stableJson(value))}'`;
}

function stringAttr(name: string, value: string): string {
  return htmlSafe(value) ? attr(name, value) : jsonAttr(`${name}-json`, value);
}

/** A text or comment node that is nothing but its string: it needs no element to carry more. */
function isPlainLeaf(node: Node): boolean {
  return (
    node.tag === undefined &&
    typeof node.text === "string" &&
    node.classes.length === 0 &&
    Object.keys(node.props).length === 0 &&
    Object.keys(node.bindings).length === 0
  );
}

function isBareText(node: Node): boolean {
  return node.kind === "text" && isPlainLeaf(node) && node.text !== "" && htmlSafe(node.text!);
}

/** Elements whose content is text to the parser, so `<!--` inside them is not a comment. */
const NO_COMMENTS = new Set([...RAW_TEXT, "textarea", "title", "plaintext"]);

/**
 * The inside of `<!-- -->` for a comment node. Text that HTML would cut short or alter (it
 * holds `-->`, starts with `>`, has a NUL) is written as `cms:comment "..."`, a JSON string
 * with no `<` or `>` in it; so is text that itself begins with that word, to keep the two
 * forms apart.
 */
export function commentData(text: string): string {
  const plain =
    fileSafe(text) &&
    !/^-?>/.test(text) &&
    !/--!?>/.test(text) &&
    !text.endsWith("<!-") &&
    !text.startsWith(COMMENT_NOTE);
  if (plain) return text;
  const json = JSON.stringify(text).replace(/[<>]/g, (c) => (c === "<" ? "\\u003c" : "\\u003e"));
  return COMMENT_NOTE + json;
}

class Writer {
  constructor(
    private readonly env: WriteEnv,
    private readonly modes: Modes,
  ) {}

  private propAttrs(node: Node): string {
    const json = this.modes.jsonProps.has(node.id);
    let out = "";

    const classProp = node.props.class;
    const classAsProp =
      !json &&
      node.classes.length === 0 &&
      typeof classProp === "string" &&
      htmlSafe(classProp) &&
      classProp.split(/[ \t\n\f\r]+/).some((n) => n !== "" && !CLASS_NAME_RE.test(n));
    if (node.classes.length > 0) {
      const names = node.classes.map((id) => this.env.className(id));
      out += names.every((n) => n !== undefined)
        ? attr("class", names.join(" "))
        : jsonAttr("data-classes", node.classes);
    } else if (classAsProp) out += attr("class", classProp);

    const rest: Record<string, JsonValue> = {};
    let hasRest = false;
    for (const key of Object.keys(node.props).sort()) {
      const value = node.props[key]!;
      if (key === "class" && classAsProp) continue;
      const plain =
        !json &&
        !RESERVED_ATTRS.has(key) &&
        !key.startsWith(BIND_PREFIX) &&
        (LOWER_ATTR.test(key) || SVG_ATTRS.has(key)) &&
        (value === true || (typeof value === "string" && htmlSafe(value)));
      if (!plain) {
        Object.defineProperty(rest, key, { value, enumerable: true });
        hasRest = true;
      } else out += value === true ? ` ${key}` : attr(key, value as string);
    }
    if (hasRest) out += jsonAttr("data-props", rest);

    const boundRest: Record<string, string> = {};
    let hasBoundRest = false;
    for (const key of Object.keys(node.bindings).sort()) {
      const value = node.bindings[key]!;
      if (!json && BIND_KEY.test(key) && htmlSafe(value)) out += attr(BIND_PREFIX + key, value);
      else {
        Object.defineProperty(boundRest, key, { value, enumerable: true });
        hasBoundRest = true;
      }
    }
    if (hasBoundRest) out += jsonAttr("data-bindings", boundRest);
    return out;
  }

  /**
   * One node and everything inside it. `expected` is the order key it has if none is
   * stated; `impliedId` says the reader will give it this id without being told.
   */
  node(node: Node, depth: number, preserve: boolean, expected: string, impliedId = false): string {
    const { modes } = this;
    const isRoot = node.parentId === null;
    const name = elementName(node, modes);

    let attrs = impliedId ? "" : attr("data-n", node.id);
    if (isRoot) {
      if (node.kind !== "element") attrs += attr("data-kind", node.kind);
      if (node.tag === undefined) attrs += " data-notag";
      else if (node.tag !== "body") attrs += stringAttr("data-tag", node.tag);
    } else if (writesOwnTag(node, modes)) {
      const implied =
        inferKind(name) === "element" && this.env.componentTag?.(name)
          ? "component"
          : inferKind(name);
      if (implied !== node.kind) attrs += attr("data-kind", node.kind);
    } else if (node.tag !== undefined) attrs += stringAttr("data-tag", node.tag);
    if (node.order !== expected) attrs += stringAttr("data-o", node.order);

    if (isLeafKind(node.kind)) {
      const text = node.text ?? "";
      // After </body> the parser appends white space to the body, so the root keeps its
      // text in an attribute.
      const inline = !isRoot && htmlSafe(text);
      if (!inline) attrs += stringAttr("data-text", text);
      attrs += this.propAttrs(node);
      return `<${name}${attrs}>${inline ? escapeText(text) : ""}</${name}>`;
    }

    const kids = children(this.env.doc, node.id);
    const inner = preserve || PRESERVE.has(name);
    const raw = RAW_TEXT.has(name);
    const forceWrap = modes.wrappedText.has(node.id);

    const parts: { html: string; bare: boolean; inline: boolean }[] = [];
    let hasBare = false;
    let previous: Node | undefined;
    let previousBare = false;
    for (let i = 0; i < kids.length; i++) {
      const kid = kids[i]!;
      const kidExpected = nextOrder(previous?.order ?? null);
      const text = kid.text ?? "";
      // Without an element there is nowhere to state an id or an order key, so both must
      // be the ones the reader works out by itself.
      const implied =
        !forceWrap && kid.order === kidExpected && kid.id === leafNodeId(node.id, kid.order);
      const bare: boolean =
        implied &&
        isBareText(kid) &&
        // Two bare texts in a row would be read as one.
        !previousBare &&
        // White space with a line break is layout to the reader, except inside <pre>.
        (inner || !(WS_ONLY.test(text) && text.includes("\n"))) &&
        !(isRoot && i === kids.length - 1) &&
        (!raw || !/<\/|<!--|\r/.test(text));
      if (bare) {
        hasBare = true;
        parts.push({ html: raw ? text : escapeText(text), bare: true, inline: true });
      } else if (implied && kid.kind === "comment" && isPlainLeaf(kid) && !NO_COMMENTS.has(name)) {
        // A comment sits on a line of its own: the reader takes a line break next to one
        // for layout, as it does next to a block element.
        parts.push({ html: `<!--${commentData(text)}-->`, bare: false, inline: false });
      } else {
        // A text or comment element without `data-n` is read as having the id it was
        // created with, provided its order key is read as written: after the previous one.
        const impliedId =
          isLeafKind(kid.kind) &&
          kid.id === leafNodeId(node.id, kid.order) &&
          (previous === undefined || previous.order < kid.order);
        parts.push({
          html: this.node(kid, depth + 1, inner, kidExpected, impliedId),
          bare: false,
          inline: isInlineName(elementName(kid, modes)),
        });
      }
      previous = kid;
      previousBare = bare;
    }

    if (node.text !== undefined) attrs += stringAttr("data-text", node.text);
    attrs += this.propAttrs(node);

    const open = `<${name}${attrs}>`;
    if (VOID.has(name)) return open;
    const close = `</${name}>`;
    if (parts.length === 0) return open + close;

    // Text decides the layout. Inside <pre>, or where text runs between inline elements
    // only, nothing may be added: every character is content.
    if (inner || (hasBare && parts.every((p) => p.inline))) {
      const body = parts.map((p) => p.html).join("");
      // The parser drops one line feed right after <pre>; write the one it will eat.
      const eaten = EATS_NEWLINE.has(name) && parts[0]!.bare && body.startsWith("\n");
      return `${open}${eaten ? "\n" : ""}${body}${close}`;
    }

    // Otherwise one element per line. A line break is only safe where the reader takes it
    // for layout: not next to text, and not between two pieces of inline content (two
    // inline elements, or one and the edge of an inline parent), where it reads as a space.
    const selfInline = isInlineName(name);
    const pad = `\n${"  ".repeat(depth + 1)}`;
    const first = parts[0]!;
    const last = parts[parts.length - 1]!;
    let body = first.bare || (selfInline && first.inline) ? "" : pad;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!;
      const before = parts[i - 1];
      if (before && !before.bare && !part.bare && !(before.inline && part.inline)) body += pad;
      body += part.html;
    }
    if (!last.bare && !(selfInline && last.inline)) body += `\n${"  ".repeat(depth)}`;
    return `${open}${body}${close}`;
  }
}

/**
 * One node and everything inside it, written as it is inside its page file. `modes` are
 * the ones its page was verified with, so the markup carries the same guards.
 */
export function writeNode(env: WriteEnv, node: Node, modes: Modes): string {
  return new Writer(env, modes).node(node, 0, false, node.order);
}

function plainHtmlAttrs(value: JsonValue): value is Record<string, string> {
  if (!isMap(value)) return false;
  const entries = Object.entries(value);
  return (
    entries.length > 0 &&
    entries.every(([k, v]) => HTML_ATTR.test(k) && typeof v === "string" && htmlSafe(v))
  );
}

/**
 * The page as an HTML document. `meta` is the part of the page's meta that lives in this
 * file; `stylesheets` are the hrefs to link so the file can be previewed as it is.
 */
export function writeHtml(
  env: WriteEnv,
  page: Page,
  meta: Record<string, JsonValue>,
  stylesheets: string[],
  modes: Modes,
): string {
  const head: string[] = [`<meta charset="utf-8">`];
  const tail: string[] = [];
  const bucket: Record<string, JsonValue> = {};
  let hasBucket = false;
  let htmlAttrs = "";
  let extra: string | undefined;

  const safeTitle = !modes.safeHead && htmlSafe(page.title);
  head.push(`<title>${safeTitle ? escapeText(page.title) : ""}</title>`);
  head.push(`<meta name="cms:page"${attr("content", page.id)}>`);
  if (page.collectionId !== undefined)
    head.push(`<meta name="cms:collection"${attr("content", page.collectionId)}>`);
  if (!safeTitle) head.push(`<meta name="cms:title"${jsonAttr("content", page.title)}>`);

  for (const key of Object.keys(meta).sort()) {
    const value = meta[key]!;
    if (!modes.safeHead) {
      if (key === META_HEAD && typeof value === "string" && value !== "" && fileSafe(value)) {
        extra = value;
        continue;
      }
      if (key === META_HTML && plainHtmlAttrs(value)) {
        for (const name of Object.keys(value).sort()) htmlAttrs += attr(name, value[name]!);
        continue;
      }
      if (
        key !== "" &&
        !key.startsWith("cms:") &&
        htmlSafe(key) &&
        typeof value === "string" &&
        htmlSafe(value)
      ) {
        tail.push(`<meta${attr("name", key)}${attr("content", value)}>`);
        continue;
      }
    }
    Object.defineProperty(bucket, key, { value, enumerable: true });
    hasBucket = true;
  }
  head.push(...tail);
  if (hasBucket) head.push(`<meta name="cms:meta"${jsonAttr("content", bucket)}>`);
  for (const href of stylesheets)
    head.push(`<link rel="stylesheet"${attr("href", href)} data-cms>`);
  if (extra !== undefined) head.push(extra);

  const root = env.doc.nodes[page.rootNodeId];
  const body = root ? new Writer(env, modes).node(root, 0, false, "a0") : "<body></body>";
  return `<!doctype html>\n<html${htmlAttrs}>\n<head>\n${head.join("\n")}\n</head>\n${body}\n</html>\n`;
}
