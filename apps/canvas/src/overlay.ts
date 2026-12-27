import type { FreeIssue, Guide } from "@pagestead/canvas-protocol";
import type { Rect } from "./drop.ts";

/**
 * `--u` is one screen pixel at the stage's zoom, so lines and handles keep their size on
 * screen while the page under them is scaled. Positions stay in frame pixels.
 */
const CSS = `
:host{all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647;
  --u:calc(1px / var(--cms-stage-scale,1));
  font:500 calc(10 * var(--u))/1 ui-monospace,"Geist Mono",SFMono-Regular,Menlo,Consolas,monospace;letter-spacing:.02em}
.box{position:absolute;box-sizing:border-box;left:0;top:0;will-change:transform}
.abs{position:absolute;left:0;top:0}
.hover{border:var(--u) solid #ff7500;opacity:.75}
.chain{border:var(--u) dashed rgba(255,117,0,.5)}
.sel{border:calc(1.5 * var(--u)) solid #ff7500}
.sel.multi{border-width:var(--u)}
.dim{background:rgba(255,117,0,.08);border:var(--u) dashed rgba(255,117,0,.7)}
.container{border:calc(1.5 * var(--u)) solid #ff7500;background:rgba(255,117,0,.07)}
.marquee{border:var(--u) solid #ff7500;background:rgba(255,117,0,.1)}
.line{position:absolute;left:0;top:0;background:#ff7500;border-radius:calc(2 * var(--u));box-shadow:0 0 0 var(--u) rgba(255,255,255,.7)}
.tag{position:absolute;left:calc(-1.5 * var(--u));white-space:nowrap;background:#ff7500;color:#fff;
  padding:calc(3 * var(--u)) calc(6 * var(--u));border-radius:calc(4 * var(--u)) calc(4 * var(--u)) 0 0;
  bottom:100%;max-width:calc(240 * var(--u));overflow:hidden;text-overflow:ellipsis}
.tag.inside{bottom:auto;top:calc(-1.5 * var(--u));border-radius:0 0 calc(4 * var(--u)) 0}
.hover .tag{background:transparent;color:#ff7500;padding-left:calc(2 * var(--u))}
.pill{position:absolute;left:0;top:0;white-space:nowrap;background:#111;color:#fff;
  padding:calc(5 * var(--u)) calc(8 * var(--u));border-radius:999px;
  box-shadow:0 calc(4 * var(--u)) calc(16 * var(--u)) rgba(0,0,0,.35),0 0 0 var(--u) rgba(255,255,255,.14)}
.pill.target{background:#ff7500;box-shadow:0 calc(2 * var(--u)) calc(8 * var(--u)) rgba(0,0,0,.25)}
.handle{position:absolute;pointer-events:auto;background:#fff;border:calc(1.5 * var(--u)) solid #ff7500;box-sizing:border-box;
  border-radius:calc(3 * var(--u));touch-action:none;width:calc(9 * var(--u));height:calc(9 * var(--u))}
.handle[data-handle="resize:e"],.handle[data-handle="resize:w"]{width:calc(7 * var(--u));height:calc(18 * var(--u));top:calc(50% - 9 * var(--u));cursor:ew-resize}
.handle[data-handle="resize:n"],.handle[data-handle="resize:s"]{width:calc(18 * var(--u));height:calc(7 * var(--u));left:calc(50% - 9 * var(--u));cursor:ns-resize}
.handle[data-handle="resize:e"]{right:calc(-4.5 * var(--u))}
.handle[data-handle="resize:w"]{left:calc(-4.5 * var(--u))}
.handle[data-handle="resize:n"]{top:calc(-4.5 * var(--u))}
.handle[data-handle="resize:s"]{bottom:calc(-4.5 * var(--u))}
.handle[data-handle="resize:ne"]{right:calc(-5.5 * var(--u));top:calc(-5.5 * var(--u));cursor:nesw-resize}
.handle[data-handle="resize:nw"]{left:calc(-5.5 * var(--u));top:calc(-5.5 * var(--u));cursor:nwse-resize}
.handle[data-handle="resize:se"]{right:calc(-5.5 * var(--u));bottom:calc(-5.5 * var(--u));cursor:nwse-resize}
.handle[data-handle="resize:sw"]{left:calc(-5.5 * var(--u));bottom:calc(-5.5 * var(--u));cursor:nesw-resize}
.size{position:absolute;right:0;top:calc(100% + 6 * var(--u));background:#ff7500;color:#fff;
  padding:calc(3 * var(--u)) calc(6 * var(--u));border-radius:calc(4 * var(--u));white-space:nowrap}
.sp{position:absolute;left:0;top:0;pointer-events:auto;touch-action:none;box-sizing:border-box;
  border-radius:999px;box-shadow:0 0 0 var(--u) rgba(255,255,255,.9)}
.sp.h{width:calc(18 * var(--u));height:calc(5 * var(--u));margin:calc(-2.5 * var(--u)) 0 0 calc(-9 * var(--u));cursor:ns-resize}
.sp.v{width:calc(5 * var(--u));height:calc(18 * var(--u));margin:calc(-9 * var(--u)) 0 0 calc(-2.5 * var(--u));cursor:ew-resize}
.sp.dot{width:calc(9 * var(--u));height:calc(9 * var(--u));margin:calc(-4.5 * var(--u)) 0 0 calc(-4.5 * var(--u));cursor:crosshair}
.sp.padding{background:#16a34a}
.sp.margin{background:#f59e0b}
.sp.gap{background:#9333ea}
.sp.radius{background:#fff;border:calc(1.5 * var(--u)) solid #ff7500}
.band.padding{background:rgba(22,163,74,.28)}
.band.margin{background:rgba(245,158,11,.3)}
.band.gap{background:rgba(147,51,234,.28)}
.band.radius{border:calc(1.5 * var(--u)) solid #ff7500}
.blabel{position:absolute;left:0;top:0;white-space:nowrap;background:#111;color:#fff;
  padding:calc(4 * var(--u)) calc(7 * var(--u));border-radius:calc(4 * var(--u))}
.guide{position:absolute;left:0;top:0;background:#ff2d95}
.spot{position:absolute;left:0;top:0;white-space:nowrap;background:#ff2d95;color:#fff;
  padding:calc(3 * var(--u)) calc(7 * var(--u));border-radius:999px}
.mline{position:absolute;left:0;top:0;background:#ff2d95}
.mlabel{position:absolute;left:0;top:0;white-space:nowrap;background:#ff2d95;color:#fff;
  padding:calc(2 * var(--u)) calc(4 * var(--u));border-radius:calc(3 * var(--u));transform-origin:0 0}
.plus{position:absolute;left:0;top:0;pointer-events:auto;cursor:pointer;box-sizing:border-box;
  width:calc(22 * var(--u));height:calc(22 * var(--u));margin:calc(-11 * var(--u)) 0 0 calc(-11 * var(--u));
  border-radius:50%;background:#ff7500;color:#fff;display:flex;align-items:center;justify-content:center;
  font:600 calc(16 * var(--u))/1 system-ui,sans-serif;box-shadow:0 0 0 calc(2 * var(--u)) rgba(255,255,255,.9)}
.edge{position:absolute;left:0;top:0;height:calc(10 * var(--u));margin-top:calc(-5 * var(--u));
  pointer-events:auto;touch-action:none;cursor:ns-resize}
.pline{position:absolute;left:0;top:0;background:#ff7500;opacity:.55}
.warn{position:absolute;left:0;top:0;width:calc(16 * var(--u));height:calc(16 * var(--u));
  margin:calc(7 * var(--u)) 0 0 calc(-23 * var(--u));border-radius:50%;color:#fff;display:flex;align-items:center;
  justify-content:center;font:700 calc(11 * var(--u))/1 system-ui,sans-serif;pointer-events:auto;
  cursor:pointer;box-shadow:0 0 0 calc(1.5 * var(--u)) #fff}
.warn[data-issue=overflow]{background:#dc2626}
.warn[data-issue=overlap]{background:#d97706}
[hidden]{display:none!important}
`;

export interface Outline {
  id: string;
  rect: Rect;
  label: string;
}

export interface DropVisual {
  line: { x1: number; y1: number; x2: number; y2: number } | null;
  container: Rect;
  label: string;
}

export type SpacingKind = "padding" | "margin" | "gap" | "radius";

/** A handle for spacing or radius, centred on (`x`, `y`). */
export interface SpacingHandle {
  /** What `handleAt` reports: "padding:top", "margin:left", "gap:column", "radius:tl". */
  name: string;
  kind: SpacingKind;
  shape: "h" | "v" | "dot";
  x: number;
  y: number;
  title: string;
}

/** The area a spacing handle stands for, lit while it is dragged, with the amount. */
export interface Band {
  kind: SpacingKind;
  rect: Rect;
  label: string;
}

export interface MeasureLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  label: string;
}

/** A "+" button on the page. */
export interface Plus {
  /** "plus:<parent id>:<index>". */
  name: string;
  x: number;
  y: number;
  /** A line across the gap the button stands in. */
  line: { x1: number; x2: number } | null;
  /** The bottom edge of the section above, which can be dragged there and then. */
  edge?: { name: string; y: number };
  title: string;
}

export interface Warning {
  id: string;
  x: number;
  y: number;
  issue: FreeIssue;
  title: string;
}

function place(element: HTMLElement, rect: Rect): void {
  element.style.transform = `translate(${rect.x}px,${rect.y}px)`;
  element.style.width = `${rect.width}px`;
  element.style.height = `${rect.height}px`;
}

function at(element: HTMLElement, x: number, y: number): void {
  element.style.transform = `translate(${x}px,${y}px)`;
}

function make(className: string): HTMLDivElement {
  const el = document.createElement("div");
  el.className = className;
  return el;
}

/** A segment as a thin box. `thick` is in screen pixels. */
function segment(className: string, s: Guide, thick: number): HTMLElement {
  const el = make(className);
  const horizontal = s.y1 === s.y2;
  const t = `calc(${thick} * var(--u))`;
  const x = Math.min(s.x1, s.x2);
  const y = Math.min(s.y1, s.y2);
  el.style.transform = `translate(${x}px,${y}px)`;
  el.style.width = horizontal ? `${Math.abs(s.x2 - s.x1)}px` : t;
  el.style.height = horizontal ? t : `${Math.abs(s.y2 - s.y1)}px`;
  return el;
}

/**
 * Everything drawn above the page: outlines, labels, handles, the drop indicator, the
 * marquee, guides and measurements. It lives in a shadow root on an element outside
 * <body>, so page CSS cannot reach it and it is not part of the page being edited.
 */
export class Overlay {
  readonly host = document.createElement("cms-overlay");
  private readonly root: ShadowRoot;
  private readonly hover = this.box("hover");
  private readonly chain = make("layer");
  private readonly selection = make("layer");
  private readonly spacing = make("layer");
  private readonly band = make("layer");
  private readonly dim = make("layer");
  private readonly container = this.box("container");
  private readonly line = make("line");
  private readonly target = make("pill target");
  private readonly pending = make("layer");
  private readonly ghost = make("pill ghost");
  private readonly marquee = this.box("marquee");
  private readonly guides = make("layer");
  private readonly measure = make("layer");
  private readonly plus = make("layer");
  /** Under the handles: a corner of the selection can lie on the edge of its section. */
  private readonly edges = make("layer");
  private readonly warnings = make("layer");
  private readonly keys = new Map<HTMLElement, string>();

  constructor() {
    // Open, so tests can look at what is drawn. Page CSS still cannot cross the boundary.
    this.root = this.host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = CSS;
    for (const el of [this.hover, this.container, this.line, this.target, this.ghost, this.marquee])
      el.hidden = true;
    this.root.append(
      style,
      this.chain,
      this.hover,
      this.warnings,
      this.edges,
      this.selection,
      this.band,
      this.spacing,
      this.measure,
      this.plus,
      this.pending,
      this.dim,
      this.container,
      this.line,
      this.guides,
      this.marquee,
      this.target,
      this.ghost,
    );
    document.documentElement.append(this.host);
  }

  private box(kind: string): HTMLDivElement {
    return make(`box ${kind}`);
  }

  /** Rebuild a layer only when what it shows has changed. */
  private sync(layer: HTMLElement, data: unknown, build: () => HTMLElement[]): void {
    const key = JSON.stringify(data);
    if (this.keys.get(layer) === key) return;
    this.keys.set(layer, key);
    layer.replaceChildren(...build());
  }

  private tag(label: string, rect: Rect): HTMLElement {
    const tag = document.createElement("span");
    // No room above the element (top of the viewport): tuck the label inside.
    tag.className = rect.y < 18 ? "tag inside" : "tag";
    tag.textContent = label;
    return tag;
  }

  setHover(outline: Outline | null): void {
    this.hover.hidden = !outline;
    if (!outline) return;
    place(this.hover, outline.rect);
    this.hover.replaceChildren(this.tag(outline.label, outline.rect));
  }

  /** The ancestors of the selection, outlined faintly from the parent outwards. */
  setChain(rects: readonly Rect[]): void {
    this.sync(this.chain, rects, () =>
      rects.map((rect, i) => {
        const el = this.box("chain");
        el.style.opacity = String(Math.max(0.3, 1 - i * 0.2));
        place(el, rect);
        return el;
      }),
    );
  }

  /**
   * `handles`: the resize handles to show on a single selection. `size`: live readout.
   * Past a few outlines the name tags are noise: only a single selection gets one.
   */
  setSelection(outlines: readonly Outline[], handles: readonly string[], size?: string): void {
    const multi = outlines.length > 1;
    this.sync(this.selection, [outlines, handles, size], () =>
      outlines.map((outline) => {
        const el = this.box(multi ? "sel multi" : "sel");
        el.dataset.id = outline.id;
        place(el, outline.rect);
        if (!multi) {
          el.append(this.tag(outline.label, outline.rect));
          for (const name of handles) {
            const handle = make("handle");
            handle.dataset.handle = `resize:${name}`;
            el.append(handle);
          }
          if (size) {
            const readout = document.createElement("span");
            readout.className = "size";
            readout.textContent = size;
            el.append(readout);
          }
        }
        return el;
      }),
    );
  }

  setSpacing(handles: readonly SpacingHandle[]): void {
    this.sync(this.spacing, handles, () =>
      handles.map((handle) => {
        const el = make(`sp ${handle.shape} ${handle.kind}`);
        el.dataset.handle = handle.name;
        el.title = handle.title;
        at(el, handle.x, handle.y);
        return el;
      }),
    );
  }

  setBand(band: Band | null): void {
    this.sync(this.band, band, () => {
      if (!band) return [];
      const area = this.box(`band ${band.kind}`);
      place(area, band.rect);
      const label = make("blabel");
      label.textContent = band.label;
      at(label, Math.max(4, band.rect.x), Math.max(4, band.rect.y + band.rect.height + 6));
      return [area, label];
    });
  }

  /** Marks the elements being dragged. */
  setDim(rects: readonly Rect[]): void {
    this.sync(this.dim, rects, () =>
      rects.map((rect) => {
        const el = this.box("dim");
        place(el, rect);
        return el;
      }),
    );
  }

  setMarquee(rect: Rect | null): void {
    this.marquee.hidden = !rect;
    if (rect) place(this.marquee, rect);
  }

  private placeLine(line: HTMLElement, s: Guide): void {
    const horizontal = s.y1 === s.y2;
    place(line, {
      x: horizontal ? s.x1 : s.x1 - 1.5,
      y: horizontal ? s.y1 - 1.5 : s.y1,
      width: horizontal ? s.x2 - s.x1 : 3,
      height: horizontal ? 3 : s.y2 - s.y1,
    });
  }

  setDrop(drop: DropVisual | null): void {
    this.container.hidden = !drop;
    this.line.hidden = !drop?.line;
    this.target.hidden = !drop;
    if (!drop) return;
    place(this.container, drop.container);
    if (drop.line) this.placeLine(this.line, drop.line);
    this.target.textContent = drop.label;
    const x = Math.max(4, drop.container.x);
    const y = drop.container.y < 26 ? drop.container.y + 4 : drop.container.y - 24;
    at(this.target, x, y);
  }

  /** The spot a "+" picked, kept on screen until something is added there. */
  setPending(drop: DropVisual | null): void {
    this.sync(this.pending, drop, () => {
      if (!drop) return [];
      const out: HTMLElement[] = [];
      if (drop.line) {
        const line = make("line");
        this.placeLine(line, drop.line);
        out.push(line);
      } else {
        const zone = this.box("container");
        place(zone, drop.container);
        out.push(zone);
      }
      const pill = make("pill target pending");
      pill.textContent = drop.label;
      const anchor = drop.line ?? { x1: drop.container.x, y1: drop.container.y };
      at(pill, Math.max(4, anchor.x1 + 4), Math.max(4, anchor.y1 + 6));
      out.push(pill);
      return out;
    });
  }

  /** The label that follows the pointer when what is dragged has no picture yet. */
  setGhost(ghost: { x: number; y: number; label: string } | null): void {
    this.ghost.hidden = !ghost;
    if (!ghost) return;
    this.ghost.textContent = ghost.label;
    at(this.ghost, ghost.x + 14, ghost.y + 16);
  }

  /** `spot`: what the guides mean, in words, above the box that is being placed. */
  setGuides(guides: readonly Guide[], spot: { x: number; y: number; label: string } | null): void {
    this.sync(this.guides, [...guides, ...(spot ? [spot] : [])], () => {
      const out = guides.map((guide) => segment("guide", guide, 1));
      if (spot) {
        const label = make("spot");
        label.textContent = spot.label;
        at(label, spot.x, spot.y);
        out.push(label);
      }
      return out;
    });
  }

  setMeasure(lines: readonly MeasureLine[]): void {
    this.sync(this.measure, lines, () =>
      lines.flatMap((line) => {
        const label = make("mlabel");
        label.textContent = line.label;
        at(label, (line.x1 + line.x2) / 2 + 3, (line.y1 + line.y2) / 2 + 3);
        return [segment("mline", line, 1), label];
      }),
    );
  }

  setPlus(items: readonly Plus[]): void {
    this.sync(this.edges, items, () =>
      items.flatMap(({ line, edge }) => {
        if (!line || !edge) return [];
        const el = make("edge");
        el.dataset.handle = edge.name;
        el.title = "Drag to change the height";
        el.style.width = `${line.x2 - line.x1}px`;
        at(el, line.x1, edge.y);
        return [el];
      }),
    );
    this.sync(this.plus, items, () =>
      items.flatMap((item) => {
        const out: HTMLElement[] = [];
        if (item.line)
          out.push(
            segment("pline", { x1: item.line.x1, x2: item.line.x2, y1: item.y, y2: item.y }, 2),
          );
        const button = make("plus");
        button.dataset.handle = item.name;
        button.title = item.title;
        button.textContent = "+";
        at(button, item.x, item.y);
        out.push(button);
        return out;
      }),
    );
  }

  setWarnings(items: readonly Warning[]): void {
    this.sync(this.warnings, items, () =>
      items.map((item) => {
        const el = make("warn");
        el.dataset.id = item.id;
        el.dataset.handle = `tidy:${item.id}`;
        el.dataset.issue = item.issue;
        el.title = item.title;
        el.textContent = "!";
        at(el, item.x, item.y);
        return el;
      }),
    );
  }

  /** The handle or button under an event, if the event started on one: its `data-handle`. */
  handleAt(event: Event): string | undefined {
    if (event.target !== this.host) return undefined;
    const origin = this.root.elementFromPoint(
      (event as PointerEvent).clientX,
      (event as PointerEvent).clientY,
    );
    return (origin as HTMLElement | null)?.dataset?.handle;
  }
}
