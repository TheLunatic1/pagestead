import { isLeafKind } from "@pagestead/doc";
import { isId, type JsonValue, leafNodeId, type Node, NodeKind } from "@pagestead/schema";
import { type DefaultTreeAdapterTypes as Html, parse } from "parse5";
import {
  BIND_PREFIX,
  COMMENT_NOTE,
  inferKind,
  isInlineName,
  isWrapper,
  META_HEAD,
  META_HTML,
  PRESERVE,
  RESERVED_ATTRS,
  WS_ONLY,
} from "./html-shared.ts";
import { CLASS_NAME_RE, isMap, nextOrder, parseJson, SourceError, setKey } from "./util.ts";

/** A node as written in the file, before ids and order keys are settled. */
export interface IrNode {
  /** The id stated in the file, if it is a valid one. */
  id?: string;
  /** The order key stated in the file. */
  order?: string;
  line: number;
  /** Element name, "#text" for bare text, "#comment" for a comment. Part of the seed for a derived id. */
  name: string;
  kind: NodeKind;
  /** The file states the kind (`data-kind`), so the element name decides nothing. */
  kindStated?: true;
  tag?: string;
  text?: string;
  props: Record<string, JsonValue>;
  bindings: Record<string, string>;
  /** Class names from `class`, or class ids from `data-classes`. */
  classNames?: string[];
  classIds?: string[];
  children: IrNode[];
}

export interface IrPage {
  file: string;
  id?: string;
  title: string;
  collectionId?: string;
  meta: Record<string, JsonValue>;
  root: IrNode;
}

// Truncated files. Other parse errors are recovered from the way browsers do.
const FATAL = new Set([
  "eof-in-tag",
  "eof-in-comment",
  "eof-in-cdata",
  "eof-in-script-html-comment-like-text",
]);

/** The text of a comment node, from the data of the comment that holds it. */
function commentText(data: string): string {
  if (!data.startsWith(COMMENT_NOTE)) return data;
  try {
    const value: unknown = JSON.parse(data.slice(COMMENT_NOTE.length));
    return typeof value === "string" ? value : data;
  } catch {
    // Not the writer's: a comment that merely starts with the same word.
    return data;
  }
}

function isComment(node: Html.Node): node is Html.CommentNode {
  return node.nodeName === "#comment";
}

function isElement(node: Html.Node | undefined): node is Html.Element {
  return node !== undefined && "tagName" in node;
}

function isText(node: Html.Node): node is Html.TextNode {
  return node.nodeName === "#text";
}

function lineOf(node: Html.Node): number {
  return node.sourceCodeLocation?.startLine ?? 1;
}

function attrName(attr: { name: string; prefix?: string }): string {
  return attr.prefix ? `${attr.prefix}:${attr.name}` : attr.name;
}

class Reader {
  constructor(
    private readonly file: string,
    private readonly html: string,
  ) {}

  fail(node: Html.Node, reason: string): never {
    throw new SourceError(this.file, lineOf(node), reason);
  }

  /** `disabled` and `disabled=""` are different values (true and ""), told apart in the source. */
  private isBare(el: Html.Element, name: string): boolean {
    const at = el.sourceCodeLocation?.attrs?.[name.toLowerCase()];
    return at !== undefined && !this.html.slice(at.startOffset, at.endOffset).includes("=");
  }

  private json(el: Html.Element, name: string, text: string): JsonValue {
    const at = el.sourceCodeLocation?.attrs?.[name];
    return parseJson(text, this.file, at?.startLine ?? lineOf(el), name);
  }

  element(el: Html.Element, preserve: boolean, isRoot: boolean): IrNode {
    const raw = new Map<string, string>();
    const plain: [string, JsonValue][] = [];
    const bindings: Record<string, string> = {};
    for (const attr of el.attrs) {
      const name = attrName(attr);
      if (RESERVED_ATTRS.has(name)) raw.set(name, attr.value);
      else if (name.startsWith(BIND_PREFIX))
        setKey(bindings, name.slice(BIND_PREFIX.length), attr.value);
      else plain.push([name, this.isBare(el, name) ? true : attr.value]);
    }

    /** A string held either directly or, when it has characters HTML cannot carry, as JSON. */
    const stringAttr = (name: string): string | undefined => {
      const encoded = raw.get(`${name}-json`);
      if (encoded === undefined) return raw.get(name);
      const value = this.json(el, `${name}-json`, encoded);
      if (typeof value !== "string") this.fail(el, `${name}-json must be a JSON string`);
      return value;
    };

    const name = el.tagName;
    const node: IrNode = {
      line: lineOf(el),
      name,
      kind: inferKind(name),
      props: {},
      bindings,
      children: [],
    };

    const id = raw.get("data-n");
    if (id !== undefined && isId(id)) node.id = id;
    const order = stringAttr("data-o");
    if (order !== undefined && order !== "") node.order = order;

    const kind = raw.get("data-kind");
    if (kind !== undefined) {
      const parsed = NodeKind.safeParse(kind);
      if (!parsed.success) this.fail(el, `unknown data-kind "${kind}"`);
      node.kind = parsed.data;
      node.kindStated = true;
    }
    const tag = stringAttr("data-tag");
    if (tag !== undefined) node.tag = tag;
    else if (isRoot ? !raw.has("data-notag") : !isWrapper(name)) node.tag = name;

    const propsJson = raw.get("data-props");
    if (propsJson !== undefined) {
      const value = this.json(el, "data-props", propsJson);
      if (!isMap(value)) this.fail(el, "data-props must be a JSON object");
      for (const [key, item] of Object.entries(value)) setKey(node.props, key, item);
    }
    for (const [key, value] of plain) setKey(node.props, key, value);

    const bindingsJson = raw.get("data-bindings");
    if (bindingsJson !== undefined) {
      const value = this.json(el, "data-bindings", bindingsJson);
      if (!isMap(value)) this.fail(el, "data-bindings must be a JSON object");
      for (const [key, item] of Object.entries(value)) {
        if (typeof item !== "string") this.fail(el, "data-bindings values must be strings");
        if (!Object.hasOwn(bindings, key)) setKey(bindings, key, item);
      }
    }

    const classesJson = raw.get("data-classes");
    const classAttr = raw.get("class");
    if (classesJson !== undefined) {
      const value = this.json(el, "data-classes", classesJson);
      if (!Array.isArray(value) || !value.every((v) => typeof v === "string" && isId(v)))
        this.fail(el, "data-classes must be a JSON array of class ids");
      node.classIds = value as string[];
    }
    if (classAttr !== undefined) {
      const names = classAttr.split(/[ \t\n\f\r]+/).filter((n) => n !== "");
      // Utility-framework names such as "md:flex" cannot be classes of the model; the
      // attribute then stays an ordinary prop so nothing is lost.
      if (classesJson !== undefined || !names.every((n) => CLASS_NAME_RE.test(n)))
        setKey(node.props, "class", classAttr);
      else node.classNames = names;
    }

    const text = stringAttr("data-text");
    const inside: Html.ChildNode[] =
      el.tagName === "template" && "content" in el
        ? (el as Html.Template).content.childNodes
        : el.childNodes;
    const kids: Html.ChildNode[] = inside;

    if (isLeafKind(node.kind)) {
      let content = "";
      for (const child of kids) {
        // The node is a string; a comment inside its element has nowhere to go.
        if (isComment(child)) continue;
        if (!isText(child)) this.fail(child, `a ${node.kind} node cannot contain elements`);
        content += child.value;
      }
      node.text = text ?? content;
      return node;
    }
    if (text !== undefined) node.text = text;

    const preserveInside = preserve || PRESERVE.has(name);
    for (let i = 0; i < kids.length; i++) {
      const child = kids[i]!;
      if (isElement(child)) {
        node.children.push(this.element(child, preserveInside, false));
        continue;
      }
      if (isComment(child)) {
        node.children.push({
          line: lineOf(child),
          name: "#comment",
          kind: "comment",
          text: commentText(child.data),
          props: {},
          bindings: {},
          children: [],
        });
        continue;
      }
      if (!isText(child)) continue;
      let value = child.value;
      if (!preserveInside) {
        // White space after </body> is appended to the body by the parser; it is never content.
        if (isRoot && i === kids.length - 1) value = value.replace(/[ \t\n\f\r]+$/, "");
        if (value === "") continue;
        if (WS_ONLY.test(value) && value.includes("\n")) {
          // A line break renders as a space when it has inline content on both sides: an
          // inline sibling, or, at either end, the edge of an inline parent. Anywhere else
          // it is indentation.
          const inlineSide = (side: Html.ChildNode | undefined) =>
            side === undefined ? isInlineName(name) : isElement(side) && isInlineName(side.tagName);
          const significant = inlineSide(kids[i - 1]) && inlineSide(kids[i + 1]);
          if (!significant) continue;
          value = " ";
        }
      }
      node.children.push({
        line: lineOf(child),
        name: "#text",
        kind: "text",
        text: value,
        props: {},
        bindings: {},
        children: [],
      });
    }
    return node;
  }

  page(document: Html.Document): IrPage {
    const html = document.childNodes.find(
      (n): n is Html.Element => isElement(n) && n.tagName === "html",
    );
    const head = html?.childNodes.find(
      (n): n is Html.Element => isElement(n) && n.tagName === "head",
    );
    const body = html?.childNodes.find(
      (n): n is Html.Element => isElement(n) && n.tagName === "body",
    );
    if (!html || !body) throw new SourceError(this.file, 1, "the page has no <body>");

    const page: IrPage = {
      file: this.file,
      title: "",
      meta: {},
      root: this.element(body, false, true),
    };
    let bucket: Record<string, JsonValue> = {};
    let titleJson: string | undefined;
    let sawTitle = false;
    const named = new Map<string, string>();
    const extra: string[] = [];

    for (const child of head?.childNodes ?? []) {
      if (isText(child)) continue;
      const at = child.sourceCodeLocation;
      const keep = () => {
        if (at) extra.push(this.html.slice(at.startOffset, at.endOffset));
      };
      if (!isElement(child)) {
        if (child.nodeName === "#comment") keep();
        continue;
      }
      const attrs = new Map(child.attrs.map((a) => [attrName(a), a.value]));
      // The writer's own stylesheet links and charset: derived, not data.
      if (attrs.has("data-cms")) continue;
      if (child.tagName === "title" && !sawTitle) {
        sawTitle = true;
        page.title = child.childNodes.map((n) => (isText(n) ? n.value : "")).join("");
        continue;
      }
      if (child.tagName === "meta") {
        if (attrs.has("charset") && attrs.size === 1) continue;
        const name = attrs.get("name");
        const simple = [...attrs.keys()].every((k) => k === "name" || k === "content");
        if (name !== undefined && simple && !named.has(name)) {
          const content = attrs.get("content") ?? "";
          named.set(name, content);
          if (name === "cms:page") {
            if (isId(content)) page.id = content;
          } else if (name === "cms:collection") {
            if (isId(content)) page.collectionId = content;
          } else if (name === "cms:title") {
            const value = parseJson(content, this.file, lineOf(child), "cms:title");
            if (typeof value !== "string") this.fail(child, "cms:title must be a JSON string");
            titleJson = value;
          } else if (name === "cms:meta") {
            const value = parseJson(content, this.file, lineOf(child), "cms:meta");
            if (!isMap(value)) this.fail(child, "cms:meta must be a JSON object");
            bucket = value;
          } else setKey(page.meta, name, content);
          continue;
        }
      }
      keep();
    }

    if (titleJson !== undefined) page.title = titleJson;
    // Readable forms win over the JSON bucket when a hand edit leaves both.
    for (const [key, value] of Object.entries(bucket))
      if (!Object.hasOwn(page.meta, key)) setKey(page.meta, key, value);
    if (extra.length > 0) setKey(page.meta, META_HEAD, extra.join("\n"));
    if (html.attrs.length > 0) {
      const attrs: Record<string, JsonValue> = {};
      for (const attr of html.attrs) setKey(attrs, attrName(attr), attr.value);
      setKey(page.meta, META_HTML, attrs);
    }
    return page;
  }
}

/** Read one page file. `html` must already use LF line endings. */
export function readHtml(file: string, html: string): IrPage {
  let fatal: SourceError | undefined;
  const document = parse(html, {
    sourceCodeLocationInfo: true,
    // With scripting off, <noscript> holds elements that can be edited like any others.
    scriptingEnabled: false,
    onParseError(error) {
      if (!fatal && FATAL.has(error.code))
        fatal = new SourceError(file, error.startLine, `malformed HTML (${error.code})`);
    },
  });
  if (fatal) throw fatal;
  return new Reader(file, html).page(document);
}

/** Every id stated in the page, in document order. */
export function statedIds(node: IrNode, out: string[] = []): string[] {
  if (node.id !== undefined) out.push(node.id);
  for (const child of node.children) statedIds(child, out);
  return out;
}

export interface Assign {
  /**
   * Settle the id of a node: the stated one if it is still free; otherwise `natural` (the
   * id a text or comment node has by default) if that is given and free; otherwise one
   * derived from `seed`.
   */
  nodeId(stated: string | undefined, seed: string, natural?: string): string;
  /** The id of the class with this name, creating the class if the site has none. */
  classId(name: string): string;
  /** False for an id in `data-classes` that no class has; such an entry is dropped. */
  hasClass(id: string): boolean;
  /** True for the tag of a component of this site: such an element is an instance. */
  componentTag?(tag: string): boolean;
}

/** Turn a page's tree into node records. Returns the root node's id. */
export function buildNodes(
  page: IrPage,
  pageId: string,
  assign: Assign,
  out: Record<string, Node>,
): string {
  const build = (ir: IrNode, parentId: string | null, id: string, order: string) => {
    const node: Node = {
      id,
      pageId,
      parentId,
      order,
      kind:
        ir.kind === "element" &&
        !ir.kindStated &&
        parentId !== null &&
        ir.tag !== undefined &&
        assign.componentTag?.(ir.tag)
          ? "component"
          : ir.kind,
      props: ir.props,
      bindings: ir.bindings,
      classes:
        ir.classIds?.filter((classId) => assign.hasClass(classId)) ??
        (ir.classNames ?? []).map((name) => assign.classId(name)),
    };
    if (ir.tag !== undefined) node.tag = ir.tag;
    if (ir.text !== undefined) node.text = ir.text;
    out[id] = node;

    const seen = new Map<string, number>();
    let previous: { id: string; order: string } | null = null;
    for (const child of ir.children) {
      const nth = seen.get(child.name) ?? 0;
      seen.set(child.name, nth + 1);
      const seed = `${id}|${child.name}|${nth}`;
      // The file's sequence is the truth. A stated key that would sort this child before
      // its previous sibling (an element moved by hand) is replaced.
      const after: boolean =
        child.order !== undefined && (previous === null || previous.order < child.order);
      const fallback = nextOrder(previous?.order ?? null);
      let childId: string;
      let childOrder: string;
      if (child.id === undefined && isLeafKind(child.kind)) {
        // Text and comments are written without an id when it is the one they are
        // created with: parent and order key. So the order is settled first.
        childOrder = after ? child.order! : fallback;
        childId = assign.nodeId(undefined, seed, leafNodeId(id, childOrder));
      } else {
        childId = assign.nodeId(child.id, seed);
        const tied =
          child.order !== undefined &&
          previous !== null &&
          previous.order === child.order &&
          previous.id < childId;
        childOrder = after || tied ? child.order! : fallback;
      }
      build(child, id, childId, childOrder);
      previous = { id: childId, order: childOrder };
    }
  };
  const rootId = assign.nodeId(page.root.id, `${pageId}|body`);
  build(page.root, null, rootId, page.root.order ?? "a0");
  return rootId;
}
