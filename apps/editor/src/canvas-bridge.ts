import { type FromCanvas, parseFromCanvas, type ToCanvas, wrap } from "@pagestead/canvas-protocol";

/**
 * The Studio end of the bridge to the sandboxed canvas frame. Messages are accepted
 * only when they come from that frame's own window and parse against the protocol;
 * the frame's origin is opaque ("null"), so the window identity is the check.
 */
export class CanvasBridge {
  private frame: HTMLIFrameElement | null = null;
  private readonly listeners = new Set<(message: FromCanvas) => void>();

  constructor() {
    window.addEventListener("message", (event) => {
      if (!this.frame || event.source !== this.frame.contentWindow) return;
      const message = parseFromCanvas(event.data);
      if (!message) return;
      for (const listener of [...this.listeners]) listener(message);
    });
  }

  attach(frame: HTMLIFrameElement | null): void {
    this.frame = frame;
  }

  get element(): HTMLIFrameElement | null {
    return this.frame;
  }

  on(listener: (message: FromCanvas) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Target origin "*": a sandboxed frame has no origin to name. Only page data is sent. */
  post(message: ToCanvas): void {
    this.frame?.contentWindow?.postMessage(wrap(message), "*");
  }
}
