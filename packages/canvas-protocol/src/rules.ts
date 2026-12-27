import {
  children,
  collectionOf,
  componentOf,
  entryScope,
  fieldOf,
  isAncestor,
  isLeafKind,
  listQuery,
  masterOf,
} from "@pagestead/doc";
import type { Document, Node } from "@pagestead/schema";

/** Elements that can never have children. */
export const VOID_TAGS: ReadonlySet<string> = new Set(
  "area base br col embed hr img input link meta param source track wbr".split(" "),
);

/**
 * Elements that hold text or their own kind of content. They are valid HTML parents,
 * but dropping a section inside a heading is never what someone dragging means.
 */
const LEAF_TAGS: ReadonlySet<string> = new Set(
  "h1 h2 h3 h4 h5 h6 p span button label textarea select option strong em small b i u code pre script style title svg video audio iframe canvas picture summary".split(
    " ",
  ),
);

/** Containers only while they hold no bare text (a text link stays a leaf; a card link is a box). */
const MIXED_TAGS: ReadonlySet<string> = new Set([
  "a",
  "li",
  "blockquote",
  "figcaption",
  "td",
  "th",
]);

export function isRoot(node: Node): boolean {
  return node.parentId === null;
}

/** True for the node that holds an instance's content for one slot of its component. */
export function isSlotFill(doc: Document, node: Node | undefined): boolean {
  return (
    node?.kind === "slot" &&
    node.parentId !== null &&
    componentOf(doc, doc.nodes[node.parentId]) !== undefined
  );
}

/** What the drop rules need to know beyond the document. */
export interface DropContext {
  /** Tags of the code components that draw their children (see `slotTags`). */
  slots?: ReadonlySet<string>;
}

/** Whether things may be dropped into this node. */
export function acceptsChildren(doc: Document, id: string, context: DropContext = {}): boolean {
  const node = doc.nodes[id];
  if (!node) return false;
  // Around a component's own element there is only the frame it is edited in.
  if (node.parentId === null && masterOf(doc, node)) return false;
  // A code component holds page elements only where its code draws `children`. One that
  // already has some keeps accepting them, so they can always be reordered or dragged out.
  if (node.kind === "code-component")
    return (context.slots?.has(node.tag ?? "") ?? false) || children(doc, id).length > 0;
  // What an instance holds for one of its component's slots is the instance's own content.
  if (isSlotFill(doc, node)) return true;
  // A list of entries holds the design of one: beside it a second would be repeated too,
  // so things go into the design or around the list.
  if (node.kind === "collection-list")
    return !children(doc, id).some((kid) => !isLeafKind(kid.kind));
  if (node.kind !== "element") return false;
  const tag = (node.tag ?? "div").toLowerCase();
  if (VOID_TAGS.has(tag) || LEAF_TAGS.has(tag)) return false;
  if (MIXED_TAGS.has(tag)) return !children(doc, id).some((child) => child.kind === "text");
  return true;
}

/**
 * Whether `draggedId` (null for something new) may be dropped into `parentId`:
 * never into itself or its own descendants, a text node, a void or text element,
 * or another page; and the page root never moves.
 */
export function canDrop(
  doc: Document,
  draggedId: string | null,
  parentId: string,
  context: DropContext = {},
): boolean {
  if (!acceptsChildren(doc, parentId, context)) return false;
  if (draggedId === null) return true;
  const dragged = doc.nodes[draggedId];
  const parent = doc.nodes[parentId];
  if (!dragged || !parent || isRoot(dragged)) return false;
  // A slot's place is given by the component; only what is inside it moves.
  if (isSlotFill(doc, dragged)) return false;
  if (dragged.pageId !== parent.pageId) return false;
  return draggedId !== parentId && !isAncestor(doc, draggedId, parentId);
}

/** Inline elements that sit inside a run of text and are edited along with it. */
const PHRASING_TAGS: ReadonlySet<string> = new Set(
  "a abbr b cite code del dfn em i ins kbd mark q s samp small span strong sub sup u var".split(
    " ",
  ),
);

const NO_TEXT_TAGS: ReadonlySet<string> = new Set([
  "script",
  "style",
  "textarea",
  "select",
  "svg",
  "iframe",
  "video",
  "audio",
  "canvas",
  "picture",
]);

const tagOf = (node: Node): string => (node.tag ?? "div").toLowerCase();

const isBreak = (node: Node): boolean => node.kind === "element" && tagOf(node) === "br";

/**
 * Whether a child of a text container is edited as part of the container's text: a
 * phrasing element holding nothing but text, line breaks and more of the same. Anything
 * else inside editable text (an icon, an image, a component) is kept out of reach of the
 * caret, so typing can never damage it.
 */
export function isInlineEditable(doc: Document, id: string): boolean {
  const node = doc.nodes[id];
  if (node?.kind !== "element" || !PHRASING_TAGS.has(tagOf(node))) return false;
  return children(doc, id).every(
    (kid) => isLeafKind(kid.kind) || isBreak(kid) || isInlineEditable(doc, kid.id),
  );
}

const ENTRY_TEXT = /\{\s*entry\./;
const ENTRY_FIELD = /^\s*\{\s*entry\.([A-Za-z]\w*)\s*\}\s*$/;

/**
 * The field whose words an element shows and nothing else, when they are plain words. To
 * type in such an element is to write in the entry, not on the page.
 */
export function editedField(doc: Document, id: string): string | undefined {
  const kids = children(doc, id);
  const text = kids.length === 1 && kids[0]!.kind === "text" ? kids[0]!.text : undefined;
  const name = ENTRY_FIELD.exec(text ?? "")?.[1];
  const collection = name === undefined ? undefined : entryScope(doc, id);
  const type = collection && fieldOf(collection, name!)?.type;
  return type === "text" || type === "longtext" ? name : undefined;
}

/**
 * Whether the element's text can be edited in place: it holds text directly, perhaps
 * with line breaks and inline elements around it, or it is an empty text element. Text
 * with a field in it is shown filled in, and typing over that would lose the field; only
 * an element that is one field whole is open, for the entry's sake.
 */
export function isTextEditable(doc: Document, id: string): boolean {
  const node = doc.nodes[id];
  if (node?.kind !== "element" || isRoot(node)) return false;
  const tag = tagOf(node);
  if (VOID_TAGS.has(tag) || NO_TEXT_TAGS.has(tag)) return false;
  const textTag = LEAF_TAGS.has(tag) || MIXED_TAGS.has(tag);
  const kids = children(doc, id).filter((kid) => kid.kind !== "comment");
  if (kids.some((kid) => ENTRY_TEXT.test(kid.text ?? "")))
    return editedField(doc, id) !== undefined;
  if (kids.length === 0) return textTag;
  if (kids.length === 1 && kids[0]!.kind === "text") return true;
  // Whitespace between child elements (indentation in the page file) is not content.
  if (kids.some((kid) => kid.kind === "text" && (kid.text ?? "").trim() !== "")) return true;
  return textTag && kids.every((kid) => isBreak(kid) || isInlineEditable(doc, kid.id));
}

/** True when the element's content is one piece of text or nothing: safe to replace whole. */
export function isPlainText(doc: Document, id: string): boolean {
  const kids = children(doc, id);
  return kids.length === 0 || (kids.length === 1 && kids[0]!.kind === "text");
}

/**
 * The element a double-click on `id` edits: a word in bold inside a paragraph belongs to
 * the paragraph's text, so the paragraph is what opens.
 */
export function textEditTarget(doc: Document, id: string): string {
  let target = id;
  for (;;) {
    const parentId = doc.nodes[target]?.parentId;
    if (!parentId || !isInlineEditable(doc, target) || !isTextEditable(doc, parentId)) break;
    if (!children(doc, parentId).some((kid) => kid.kind === "text" && (kid.text ?? "").trim()))
      break;
    target = parentId;
  }
  return target;
}

/** Elements whose text is one line by nature: Enter finishes the edit. */
const SINGLE_LINE_TAGS: ReadonlySet<string> = new Set([
  "button",
  "a",
  "label",
  "summary",
  "option",
  "legend",
]);

/** Elements that hold running text: Enter starts a new line in them. */
const BLOCK_TEXT_TAGS: ReadonlySet<string> = new Set(
  "p div li blockquote td th h1 h2 h3 h4 h5 h6 dd dt figcaption pre section article aside header footer main address caption".split(
    " ",
  ),
);

/**
 * What Enter does while editing an element's text. "multi": it adds a line break.
 * "single": it finishes the edit. `whiteSpace` is the element's computed `white-space`.
 */
export function textEditMode(doc: Document, id: string, whiteSpace: string): "single" | "multi" {
  const node = doc.nodes[id];
  if (!node) return "single";
  const tag = tagOf(node);
  if (SINGLE_LINE_TAGS.has(tag)) return "single";
  const phrasing = PHRASING_TAGS.has(tag);
  for (let up = node.parentId; up; up = doc.nodes[up]?.parentId ?? null) {
    const above = doc.nodes[up];
    if (!above) break;
    const aboveTag = tagOf(above);
    // A label inside a button or a text link is part of that one line; a card that
    // happens to be a link still holds ordinary paragraphs.
    if (SINGLE_LINE_TAGS.has(aboveTag) && (aboveTag !== "a" || phrasing)) return "single";
  }
  if (/^(pre|pre-wrap|pre-line|break-spaces)$/.test(whiteSpace.trim())) return "multi";
  return BLOCK_TEXT_TAGS.has(tag) ? "multi" : "single";
}

const NAMES: Record<string, string> = {
  body: "Page",
  section: "Section",
  header: "Header",
  footer: "Footer",
  nav: "Nav",
  main: "Main",
  article: "Article",
  aside: "Aside",
  div: "Box",
  h1: "Heading 1",
  h2: "Heading 2",
  h3: "Heading 3",
  h4: "Heading 4",
  h5: "Heading 5",
  h6: "Heading 6",
  p: "Paragraph",
  span: "Text",
  a: "Link",
  button: "Button",
  img: "Image",
  ul: "List",
  ol: "List",
  li: "List item",
  hr: "Divider",
  form: "Form",
  input: "Input",
  textarea: "Textarea",
  label: "Label",
  details: "Details",
  summary: "Summary",
  blockquote: "Quote",
  figure: "Figure",
};

/** A short human name for a node: "Section", "Heading 1", "Text". */
export function nodeLabel(doc: Document, id: string): string {
  const node = doc.nodes[id];
  if (!node) return "";
  if (node.kind === "text") return "Text";
  if (node.kind === "comment") return "Comment";
  if (node.kind === "html-block") return "HTML";
  const component = componentOf(doc, node);
  if (component) return component.name;
  if (node.parentId === null) {
    const master = masterOf(doc, node);
    if (master) return master.name;
  }
  if (node.kind === "collection-list") {
    const list = listQuery(node);
    const collection = list && collectionOf(doc, list.collectionId);
    return collection ? `List of ${collection.name}` : "List of entries";
  }
  if (isSlotFill(doc, node)) return `Slot: ${String(node.props.name ?? "")}`;
  const tag = (node.tag ?? "div").toLowerCase();
  const className = node.classes.map((c) => doc.styleSources[c]?.name).find(Boolean);
  const name = NAMES[tag] ?? tag;
  return className ? `${name}.${className}` : name;
}

/** Where a drop lands, read outwards-in: "Section › Columns". */
export function dropLabel(doc: Document, parentId: string): string {
  const parent = doc.nodes[parentId];
  if (!parent) return "";
  const own = nodeLabel(doc, parentId);
  return parent.parentId === null || doc.nodes[parent.parentId]?.parentId === null
    ? own
    : `${nodeLabel(doc, parent.parentId)} › ${own}`;
}

/** The parent and index a node currently occupies. */
export function positionOf(
  doc: Document,
  id: string,
): { parentId: string; index: number } | undefined {
  const node = doc.nodes[id];
  if (!node || node.parentId === null) return undefined;
  const index = children(doc, node.parentId).findIndex((child) => child.id === id);
  return { parentId: node.parentId, index };
}

/**
 * `node.move` counts `index` among the siblings without the moving node. This turns an
 * index among ALL current children (what a drop indicator shows) into that form.
 */
export function moveIndex(doc: Document, id: string, parentId: string, index: number): number {
  const at = positionOf(doc, id);
  return at && at.parentId === parentId && at.index < index ? index - 1 : index;
}

/** True when moving `id` to `index` (among all current children) would change nothing. */
export function isSamePlace(doc: Document, id: string, parentId: string, index: number): boolean {
  const at = positionOf(doc, id);
  return !!at && at.parentId === parentId && (index === at.index || index === at.index + 1);
}
