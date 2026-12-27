import type { Breakpoint, Document } from "@pagestead/schema";
import { styleDeclId } from "@pagestead/schema";

/** True when breakpoint `outer` applies at every width at which `inner` does. */
function covers(outer: Breakpoint, inner: Breakpoint): boolean {
  return (
    (outer.minWidth ?? 0) <= (inner.minWidth ?? 0) &&
    (outer.maxWidth ?? Number.POSITIVE_INFINITY) >= (inner.maxWidth ?? Number.POSITIVE_INFINITY)
  );
}

const span = (bp: Breakpoint) => (bp.maxWidth ?? Number.POSITIVE_INFINITY) - (bp.minWidth ?? 0);

/**
 * The value written for `property` that applies to a node at a breakpoint and state:
 * its own style first, then its classes from last to first; within one of those the
 * active breakpoint first, then wider ones that still apply. undefined: nothing is written.
 */
export function authoredValue(
  doc: Document,
  nodeId: string,
  breakpointId: string,
  state: string,
  property: string,
): string | undefined {
  const node = doc.nodes[nodeId];
  const active = doc.breakpoints[breakpointId];
  if (!node || !active) return undefined;
  const breakpoints = Object.values(doc.breakpoints)
    .filter((bp) => bp.id === active.id || covers(bp, active))
    .sort((a, b) => (a.id === active.id ? -1 : b.id === active.id ? 1 : span(a) - span(b)));
  const sources = [node.id, ...[...node.classes].reverse()];
  for (const inState of state === "" ? [""] : [state, ""])
    for (const sourceId of sources)
      for (const bp of breakpoints) {
        const decl = doc.styles[styleDeclId(sourceId, bp.id, inState, property)];
        if (decl) return decl.value;
      }
  return undefined;
}
