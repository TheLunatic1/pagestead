import { children } from "@pagestead/doc";
import type { Document, Node } from "@pagestead/schema";
import { z } from "zod";
import { isInlineEditable } from "./rules.ts";

/**
 * What an element holds after its text was edited in place, as the canvas read it back
 * from the page: runs of text, line breaks, and the elements that were already there
 * (named by node id). An element without `children` was not open to the caret.
 */
export type EditedNode =
  | { type: "text"; text: string }
  | { type: "break"; id?: string }
  | { type: "element"; id: string; children?: EditedNode[] };

const Id = z.string().min(1).max(40);

export const EditedNode: z.ZodType<EditedNode> = z.lazy(() =>
  z.discriminatedUnion("type", [
    z.object({ type: z.literal("text"), text: z.string().max(200_000) }),
    z.object({ type: z.literal("break"), id: Id.optional() }),
    z.object({
      type: z.literal("element"),
      id: Id,
      children: z.array(EditedNode).max(5000).optional(),
    }),
  ]),
);

export interface TextEditStep {
  name: "node.setText" | "node.insert" | "node.remove";
  input: Record<string, unknown>;
}

/** Browsers type a no-break space where a plain one would collapse; the page wants the plain one. */
const plain = (text: string): string => text.replace(/\u00a0/g, " ");

const isBreakNode = (node: Node): boolean =>
  node.kind === "element" && (node.tag ?? "").toLowerCase() === "br";

/** Adjacent runs of text joined, empty ones dropped. */
function normalize(content: readonly EditedNode[]): EditedNode[] {
  const out: EditedNode[] = [];
  for (const item of content) {
    if (item.type !== "text") {
      out.push(item);
      continue;
    }
    const text = plain(item.text);
    if (text === "") continue;
    const last = out[out.length - 1];
    if (last?.type === "text") out[out.length - 1] = { type: "text", text: last.text + text };
    else out.push({ type: "text", text });
  }
  // An emptied element keeps one line break of the browser's own so the caret has a line.
  if (out.length === 1 && out[0]!.type === "break" && out[0]!.id === undefined) return [];
  return out;
}

/**
 * The smallest set of commands that turns the children of `parentId` into `content`.
 * Returns false when `content` names something that is not where the document has it:
 * nothing can then be said safely about what the user meant.
 */
function diffChildren(
  doc: Document,
  parentId: string,
  content: readonly EditedNode[],
  isTop: boolean,
  steps: TextEditStep[],
): boolean {
  const edited = normalize(content);
  const existing = children(doc, parentId);
  const place = new Map(existing.map((node, index) => [node.id, index]));

  // Elements that were there before anchor the comparison; they can only stay or go.
  const kept = new Set<string>();
  let lastIndex = -1;
  for (const item of edited) {
    if (item.type === "text" || item.id === undefined) continue;
    const index = place.get(item.id);
    const node = doc.nodes[item.id];
    if (index === undefined || !node || node.kind === "text" || node.kind === "comment")
      return false;
    if ((item.type === "break") !== isBreakNode(node)) return false;
    if (index <= lastIndex) return false;
    lastIndex = index;
    kept.add(item.id);
  }

  const removals: TextEditStep[] = [];
  const texts: TextEditStep[] = [];
  const inserts: TextEditStep[] = [];
  const removed = new Set<string>();
  const remove = (id: string) => {
    removed.add(id);
    removals.push({ name: "node.remove", input: { id } });
  };

  // What the caret could reach and is no longer there was deleted. Everything else that
  // is missing (an icon, a component, a comment) was never the text's to delete.
  for (const node of existing) {
    if (node.kind === "text" || node.kind === "comment" || kept.has(node.id)) continue;
    if (isBreakNode(node) || isInlineEditable(doc, node.id)) remove(node.id);
  }

  // Between two anchors, the nth run of text is the nth text node that was there.
  const pairs = new Map<EditedNode, Node>();
  let cursor = 0;
  const pairSegment = (items: readonly EditedNode[], end: number) => {
    const available = existing.slice(cursor, end).filter((node) => node.kind === "text");
    let next = 0;
    for (const item of items) {
      if (item.type !== "text") continue;
      const node = available[next++];
      if (node) pairs.set(item, node);
    }
    for (const node of available.slice(next)) remove(node.id);
    cursor = end;
  };
  let segment: EditedNode[] = [];
  for (const item of edited) {
    if (item.type !== "text" && item.id !== undefined) {
      pairSegment(segment, place.get(item.id)!);
      segment = [];
      cursor++;
    } else segment.push(item);
  }
  pairSegment(segment, existing.length);

  // An element left with nothing in it would be impossible to click into again: keep
  // one text node, empty, where the text was.
  if (isTop && edited.length === 0) {
    const first = existing.find((node) => node.kind === "text");
    if (first) {
      removed.delete(first.id);
      const at = removals.findIndex((step) => step.input.id === first.id);
      if (at >= 0) removals.splice(at, 1);
      if ((first.text ?? "") !== "")
        texts.push({ name: "node.setText", input: { id: first.id, text: "" } });
    }
  }

  // Inserts run after the removals, left to right, so each index is the position the
  // new node has among the children as they are at that moment.
  const order = existing.filter((node) => !removed.has(node.id)).map((node) => node.id);
  let at = 0;
  for (const item of edited) {
    if (item.type === "text") {
      const node = pairs.get(item);
      if (node) {
        if (plain(node.text ?? "") !== item.text)
          texts.push({ name: "node.setText", input: { id: node.id, text: item.text } });
        at = order.indexOf(node.id) + 1;
        continue;
      }
      inserts.push({
        name: "node.insert",
        input: { parentId, index: at, node: { kind: "text", text: item.text } },
      });
      order.splice(at++, 0, "");
    } else if (item.id !== undefined) at = order.indexOf(item.id) + 1;
    else {
      inserts.push({ name: "node.insert", input: { parentId, index: at, node: { tag: "br" } } });
      order.splice(at++, 0, "");
    }
  }

  steps.push(...removals, ...texts, ...inserts);

  for (const item of edited) {
    if (item.type !== "element" || item.children === undefined) continue;
    if (!isInlineEditable(doc, item.id)) continue;
    const inner = normalize(item.children);
    // Bold text with its last letter deleted is no bold text at all.
    if (inner.length === 0 && children(doc, item.id).some((kid) => kid.kind !== "comment")) {
      steps.push({ name: "node.remove", input: { id: item.id } });
      continue;
    }
    if (!diffChildren(doc, item.id, inner, false, steps)) return false;
  }
  return true;
}

/**
 * The commands that record an in-place text edit of element `id`: text nodes changed,
 * added or removed, line breaks as real `<br>` elements, inline elements left exactly as
 * they were unless their own text changed. Run them as one batch. An empty list means
 * nothing changed; null means the edit cannot be mapped onto the document safely.
 */
export function textEditSteps(
  doc: Document,
  id: string,
  content: readonly EditedNode[],
): TextEditStep[] | null {
  const node = doc.nodes[id];
  if (!node || node.kind === "text" || node.kind === "comment") return null;
  const steps: TextEditStep[] = [];
  return diffChildren(doc, id, content, true, steps) ? steps : null;
}

/** The content of an element as the canvas would read it back when nothing was typed. */
export function editedContent(doc: Document, id: string): EditedNode[] {
  const out: EditedNode[] = [];
  for (const kid of children(doc, id)) {
    if (kid.kind === "comment") continue;
    if (kid.kind === "text") out.push({ type: "text", text: kid.text ?? "" });
    else if (isBreakNode(kid)) out.push({ type: "break", id: kid.id });
    else if (isInlineEditable(doc, kid.id))
      out.push({ type: "element", id: kid.id, children: editedContent(doc, kid.id) });
    else out.push({ type: "element", id: kid.id });
  }
  return out;
}
