import { type EditedNode, isInlineEditable } from "@pagestead/canvas-protocol";
import type { Document } from "@pagestead/schema";

/** Marks the one element the canvas has opened for typing. Set and removed here only. */
export const EDITING_ATTR = "data-cms-editing";

/** What one element held when editing began, exactly as React rendered it. */
interface Kept {
  parent: Element;
  nodes: ChildNode[];
  texts: [node: CharacterData, data: string][];
}

/** One element being edited in place. */
export interface TextEdit {
  id: string;
  element: HTMLElement;
  /** What Enter does: add a line break, or finish. */
  mode: "single" | "multi";
  kept: Kept[];
  /** Children the caret is kept out of: anything that is not text, a break or an inline element. */
  islands: HTMLElement[];
  /** The `contenteditable` each touched element had from the page itself; null for none. */
  own: [element: HTMLElement, value: string | null][];
}

function setEditable(edit: TextEdit, element: HTMLElement, value: "true" | "false"): void {
  edit.own.push([element, element.getAttribute("contenteditable")]);
  element.setAttribute("contenteditable", value);
}

function idOf(element: Element): string | undefined {
  return element instanceof HTMLElement || element instanceof SVGElement
    ? element.dataset.n
    : undefined;
}

/**
 * Open `element` for typing. The browser edits the page's own DOM, which React still
 * believes is as it rendered it, so everything that can change is remembered here and
 * `restore` puts it back before React draws again.
 */
export function beginEdit(
  doc: Document,
  id: string,
  element: HTMLElement,
  mode: TextEdit["mode"],
): TextEdit {
  const edit: TextEdit = { id, element, mode, kept: [], islands: [], own: [] };
  const visit = (parent: Element) => {
    const kept: Kept = { parent, nodes: [...parent.childNodes], texts: [] };
    edit.kept.push(kept);
    for (const child of kept.nodes) {
      if (child instanceof CharacterData) kept.texts.push([child, child.data]);
      else if (child instanceof Element) {
        const childId = idOf(child);
        if (child.localName === "br") continue;
        if (childId !== undefined && isInlineEditable(doc, childId)) visit(child);
        else if (child instanceof HTMLElement || child instanceof SVGElement) {
          setEditable(edit, child as HTMLElement, "false");
          edit.islands.push(child as HTMLElement);
        }
      }
    }
  };
  visit(element);
  // Not "plaintext-only": there a line break is a newline character, which shows
  // nowhere unless the element preserves white space. Formatting is refused by hand.
  setEditable(edit, element, "true");
  element.setAttribute(EDITING_ATTR, "");
  return edit;
}

/**
 * Stop the browser editing; the page still shows what was typed. An attribute the page
 * set itself comes back as it was: React would not notice it gone.
 */
export function endEdit(edit: TextEdit): void {
  edit.element.removeAttribute(EDITING_ATTR);
  for (const [element, value] of edit.own) {
    if (value === null) element.removeAttribute("contenteditable");
    else element.setAttribute("contenteditable", value);
  }
}

/** Put back the DOM React rendered: same nodes, same order, same text. */
export function restore(edit: TextEdit): void {
  for (const kept of edit.kept) {
    kept.parent.replaceChildren(...kept.nodes);
    for (const [node, data] of kept.texts) if (node.data !== data) node.data = data;
  }
}

/** What the element holds now. Markup the browser added on its own counts as its content. */
export function readContent(doc: Document, edit: TextEdit): EditedNode[] {
  const islands = new Set<Element>(edit.islands);
  const read = (parent: Node, out: EditedNode[]): EditedNode[] => {
    for (const child of parent.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        out.push({ type: "text", text: (child as Text).data });
        continue;
      }
      if (!(child instanceof Element)) continue;
      const id = idOf(child);
      const known = id !== undefined && doc.nodes[id] !== undefined ? id : undefined;
      if (child.localName === "br")
        out.push(known ? { type: "break", id: known } : { type: "break" });
      else if (known === undefined) read(child, out);
      else if (islands.has(child)) out.push({ type: "element", id: known });
      else out.push({ type: "element", id: known, children: read(child, []) });
    }
    return out;
  };
  const content = read(edit.element, []);
  // The browser closes a last line with a break that draws nothing; after text it is noise.
  const last = content[content.length - 1];
  const before = content[content.length - 2];
  if (last?.type === "break" && last.id === undefined && before && before.type !== "break")
    content.pop();
  return content;
}

/** Text from the clipboard, as the edit takes it: one line where Enter means "done". */
export function pastedText(text: string, mode: TextEdit["mode"]): string {
  const clean = text.replace(/\r\n?/g, "\n");
  return mode === "single" ? clean.replace(/\s*\n\s*/g, " ").trim() : clean;
}

/** `white-space` values under which a newline in the text is a line break on the page. */
export function whiteSpaceOf(style: CSSStyleDeclaration): string {
  const collapse = style.getPropertyValue("white-space-collapse");
  if (/^(preserve|preserve-breaks|break-spaces)$/.test(collapse.trim())) return "pre-wrap";
  return style.whiteSpace;
}
