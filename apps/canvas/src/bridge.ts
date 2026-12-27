import { type FromCanvas, parseToCanvas, type ToCanvas, wrap } from "@pagestead/canvas-protocol";

/**
 * The canvas end of the bridge. The frame has an opaque origin, so the target origin
 * of outgoing messages has to be "*"; nothing secret is ever sent from here. Inbound
 * messages are accepted only from the embedding window and only if they parse.
 */
export function createBridge(
  onMessage: (message: ToCanvas) => void,
): (message: FromCanvas, transfer?: Transferable[]) => void {
  window.addEventListener("message", (event) => {
    if (event.source !== window.parent) return;
    const message = parseToCanvas(event.data);
    if (message) onMessage(message);
  });
  // `transfer` moves large buffers (a dropped file) instead of copying them.
  return (message, transfer = []) => window.parent.postMessage(wrap(message), "*", transfer);
}
