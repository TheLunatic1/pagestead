import { BASE_BREAKPOINT, type Document, type Node, styleDeclId } from "@pagestead/schema";

export interface StyleOrigin {
  /** The declared value that applies, if any. */
  value: string | undefined;
  /**
   * local: set on this node at the active breakpoint. inherited: set on this node at a
   * wider breakpoint that also applies here. class: from one of the node's classes.
   */
  origin: "local" | "inherited" | "class" | "unset";
  /** Where the value was declared. */
  breakpointId?: string;
  className?: string;
  /**
   * Only when a class is being edited: the selected element does not show the class's
   * value, because its own style or a later class sets the property too.
   */
  overriddenBy?: "element" | "class";
}

/**
 * The breakpoints whose rules apply at `activeId`, most specific first, ending with
 * base: for a max-width breakpoint every wider max-width one, for a min-width
 * breakpoint every narrower min-width one.
 */
export function cascadeBreakpoints(doc: Document, activeId: string): string[] {
  const active = doc.breakpoints[activeId];
  if (!active || activeId === BASE_BREAKPOINT) return [BASE_BREAKPOINT];
  const others = Object.values(doc.breakpoints).filter((bp) => bp.id !== BASE_BREAKPOINT);
  let chain: string[];
  if (active.maxWidth !== undefined && active.minWidth === undefined) {
    chain = others
      .filter((bp) => bp.minWidth === undefined && (bp.maxWidth ?? 0) >= active.maxWidth!)
      .sort((a, b) => a.maxWidth! - b.maxWidth! || (a.id === activeId ? -1 : 1))
      .map((bp) => bp.id);
  } else if (active.minWidth !== undefined && active.maxWidth === undefined) {
    chain = others
      .filter((bp) => bp.maxWidth === undefined && (bp.minWidth ?? Infinity) <= active.minWidth!)
      .sort((a, b) => b.minWidth! - a.minWidth! || (a.id === activeId ? -1 : 1))
      .map((bp) => bp.id);
  } else chain = [activeId];
  return [...chain.filter((id) => id !== BASE_BREAKPOINT), BASE_BREAKPOINT];
}

/** A resolved value with how strong its place in the cascade is (lower wins). */
interface Ranked extends StyleOrigin {
  rank: number;
}

const UNSET: Ranked = { value: undefined, origin: "unset", rank: Number.POSITIVE_INFINITY };

function rankedInSource(
  doc: Document,
  sourceId: string,
  chain: readonly string[],
  state: string,
  property: string,
): Ranked | undefined {
  for (let i = 0; i < chain.length; i++) {
    const bp = chain[i]!;
    const decl = doc.styles[styleDeclId(sourceId, bp, state, property)];
    if (decl)
      return {
        value: decl.value,
        origin: i === 0 ? "local" : "inherited",
        breakpointId: bp,
        rank: i,
      };
  }
  return undefined;
}

function rankedStyle(
  doc: Document,
  node: Node,
  breakpointId: string,
  state: string,
  property: string,
): Ranked {
  const chain = cascadeBreakpoints(doc, breakpointId);
  const own = rankedInSource(doc, node.id, chain, state, property);
  if (own) return own;
  for (let i = node.classes.length - 1; i >= 0; i--) {
    const classId = node.classes[i]!;
    const hit = rankedInSource(doc, classId, chain, state, property);
    if (hit)
      return {
        value: hit.value,
        origin: "class",
        breakpointId: hit.breakpointId,
        className: doc.styleSources[classId]?.name,
        rank: chain.length * (node.classes.length - i) + hit.rank,
      };
  }
  return UNSET;
}

function plain({ rank: _rank, ...origin }: Ranked): StyleOrigin {
  return origin;
}

/**
 * What a property resolves to for a node at a breakpoint and state, and where the
 * value comes from. Mirrors the compiled cascade: a local style beats any class, a
 * later class beats an earlier one, and within a source the narrowest applicable
 * breakpoint wins. A state shows only what is declared for that state.
 */
export function resolveStyle(
  doc: Document,
  node: Node,
  breakpointId: string,
  state: string,
  property: string,
): StyleOrigin {
  return plain(rankedStyle(doc, node, breakpointId, state, property));
}

/**
 * What a property is within one class, for editing the class itself: set at this
 * breakpoint (local), at a wider one (inherited), or not at all. With `node`, also says
 * when that element would not show the value because its own style or a later class
 * sets the property too.
 */
export function resolveClass(
  doc: Document,
  classId: string,
  node: Node | undefined,
  breakpointId: string,
  state: string,
  property: string,
): StyleOrigin {
  const chain = cascadeBreakpoints(doc, breakpointId);
  const hit = rankedInSource(doc, classId, chain, state, property);
  const origin: StyleOrigin = hit ? plain(hit) : { value: undefined, origin: "unset" };
  if (!node) return origin;
  if (rankedInSource(doc, node.id, chain, state, property))
    return { ...origin, overriddenBy: "element" };
  const at = node.classes.indexOf(classId);
  for (let i = node.classes.length - 1; i > at && at >= 0; i--)
    if (rankedInSource(doc, node.classes[i]!, chain, state, property))
      return { ...origin, overriddenBy: "class" };
  return origin;
}

/** Picks one side out of a shorthand's value; undefined when the value has no such part. */
export type ShorthandPart = (value: string) => string | undefined;

function strongerSide(
  long: Ranked | undefined,
  short: Ranked | undefined,
  longhand: string,
  shorthand: string,
  part: ShorthandPart,
): Ranked {
  const fromShort = short?.value === undefined ? undefined : { ...short, value: part(short.value) };
  if (!fromShort || fromShort.value === undefined) return long ?? UNSET;
  if (!long || long.value === undefined) return fromShort;
  if (fromShort.rank !== long.rank) return fromShort.rank < long.rank ? fromShort : long;
  // In one rule, declarations are printed sorted by name and the later one wins.
  return shorthand > longhand ? fromShort : long;
}

/**
 * The value of one side of a shorthand (`border-top-width` under `border-width`) for a
 * node: the longhand, or the matching part of the shorthand, whichever wins the cascade.
 */
export function resolveSide(
  doc: Document,
  node: Node,
  breakpointId: string,
  state: string,
  longhand: string,
  shorthand: string,
  part: ShorthandPart,
): StyleOrigin {
  return plain(
    strongerSide(
      rankedStyle(doc, node, breakpointId, state, longhand),
      rankedStyle(doc, node, breakpointId, state, shorthand),
      longhand,
      shorthand,
      part,
    ),
  );
}

/** `resolveSide` within one class, for editing the class itself. */
export function resolveClassSide(
  doc: Document,
  classId: string,
  breakpointId: string,
  state: string,
  longhand: string,
  shorthand: string,
  part: ShorthandPart,
): StyleOrigin {
  const chain = cascadeBreakpoints(doc, breakpointId);
  return plain(
    strongerSide(
      rankedInSource(doc, classId, chain, state, longhand),
      rankedInSource(doc, classId, chain, state, shorthand),
      longhand,
      shorthand,
      part,
    ),
  );
}

/** What several elements have in common for one property. */
export interface MergedOrigin extends StyleOrigin {
  /** The elements do not agree on the value. */
  mixed: boolean;
}

export function mergeOrigins(origins: readonly StyleOrigin[]): MergedOrigin {
  const [first, ...rest] = origins;
  if (!first) return { value: undefined, origin: "unset", mixed: false };
  // "Set here" as soon as it is on one of them, so that reset stays within reach.
  const local = origins.find((origin) => origin.origin === "local");
  const anywhere = origins.find((origin) => origin.origin !== "unset");
  if (rest.every((other) => other.value === first.value)) {
    if (rest.every((other) => other.origin === first.origin)) return { ...first, mixed: false };
    return { ...(local ?? anywhere ?? first), mixed: false };
  }
  return { value: undefined, origin: (local ?? anywhere ?? first).origin, mixed: true };
}

/**
 * Declarations of one style source (a node's own style, or a class) at exactly this
 * breakpoint and state, sorted by property.
 */
export function localDeclarations(
  doc: Document,
  sourceId: string,
  breakpointId: string,
  state: string,
): { property: string; value: string }[] {
  const prefix = `${sourceId}|${breakpointId}|${state}|`;
  const out: { property: string; value: string }[] = [];
  for (const [id, decl] of Object.entries(doc.styles))
    if (id.startsWith(prefix)) out.push({ property: decl.property, value: decl.value });
  return out.sort((a, b) => (a.property < b.property ? -1 : 1));
}

/**
 * The viewport width that shows a breakpoint: a familiar device width when one
 * falls inside the breakpoint's range, otherwise its edge.
 */
export function frameWidth(doc: Document, breakpointId: string): number {
  const bps = Object.values(doc.breakpoints);
  const bp = doc.breakpoints[breakpointId];
  const widestMax = Math.max(0, ...bps.map((b) => b.maxWidth ?? 0));
  if (!bp || (bp.maxWidth === undefined && bp.minWidth === undefined))
    return Math.max(1280, widestMax + 289);
  const upper = bp.maxWidth ?? Infinity;
  const narrower = bps
    .filter((b) => b.maxWidth !== undefined && b.minWidth === undefined && b.maxWidth < upper)
    .map((b) => b.maxWidth!);
  const lower = Math.max(
    bp.minWidth ?? 1,
    bp.maxWidth !== undefined ? Math.max(0, ...narrower) + 1 : 1,
  );
  for (const preset of [1440, 1280, 1024, 768, 390])
    if (preset >= lower && preset <= upper) return preset;
  return Number.isFinite(upper) ? upper : lower;
}
