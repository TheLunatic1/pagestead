import type { BatchStep } from "@pagestead/commands";
import { children } from "@pagestead/doc";
import type { Document } from "@pagestead/schema";
import type { DropTarget } from "./messages.ts";

/**
 * The `node.move` steps that put `ids` (in page order) one after another at `target`,
 * whose index counts the parent's children as they are now.
 */
export function moveSteps(doc: Document, ids: readonly string[], target: DropTarget): BatchStep[] {
  const moving = new Set(ids);
  const siblings = children(doc, target.parentId);
  // The first sibling at or after the spot that stays put: everything lands before it.
  const anchor = siblings.slice(target.index).find((node) => !moving.has(node.id));
  const staying = siblings.filter((node) => !moving.has(node.id));
  const at = anchor ? staying.indexOf(anchor) : staying.length;
  const anchorAt = anchor ? siblings.indexOf(anchor) : siblings.length;
  const place = new Map(siblings.map((node, i) => [node.id, i]));
  return ids.map((id, i) => {
    // Dragged nodes not yet moved that sit before the spot still take up a place there.
    const waiting = ids
      .slice(i + 1)
      .filter((later) => (place.get(later) ?? Number.POSITIVE_INFINITY) < anchorAt).length;
    return {
      name: "node.move",
      input: { id, parentId: target.parentId, index: at + i + waiting },
    };
  });
}
