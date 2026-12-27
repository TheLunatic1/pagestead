import {
  acceptsChildren,
  canDrop,
  type DropContext,
  type DropTarget,
  isSamePlace,
  positionOf,
} from "@pagestead/canvas-protocol";
import { children } from "@pagestead/doc";
import type { Document } from "@pagestead/schema";

export interface LayerRow {
  id: string;
  depth: number;
  expandable: boolean;
  expanded: boolean;
}

/**
 * The children that get rows of their own. Text that is an element's only content is
 * shown on the element's row instead. Comments are part of the page's file, not of the
 * page, so they are listed only on request.
 */
function visibleChildren(doc: Document, id: string, comments: boolean) {
  const all = children(doc, id);
  const kids = comments ? all : all.filter((kid) => kid.kind !== "comment");
  return kids.length === 1 && kids[0]!.kind === "text" ? [] : kids;
}

/** The text shown on an element's own row: its only content, when that is one piece of text. */
export function inlineText(doc: Document, id: string, comments: boolean): string {
  const all = children(doc, id);
  const kids = comments ? all : all.filter((kid) => kid.kind !== "comment");
  return kids.length === 1 && kids[0]!.kind === "text" ? (kids[0]!.text ?? "") : "";
}

/** How many comments a page's file holds. */
export function commentCount(doc: Document, pageId: string): number {
  let count = 0;
  for (const node of Object.values(doc.nodes))
    if (node.kind === "comment" && node.pageId === pageId) count++;
  return count;
}

/**
 * The visible rows of the tree under `rootId`, depth first, honouring what is collapsed.
 * `comments: false` leaves comment nodes out.
 */
export function flattenTree(
  doc: Document,
  rootId: string,
  collapsed: ReadonlySet<string>,
  comments = true,
): LayerRow[] {
  const rows: LayerRow[] = [];
  const visit = (id: string, depth: number) => {
    const kids = visibleChildren(doc, id, comments);
    const expanded = kids.length > 0 && !collapsed.has(id);
    rows.push({ id, depth, expandable: kids.length > 0, expanded });
    if (expanded) for (const kid of kids) visit(kid.id, depth + 1);
  };
  if (doc.nodes[rootId]) visit(rootId, 0);
  return rows;
}

export interface LayerDrop {
  target: DropTarget;
  /** The row the indicator is drawn on, and how. */
  rowId: string;
  mode: "before" | "after" | "inside";
}

/**
 * Where a row dragged over another row would land; `draggedId` is null for something
 * new, dragged in from the Add panel. `fraction` is the pointer's
 * vertical position within the hovered row (0 top, 1 bottom): the outer quarters
 * mean before/after it, the middle means inside it when it can hold children.
 * Returns null when the drop is not allowed or would change nothing.
 */
export function layerDrop(
  doc: Document,
  draggedId: string | null,
  overId: string,
  fraction: number,
  context: DropContext = {},
): LayerDrop | null {
  const over = doc.nodes[overId];
  if (!over || overId === draggedId) return null;
  const container = acceptsChildren(doc, overId, context);
  const mode: LayerDrop["mode"] =
    over.parentId === null || (container && fraction > 0.25 && fraction < 0.75)
      ? "inside"
      : fraction < 0.5
        ? "before"
        : "after";
  let target: DropTarget;
  if (mode === "inside") target = { parentId: overId, index: children(doc, overId).length };
  else {
    const at = positionOf(doc, overId);
    if (!at) return null;
    target = { parentId: at.parentId, index: mode === "before" ? at.index : at.index + 1 };
  }
  if (!canDrop(doc, draggedId, target.parentId, context)) return null;
  if (draggedId !== null && isSamePlace(doc, draggedId, target.parentId, target.index)) return null;
  return { target, rowId: overId, mode };
}
