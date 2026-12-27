import { children } from "@pagestead/doc";
import { isBand, type LibraryItem } from "@pagestead/library";
import type { Document } from "@pagestead/schema";

/** Elements that exist to hold other elements. */
const CONTAINERS = new Set([
  "div",
  "section",
  "main",
  "article",
  "aside",
  "header",
  "footer",
  "nav",
  "form",
  "li",
  "figure",
]);

/** A whole section: it sits between the page's sections and never inside a box. */
export function isWholeSection(item: Pick<LibraryItem, "category" | "node">): boolean {
  return (
    item.category === "sections" ||
    (item.category === "mine" && isBand(item.node)) ||
    item.node.tag === "section"
  );
}

/** Items that take the whole width of what holds them: rows, columns, dividers. */
export function fillsWidth(item: Pick<LibraryItem, "group" | "name">): boolean {
  return item.group === "Layout" && item.name !== "Card";
}

/**
 * Where a click on an Add-panel item should put it when an EMPTY container is selected:
 * inside it. A person who has just added a stack or a column and then clicks "Button"
 * means the button to go in the box, not after it. Undefined leaves the place to the
 * Studio's default (after the selection; a whole section between sections).
 */
export function emptyContainerTarget(
  doc: Document,
  selectedId: string | undefined,
  item: Pick<LibraryItem, "category" | "node">,
): { parentId: string; index: number } | undefined {
  if (!selectedId) return undefined;
  const node = doc.nodes[selectedId];
  if (node?.kind !== "element" || node.parentId === null) return undefined;
  if (!CONTAINERS.has((node.tag ?? "div").toLowerCase())) return undefined;
  if (children(doc, selectedId).length > 0) return undefined;
  if (isWholeSection(item)) return undefined;
  return { parentId: selectedId, index: 0 };
}
