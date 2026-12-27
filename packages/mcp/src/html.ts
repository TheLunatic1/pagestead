import type { Breakpoint, Document } from "@pagestead/schema";

/** Elements that sit inside a line of text; whitespace next to them is meaningful. */
export const INLINE_TAGS = new Set(
  (
    "a abbr b bdi bdo button cite code data dfn em i img input kbd label mark output q s samp " +
    "select small span strong sub sup time u var wbr"
  ).split(" "),
);

/** Base first, then max-width queries from wide to narrow, then min-width from narrow to wide. */
export function breakpointOrder(doc: Document): Breakpoint[] {
  const rank = (bp: Breakpoint): [number, number] =>
    bp.maxWidth !== undefined
      ? [1, -bp.maxWidth]
      : bp.minWidth !== undefined
        ? [2, bp.minWidth]
        : [0, 0];
  return Object.values(doc.breakpoints).sort((a, b) => {
    const [ga, va] = rank(a);
    const [gb, vb] = rank(b);
    return ga - gb || va - vb || (a.id < b.id ? -1 : 1);
  });
}

export function mediaQuery(bp: Breakpoint): string | undefined {
  const parts: string[] = [];
  if (bp.minWidth !== undefined) parts.push(`(min-width: ${bp.minWidth}px)`);
  if (bp.maxWidth !== undefined) parts.push(`(max-width: ${bp.maxWidth}px)`);
  return parts.length > 0 ? `@media ${parts.join(" and ")}` : undefined;
}
