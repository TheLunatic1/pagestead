import type { Point, Rect } from "./drop.ts";
import type { Size } from "./resize.ts";

const MAX_WIDTH = 320;
const MAX_HEIGHT = 220;
/** Past this many elements a copy costs more than it shows: a plain box stands in. */
const MAX_ELEMENTS = 600;

/**
 * The picture of what is being dragged, following the pointer. It is a copy of the
 * element itself, kept outside <body> so it is not part of the page, with its `data-n`
 * attributes left on so the page's own rules style it exactly like the original.
 * `elementOf` finds the original first: the copy comes later in the document.
 */
export class Ghost {
  private host: HTMLElement | null = null;
  private scale = 1;
  private grab: Point = { x: 0, y: 0 };
  /** Drawn at its real size: started for a drop by position. */
  exact = false;

  /**
   * Draw something that is not on the page yet: markup with rules of its own, in a shadow
   * root so neither reaches the other. The site's theme does reach it: custom properties
   * are inherited. Returns the size it takes, `width` being the most it may.
   */
  startPreview(preview: { html: string; css: string; width: number }): Size {
    this.stop();
    const host = document.createElement("cms-ghost");
    host.style.cssText = [
      "position:fixed",
      "left:0",
      "top:0",
      "display:grid",
      `width:${preview.width}px`,
      "justify-items:start",
      "align-items:start",
      // A component's thumbnail brings rules for its own frame.
      "background:none",
      "height:auto",
      "overflow:visible",
      "pointer-events:none",
      "opacity:.85",
      "z-index:2147483646",
      "transform-origin:0 0",
      "will-change:transform",
    ].join(";");
    host.setAttribute("aria-hidden", "true");
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${preview.css}\n:host>:not(style){margin:0!important}</style>${preview.html}`;
    document.documentElement.append(host);
    this.host = host;
    this.scale = 1;
    this.grab = { x: 0, y: 0 };
    const drawn = [...root.children].find((child) => child.localName !== "style");
    const box = drawn?.getBoundingClientRect();
    const size = { width: box?.width ?? 0, height: box?.height ?? 0 };
    // Something empty that only fills what holds it.
    if (size.width >= 8) return size;
    host.style.justifyItems = "stretch";
    return { width: preview.width, height: drawn?.getBoundingClientRect().height ?? 0 };
  }

  /** `exact`: at its real size, for showing precisely where it will be. `grab`: where in the element (from its top left) the pointer took hold. */
  start(source: HTMLElement, rect: Rect, grab: Point, count: number, exact = false): void {
    this.stop();
    const host = document.createElement("cms-ghost");
    this.exact = exact;
    this.scale = exact
      ? 1
      : Math.min(1, MAX_WIDTH / Math.max(1, rect.width), MAX_HEIGHT / Math.max(1, rect.height));
    this.grab = grab;
    const inherited = getComputedStyle(source.parentElement ?? source);
    host.style.cssText = [
      "all:initial",
      "position:fixed",
      "left:0",
      "top:0",
      `width:${rect.width}px`,
      `height:${rect.height}px`,
      "overflow:hidden",
      "pointer-events:none",
      "opacity:.6",
      "z-index:2147483646",
      "transform-origin:0 0",
      "will-change:transform",
      "border-radius:4px",
      "box-shadow:0 12px 32px rgba(0,0,0,.28),0 0 0 1px rgba(255,117,0,.8)",
      `font:${inherited.font}`,
      `color:${inherited.color}`,
      `text-align:${inherited.textAlign}`,
    ].join(";");
    host.setAttribute("aria-hidden", "true");
    if (source.querySelectorAll("*").length <= MAX_ELEMENTS) {
      const copy = source.cloneNode(true) as HTMLElement;
      for (const el of [copy, ...copy.querySelectorAll<HTMLElement>("[id],[name],[autofocus]")]) {
        el.removeAttribute("id");
        el.removeAttribute("name");
        el.removeAttribute("autofocus");
      }
      for (const media of copy.querySelectorAll("video,audio,iframe,script")) media.remove();
      // Where it sat in its parent says nothing about where the copy sits under the pointer.
      for (const [property, value] of [
        ["margin", "0"],
        ["position", "static"],
        ["width", `${rect.width}px`],
        ["height", `${rect.height}px`],
        ["box-sizing", "border-box"],
        ["transform", "none"],
        ["grid-area", "auto"],
      ] as const)
        copy.style.setProperty(property, value, "important");
      host.append(copy);
    } else host.style.background = "rgba(255,117,0,.16)";
    if (count > 1) {
      const badge = document.createElement("span");
      badge.textContent = String(count);
      badge.style.cssText =
        "all:initial;position:absolute;right:4px;top:4px;background:#ff7500;color:#fff;border-radius:999px;" +
        "padding:2px 7px;font:600 11px/1.4 ui-monospace,Menlo,Consolas,monospace";
      host.append(badge);
    }
    document.documentElement.append(host);
    this.host = host;
  }

  move(point: Point): void {
    if (!this.host) return;
    const x = point.x - this.grab.x * this.scale;
    const y = point.y - this.grab.y * this.scale;
    this.host.style.transform = `translate(${x}px,${y}px) scale(${this.scale})`;
  }

  /** Put its top left corner at a point, whatever the pointer holds it by. */
  moveTo(corner: Point): void {
    if (this.host) this.host.style.transform = `translate(${corner.x}px,${corner.y}px)`;
  }

  setWidth(width: number): void {
    if (this.host) this.host.style.width = `${width}px`;
  }

  get active(): boolean {
    return this.host !== null;
  }

  stop(): void {
    this.host?.remove();
    this.host = null;
    this.exact = false;
  }
}
