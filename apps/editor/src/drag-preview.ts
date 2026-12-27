import { bridge } from "./session.ts";

/** Running text is easier to place at a comfortable measure than at a tile's width. */
const MIN_WIDTH = 480;

/**
 * Give the canvas the picture of what is being dragged onto it: the thumbnail that was
 * pressed is the thing itself, drawn by the page renderer, so its markup and rules are
 * sent as they are. Something without a thumbnail (a code component) has only its name.
 */
export function postPreview(tile: Element, fill: boolean): void {
  // A component's thumbnail is drawn in a shadow root of its own.
  const mini = tile.querySelector(".cmp-thumb")?.shadowRoot;
  const page =
    tile.querySelector<HTMLElement>(".thumb-page") ?? mini?.querySelector<HTMLElement>(".fit");
  const node = page?.querySelector("[data-n]")?.firstElementChild;
  if (!page || !node) return;
  const css = [...(mini ?? page).querySelectorAll("style")]
    .map((style) => style.textContent)
    .join("\n");
  bridge.post({
    type: "dragPreview",
    html: node.outerHTML,
    css,
    width: Math.max(MIN_WIDTH, page.offsetWidth),
    fill,
  });
}
