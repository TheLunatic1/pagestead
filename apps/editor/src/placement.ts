import {
  FREE_CHILD_PROPERTIES,
  FREE_CONTAINER_PROPERTIES,
  FREE_CONTAINER_STYLES,
  FREE_PROP,
  type FreeLayout,
  type FreeSizes,
  isFree,
} from "@pagestead/canvas-protocol";
import type { BatchStep } from "@pagestead/commands";
import { children, isLeafKind } from "@pagestead/doc";
import { BASE_BREAKPOINT, type Document, styleDeclId } from "@pagestead/schema";
import { isBar, type PlacedBox, readingOrder, spread } from "./narrow.ts";
import { cascadeBreakpoints } from "./style-origin.ts";

/**
 * The document side of placing things by position: the steps that make a container free,
 * and the ones that stack it again on a phone, where there is no room to sit side by side.
 */

type Declarations = Record<string, string>;
/** A node of the document, or one an earlier step of the same batch makes. */
type Source = string | { $ref: string };

/** Phones: at most this wide. A tablet still has room for the arrangement. */
const PHONE = 767;
const STACK_GAP = "16px";
/** A row of small things on a phone: beside each other, on two lines where one is too short. */
const BAR: Declarations = {
  display: "flex",
  "flex-wrap": "wrap",
  "align-items": "center",
  "column-gap": "20px",
  "row-gap": "8px",
};
const BAR_PROPERTIES = ["flex-wrap", "align-items", "column-gap"];
const BAR_PADDING = "24px";
/** The space around what is stacked, where the section has none of its own. */
const STACK_PADDING = "24px 20px";

/** What a frozen child may be given on top of its position. */
const SIZE_PROPERTIES = ["width", "min-width", "max-width", "min-height", "height", "aspect-ratio"];

/** The widest breakpoint that only phones match: from there down, free containers stack. */
export function stackBreakpoint(doc: Document): string | undefined {
  return Object.values(doc.breakpoints)
    .filter((bp) => bp.minWidth === undefined && (bp.maxWidth ?? Infinity) <= PHONE)
    .sort((a, b) => b.maxWidth! - a.maxWidth!)[0]?.id;
}

/** Whether what is set at `breakpointId` also applies on a phone. */
function reachesPhones(doc: Document, breakpointId: string): boolean {
  const stack = stackBreakpoint(doc);
  if (stack === undefined || breakpointId === stack) return false;
  const bp = doc.breakpoints[breakpointId];
  if (!bp || breakpointId === BASE_BREAKPOINT) return true;
  return bp.minWidth === undefined && (bp.maxWidth ?? 0) > doc.breakpoints[stack]!.maxWidth!;
}

const declared = (doc: Document, sourceId: string, breakpointId: string, property: string) =>
  doc.styles[styleDeclId(sourceId, breakpointId, "", property)]?.value;

/** The parts of a shorthand value: spaces inside `var()` or `clamp()` do not separate. */
function parts(value: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let part = "";
  for (const char of value.trim()) {
    if (char === "(") depth++;
    if (char === ")") depth--;
    if (depth === 0 && /\s/.test(char)) {
      if (part) out.push(part);
      part = "";
    } else part += char;
  }
  if (part) out.push(part);
  return out;
}

/** The space above and below a container before it is placed by position, as written. */
function ownPadding(
  doc: Document,
  id: string,
  source: string,
  breakpointId: string,
  side: "top" | "bottom",
): string | undefined {
  const at = side === "top" ? 0 : 1;
  const sources = [...new Set([source, id, ...[...(doc.nodes[id]?.classes ?? [])].reverse()])];
  for (const each of sources)
    for (const bp of cascadeBreakpoints(doc, breakpointId)) {
      const long = declared(doc, each, bp, `padding-${side}`);
      if (long !== undefined) return long;
      const block = parts(declared(doc, each, bp, "padding-block") ?? "");
      if (block.length > 0) return block[at] ?? block[0];
      const all = parts(declared(doc, each, bp, "padding") ?? "");
      if (all.length > 0) return (side === "bottom" ? all[2] : undefined) ?? all[0];
    }
  return undefined;
}

/**
 * What a size given to something in a free container means on a phone, where it is one of a
 * stack: a share of the desktop's width would leave a sliver of it.
 */
export function phoneSizeSteps(
  doc: Document,
  id: string,
  source: string,
  breakpointId: string,
  declarations: Declarations,
  options: { text: boolean; size?: { width: number; height: number } | undefined },
): BatchStep[] {
  const stack = stackBreakpoint(doc);
  if (stack === undefined || !reachesPhones(doc, breakpointId)) return [];
  if (!isFree(doc, doc.nodes[id]?.parentId)) return [];
  // Placed by hand there too, or never stacked: its size is its own.
  if (declared(doc, source, stack, "grid-area") !== "auto") return [];
  const { text, size } = options;
  const set: Declarations = {};
  if (declarations.width !== undefined)
    set.width = text || !size ? "auto" : `min(${Math.round(size.width)}px, 100%)`;
  if (declarations.height !== undefined || (!text && declarations.width !== undefined))
    if (text) set.height = "auto";
    else if (size && size.height > 0 && doc.nodes[id]?.tag === "img") {
      set.height = "auto";
      set["aspect-ratio"] = `${Math.round(size.width)} / ${Math.round(size.height)}`;
    }
  if (Object.keys(set).length === 0) return [];
  return [
    {
      name: "style.set",
      input: { sourceId: source, breakpointId: stack, state: "", declarations: set },
    },
  ];
}

/** A `max-width` that keeps the limit it had and never passes the container's own width. */
function withinParent(own: string | undefined): string {
  if (own === undefined || /^[a-z-]+$/i.test(own)) return "100%";
  return own.includes("%") ? own : `min(${own}, 100%)`;
}

/** Steps that remove `properties` from a source at every breakpoint `at` accepts. */
export function unsetSteps(
  doc: Document,
  sourceId: string,
  properties: readonly string[],
  at: (breakpointId: string) => boolean = () => true,
): BatchStep[] {
  const groups = new Map<string, string[]>();
  for (const decl of Object.values(doc.styles)) {
    if (decl.sourceId !== sourceId || !properties.includes(decl.property)) continue;
    if (!at(decl.breakpointId)) continue;
    const key = `${decl.breakpointId}\n${decl.state}`;
    const list = groups.get(key);
    if (list) list.push(decl.property);
    else groups.set(key, [decl.property]);
  }
  return [...groups].map(([key, list]) => {
    const [breakpointId, state] = key.split("\n") as [string, string];
    return { name: "style.unset", input: { sourceId, breakpointId, state, properties: list } };
  });
}

/** Steps that take away everything free position put on a container and its children. */
export function unfreeSteps(doc: Document, id: string): BatchStep[] {
  const stack = stackBreakpoint(doc);
  const steps: BatchStep[] = [
    { name: "node.setProps", input: { id, unset: [FREE_PROP] } },
    ...unsetSteps(doc, id, FREE_CONTAINER_PROPERTIES),
    ...unsetSteps(doc, id, ["row-gap", ...BAR_PROPERTIES], (bp) => bp === stack),
  ];
  for (const kid of children(doc, id)) steps.push(...leaveSteps(doc, kid.id));
  return steps;
}

/** Steps for a node that leaves a free container: its position there means nothing elsewhere. */
export function leaveSteps(doc: Document, id: string): BatchStep[] {
  const stack = stackBreakpoint(doc);
  return [
    ...unsetSteps(doc, id, FREE_CHILD_PROPERTIES),
    ...unsetSteps(doc, id, SIZE_PROPERTIES, (bp) => bp === stack),
  ];
}

export interface PlacedNode {
  source: Source;
  declarations: Declarations;
  /** How big it is, for a node made by an earlier step: the canvas has not measured it. */
  size?: FreeSizes["added"];
}

/**
 * The steps that put nodes into free containers. `freeze`: the containers that become
 * free on the way, as the canvas measured them. `placed`: the nodes and where they go in
 * `containerId`, which may itself be made by an earlier step (`existing` false).
 */
export function placementSteps(
  doc: Document,
  options: {
    breakpointId: string;
    containerId: Source;
    freeze: readonly FreeLayout[];
    placed: readonly PlacedNode[];
    /** What the canvas measured in the container things are put into. */
    sizes?: FreeSizes | undefined;
    /** Nodes that leave the containers they are in now. */
    leaving?: readonly string[];
    /** The style source of a node: the variant being edited, or the node itself. */
    sourceOf(id: string): string;
  },
): BatchStep[] {
  const { breakpointId, containerId, freeze, placed, sourceOf } = options;
  const steps: BatchStep[] = [];
  const set = (sourceId: Source, bp: string, declarations: Declarations) => {
    if (Object.keys(declarations).length > 0)
      steps.push({
        name: "style.set",
        input: { sourceId, breakpointId: bp, state: "", declarations },
      });
  };
  type Item = { source: Source; at: Declarations; id?: string; size?: FreeSizes["added"] };
  const boxesOf = (items: readonly Item[], sizes: FreeSizes) => {
    const out: (PlacedBox & { item: Item })[] = [];
    for (const item of items) {
      const size = item.size ?? (item.id === undefined ? sizes.added : sizes.children[item.id]);
      if (!size) return null;
      const width =
        item.at.width ??
        (typeof item.source === "string"
          ? declared(doc, item.source, breakpointId, "width")
          : undefined);
      out.push({
        key: String(out.length),
        item,
        at: item.at,
        ...size,
        fluid: width?.endsWith("%") === true,
      });
    }
    return out;
  };
  /** Between the desktop and the phone: the same arrangement, moved apart where it collides. */
  const tabletSteps = (
    items: readonly Item[],
    boxes: readonly (PlacedBox & { item: Item })[],
    sizes: FreeSizes,
  ): BatchStep[] => {
    const phone = doc.breakpoints[stackBreakpoint(doc) ?? ""]?.maxWidth;
    const tablet = Object.values(doc.breakpoints)
      .filter((bp) => bp.minWidth === undefined && (bp.maxWidth ?? 0) > (phone ?? Infinity))
      .sort((a, b) => a.maxWidth! - b.maxWidth!)[0];
    if (breakpointId !== BASE_BREAKPOINT || !tablet || phone === undefined) return [];
    const { width } = sizes.container;
    // What is beside a container across the page is space that does not shrink with it. Too
    // small a guess does no harm: with more room, everything is further apart.
    const beside = sizes.view - width;
    const narrow =
      width > 0.75 * sizes.view ? phone + 1 - beside : (width * (phone + 1)) / sizes.view;
    const share = (x: number) => Math.round((x / narrow) * 10000) / 100;
    const at = (source: Source, property: string) =>
      typeof source === "string" ? declared(doc, source, tablet.id, property) : undefined;
    // An earlier answer of this very function is not somebody's arrangement: it is worked out
    // again. It is one when the arrangement before this step gives the same.
    const earlier = spread(
      boxes.map((box) => {
        const { source } = box.item;
        const was = (property: string) =>
          typeof source === "string"
            ? (declared(doc, source, breakpointId, property) ?? box.at[property])
            : box.at[property];
        return {
          ...box,
          at: Object.fromEntries(
            ["margin-top", "margin-left", "margin-right", "justify-self"].map((p) => [p, was(p)]),
          ),
        };
      }),
      width,
      narrow,
    );
    const out: BatchStep[] = [];
    const theirs = boxes.map((box) => {
      const { source } = box.item;
      const left = at(source, "margin-left");
      const side = at(source, "justify-self");
      if (left === undefined && side === undefined) return box;
      const given = earlier.get(box.key);
      if (given !== undefined && Math.abs(share(given) - Number.parseFloat(left ?? "")) < 0.5)
        return box;
      const own: PlacedBox["at"] = {
        ...box.at,
        ...(left === undefined ? {} : { "margin-left": left }),
        ...(side === undefined ? {} : { "justify-self": side }),
        "margin-right": at(source, "margin-right") ?? box.at["margin-right"],
        "margin-top": at(source, "margin-top") ?? box.at["margin-top"],
      };
      return { ...box, at: own };
    });
    const moved = spread(theirs, width, narrow);
    items.forEach((item, i) => {
      const x = moved.get(boxes[i]!.key);
      const stale = theirs[i] === boxes[i] && at(item.source, "margin-left") !== undefined;
      const sourceId = item.source;
      const where = { sourceId, breakpointId: tablet.id, state: "" };
      if (x !== undefined)
        out.push({
          name: "style.set",
          input: {
            ...where,
            declarations: {
              "justify-self": "start",
              "margin-left": `${share(x)}%`,
              "margin-right": "0px",
            },
          },
        });
      else if (stale && typeof sourceId === "string")
        out.push(
          ...unsetSteps(
            doc,
            sourceId,
            ["justify-self", "margin-left", "margin-right"],
            (bp) => bp === tablet.id,
          ),
        );
    });
    return out;
  };
  // Rules for narrower screens were written for the layout that is going away.
  const narrower = (bp: string) => bp !== breakpointId && breakpointId === BASE_BREAKPOINT;
  for (const layout of freeze) {
    if (!isFree(doc, layout.id))
      steps.push({ name: "node.setProps", input: { id: layout.id, set: { [FREE_PROP]: "" } } });
    const own = sourceOf(layout.id);
    const again = isFree(doc, layout.id);
    steps.push(...unsetSteps(doc, own, Object.keys(layout.container), narrower));
    set(own, breakpointId, layout.container);
    // A shorthand for a narrower screen would bring the space back that the offsets now hold.
    for (const bp of Object.keys(doc.breakpoints))
      if (narrower(bp) && declared(doc, own, bp, "padding") !== undefined)
        set(own, bp, { "padding-top": "0px", "padding-bottom": "0px" });
    for (const [id, declarations] of Object.entries(layout.children)) {
      const source = sourceOf(id);
      if (again) {
        // Someone may have arranged the narrower screens: they keep that, measured anew.
        const top = (bp: string) =>
          Number.parseFloat(declared(doc, source, bp, "margin-top") ?? "");
        const moved = Number.parseFloat(declarations["margin-top"] ?? "") - top(breakpointId);
        for (const bp of Object.keys(doc.breakpoints)) {
          if (!narrower(bp) || !declared(doc, source, bp, "margin-top")?.endsWith("px")) continue;
          if (declared(doc, source, bp, "grid-area") === "auto") continue;
          if (Number.isFinite(moved) && moved !== 0)
            set(source, bp, { "margin-top": `${Math.round(top(bp) + moved)}px` });
        }
        set(source, breakpointId, declarations);
        continue;
      }
      steps.push(...unsetSteps(doc, source, [...Object.keys(declarations), "margin"], narrower));
      set(source, breakpointId, declarations);
    }
  }
  for (const node of placed) set(node.source, breakpointId, node.declarations);

  const stack = stackBreakpoint(doc);
  if (stack === undefined || !reachesPhones(doc, breakpointId)) return steps;
  const leaving = new Set(options.leaving ?? []);
  const { sizes } = options;
  const containers = new Set<Source>(freeze.map((layout) => layout.id));
  containers.add(containerId);
  for (const container of containers) {
    const layout = freeze.find((each) => each.id === container);
    const here = container === containerId ? placed : [];
    const moved = new Set(
      here.flatMap((node) => (typeof node.source === "string" ? node.source : [])),
    );
    const items: (Item & { fresh: boolean })[] = [];
    let arranged = false;
    if (typeof container === "string") {
      for (const kid of children(doc, container)) {
        const source = sourceOf(kid.id);
        if (isLeafKind(kid.kind) || leaving.has(kid.id) || moved.has(source)) continue;
        const frozen = layout?.children[kid.id];
        if (
          (!frozen || isFree(doc, container)) &&
          declared(doc, source, stack, "grid-area")?.startsWith("1")
        )
          arranged = true;
        const at = frozen ?? {
          "margin-top": declared(doc, source, breakpointId, "margin-top") ?? "0px",
          "margin-left": declared(doc, source, breakpointId, "margin-left") ?? "0px",
          "margin-right": declared(doc, source, breakpointId, "margin-right") ?? "0px",
          "justify-self": declared(doc, source, breakpointId, "justify-self") ?? "start",
        };
        items.push({ source, at, fresh: frozen !== undefined, id: kid.id });
      }
    }
    for (const node of here)
      items.push({
        source: node.source,
        at: node.declarations,
        fresh: true,
        ...(node.size ? { size: node.size } : {}),
        ...(typeof node.source === "string"
          ? {
              id:
                children(doc, container as string).find((kid) => sourceOf(kid.id) === node.source)
                  ?.id ?? node.source,
            }
          : {}),
      });
    const boxes = container === containerId && sizes ? boxesOf(items, sizes) : null;
    if (boxes && sizes) steps.push(...tabletSteps(items, boxes, sizes));
    // Someone arranged the phone by hand: what is there is theirs.
    if (arranged) continue;
    const top = (at: Declarations) => Number.parseFloat(at["margin-top"] ?? "0") || 0;
    const left = (at: Declarations) =>
      at["justify-self"] === "end" ? 100 : Number.parseFloat(at["margin-left"] ?? "0") || 0;
    items.sort((a, b) => top(a.at) - top(b.at) || left(a.at) - left(b.at));
    if (boxes && sizes) {
      const turn = readingOrder(boxes, sizes.container.width);
      const keys = new Map(boxes.map((box, i) => [box.item, turn.indexOf(boxes[i]!.key)]));
      items.sort((a, b) => keys.get(a)! - keys.get(b)!);
    }
    const bar = boxes !== null && sizes !== undefined && isBar(boxes, sizes.container.width);
    if (!layout && boxes && typeof container === "string") {
      const own = sourceOf(container);
      const now = declared(doc, own, stack, "display");
      if (bar && now === undefined) set(own, stack, BAR);
      else if (!bar && now === "flex" && declared(doc, own, stack, "column-gap") === "20px") {
        steps.push(...unsetSteps(doc, own, ["display", ...BAR_PROPERTIES], (bp) => bp === stack));
        set(own, stack, { "row-gap": STACK_GAP });
      }
    }
    if (layout || typeof container !== "string") {
      const own = typeof container === "string" ? sourceOf(container) : container;
      const space = (side: "top" | "bottom") =>
        typeof container === "string" && typeof own === "string"
          ? ownPadding(doc, container, own, stack, side)
          : undefined;
      const above = space("top");
      const below = space("bottom");
      set(own, stack, {
        "min-height": "auto",
        ...(bar ? BAR : { "row-gap": STACK_GAP }),
        ...(typeof container === "string" ? {} : { padding: STACK_PADDING }),
        ...(above === undefined ? {} : { "padding-top": bar ? BAR_PADDING : above }),
        ...(below === undefined ? {} : { "padding-bottom": bar ? BAR_PADDING : below }),
        ...(layout?.container.width === undefined ? {} : { width: "auto" }),
      });
    }
    items.forEach((item, index) => {
      const order = String(index);
      if (!item.fresh) {
        if (
          typeof item.source === "string" &&
          declared(doc, item.source, stack, "grid-area") === "auto" &&
          declared(doc, item.source, stack, "order") !== order
        )
          set(item.source, stack, { order });
        return;
      }
      set(item.source, stack, {
        "grid-area": "auto",
        ...(item.at["grid-row"] === undefined ? {} : { "grid-row": "auto", "grid-column": "auto" }),
        "margin-top": "0px",
        "margin-bottom": "0px",
        "margin-left": "0px",
        "margin-right": "0px",
        // To the right in a row means nothing in a column.
        ...(item.at["justify-self"] === "end" ? { "justify-self": "start" } : {}),
        order,
        // As wide as its content, a code sample or a long word would run off the screen.
        "max-width": withinParent(
          typeof item.source === "string"
            ? (declared(doc, item.source, stack, "max-width") ??
                declared(doc, item.source, breakpointId, "max-width") ??
                declared(doc, item.source, BASE_BREAKPOINT, "max-width"))
            : item.at["max-width"],
        ),
        ...(item.at.width === undefined &&
        (typeof item.source !== "string" ||
          !declared(doc, item.source, breakpointId, "width")?.endsWith("%"))
          ? {}
          : { width: "auto" }),
        ...(item.at["min-height"] === undefined ? {} : { "min-height": "auto" }),
        ...(item.at.height === undefined ? {} : { height: "auto" }),
      });
    });
  }
  return steps;
}

/** The section made around something dropped on the bare page. */
export function wrapNode(wrap: Declarations) {
  return {
    tag: "section",
    props: { [FREE_PROP]: "" },
    styles: { "box-sizing": "border-box", width: "100%", ...FREE_CONTAINER_STYLES, ...wrap },
  };
}

/**
 * Where something added without a place (a click, a paste, a copy) goes in a free
 * container: just below what it is added after, or at the top.
 */
export function placementAfter(
  doc: Document,
  siblingId: string | undefined,
  breakpointId: string,
  below: number,
): Declarations {
  const start: Declarations = {
    "grid-area": "1 / 1 / 2 / 2",
    "align-self": "start",
    "justify-self": "start",
    "margin-top": "24px",
    "margin-bottom": "0px",
    "margin-left": "0px",
    "margin-right": "0px",
  };
  if (siblingId === undefined) return start;
  const read = (property: string) =>
    declared(doc, siblingId, breakpointId, property) ??
    declared(doc, siblingId, BASE_BREAKPOINT, property);
  const top = Number.parseFloat(read("margin-top") ?? "0") || 0;
  const side = read("justify-self");
  return {
    ...start,
    "justify-self": side === undefined || side === "stretch" ? "start" : side,
    "margin-left": read("margin-left") ?? "0px",
    "margin-right": read("margin-right") ?? "0px",
    "margin-top": `${Math.round(top + below)}px`,
  };
}
