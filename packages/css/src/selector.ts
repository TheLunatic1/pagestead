import { escapeIdent, escapeString } from "./value.ts";

export type CssMode = "canvas" | "publish";

/** The selector hook the renderer must use so markup and CSS agree in each mode. */
export function nodeSelector(
  nodeId: string,
  mode: CssMode,
): { attr?: [string, string]; className?: string; selector: string } {
  if (mode === "canvas")
    return { attr: ["data-n", nodeId], selector: `[data-n="${escapeString(nodeId)}"]` };
  // A colon cannot occur in a user class name (see StyleSource.name), so this never collides.
  const className = `n:${nodeId}`;
  return { className, selector: `.${escapeIdent(className)}` };
}

/**
 * The hook of a style source that belongs to a component: a node of its master, or such a
 * node in one variant. One element can carry several (its own, its variants', and those of
 * the instance it is the root of), so on the canvas they are words of one attribute.
 * Matching a word weighs the same as `[data-n]` and as a class.
 */
export function componentSelector(
  sourceId: string,
  mode: CssMode,
): { attr?: [string, string]; className?: string; selector: string } {
  if (mode === "canvas")
    return { attr: ["data-c", sourceId], selector: `[data-c~="${escapeString(sourceId)}"]` };
  return nodeSelector(sourceId, mode);
}
