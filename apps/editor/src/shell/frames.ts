import { type FromCanvas, parseFromCanvas, type ToCanvas, wrap } from "@pagestead/canvas-protocol";
import {
  bridge,
  canvasDetached,
  client,
  getDoc,
  handleKey,
  setBreakpoint,
  setHover,
  setStyleState,
  ui,
} from "../session.ts";

/**
 * The frames of the side-by-side view. Each breakpoint has a canvas frame of its own, a
 * real viewport of that width, so its media queries are true. One of them is the active
 * frame: the session's bridge is attached to it, and everything the rest of the Studio
 * does with "the canvas" (selection rectangles, drags, text editing, previews) happens
 * there. The others are mirrors: they are given the same document, the same changes and
 * the same selection, and a press in one makes it the active frame before anything else
 * is done with that press.
 *
 * A mirror that is scrolled out of the stage is not sent changes. When it comes back it
 * gets the whole document once, which costs less than drawing every edit nobody sees.
 */

interface Frame {
  breakpointId: string;
  element: HTMLIFrameElement;
  /** The canvas app in it has said it is ready. */
  announced: boolean;
  /** It said so to the session (it was the active frame then), which will give it the document. */
  sessionKnows: boolean;
  /** It has been given the document. */
  live: boolean;
  /** On screen. A frame that is not is skipped, and is `stale` once it has missed something. */
  visible: boolean;
  stale: boolean;
  /**
   * Where it last said the selection is, and how it looks. A canvas reports these only
   * when they change, so a frame that becomes the active one would never say them again.
   */
  rects: ReturnType<typeof ui.get>["rects"];
  computed: ReturnType<typeof ui.get>["computed"];
}

type StageInput = Extract<FromCanvas, { type: "stageInput" }>;

const frames = new Map<string, Frame>();
const inputListeners = new Set<(frame: HTMLIFrameElement, message: StageInput) => void>();
let stageScale = 1;

// What the Studio tells the active frame that the mirrors must hear too. The session
// talks to one frame through `bridge.post`; listening there is what keeps a live style
// preview, a state preview and reloaded components the same in every frame.
const MIRRORED: ReadonlySet<ToCanvas["type"]> = new Set([
  "stylePreview",
  "stylePreviewClear",
  "statePreview",
  "components",
  "stage",
]);
let components: Extract<ToCanvas, { type: "components" }> | undefined;
const postToActive = bridge.post.bind(bridge);
bridge.post = (message: ToCanvas) => {
  postToActive(message);
  if (message.type === "components") components = message;
  if (MIRRORED.has(message.type)) toMirrors(message);
};

function post(frame: Frame, message: ToCanvas): void {
  frame.element.contentWindow?.postMessage(wrap(message), "*");
}

const isActive = (frame: Frame) => frame.element === bridge.element;

/** Messages that change what a frame shows; missing one means the frame must start over. */
const CONTENT: ReadonlySet<ToCanvas["type"]> = new Set(["changes", "page", "components"]);

function toMirrors(message: ToCanvas): void {
  for (const frame of frames.values()) {
    if (isActive(frame) || !frame.live) continue;
    if (frame.visible) post(frame, message);
    else if (CONTENT.has(message.type)) frame.stale = true;
  }
}

function init(frame: Frame): void {
  const state = ui.get();
  if (!state.ready || !frame.announced) return;
  post(frame, {
    type: "init",
    doc: getDoc(),
    pageId: state.pageId,
    breakpointId: frame.breakpointId,
    selection: [...state.selection],
  });
  if (components) post(frame, components);
  if (state.previewEntry !== null)
    post(frame, { type: "previewEntry", entryId: state.previewEntry });
  post(frame, { type: "stage", scale: stageScale });
  frame.live = true;
  frame.stale = false;
}

/** Hand the session's bridge to this frame. */
function makeActive(frame: Frame): void {
  if (isActive(frame)) return;
  for (const other of frames.values())
    if (isActive(other)) {
      // It was drawn by the session until now, so it has whatever the session gave it.
      other.live = ui.get().canvasReady;
      other.announced ||= other.live;
      other.rects = ui.get().rects;
      other.computed = ui.get().computed;
      post(other, { type: "stylePreviewClear" });
    }
  bridge.attach(frame.element);
  if (frame.live && frame.stale) init(frame);
  if (!frame.live) {
    // The session starts over with this frame: if it is still loading, the session gives
    // it the document when it says it is ready.
    canvasDetached();
    for (const other of frames.values()) other.sessionKnows = false;
    init(frame);
  }
  if (!frame.live) return;
  ui.set({ canvasReady: true, rects: frame.rects, computed: frame.computed, dragging: false });
  // A frame on screen was told the selection as it changed. Telling it again here would
  // undo a selection it is making itself: the press that made it the active frame.
  if (!frame.visible) bridge.post({ type: "select", ids: [...ui.get().selection], reveal: true });
  setStyleState(ui.get().styleState);
}

/** A slot of the side-by-side view got its frame, or (null) lost it. */
export function attachFrame(breakpointId: string, element: HTMLIFrameElement | null): void {
  const known = frames.get(breakpointId);
  if (known && known.element === element) return;
  if (known) {
    frames.delete(breakpointId);
    if (isActive(known)) {
      bridge.attach(null);
      canvasDetached();
    }
  }
  if (!element) return;
  const frame: Frame = {
    breakpointId,
    element,
    announced: false,
    sessionKnows: false,
    live: false,
    visible: true,
    stale: false,
    rects: [],
    computed: null,
  };
  frames.set(breakpointId, frame);
  if (ui.get().breakpointId === breakpointId) makeActive(frame);
}

/** The stage scrolled a frame in or out of view. */
export function setFrameVisible(breakpointId: string, visible: boolean): void {
  const frame = frames.get(breakpointId);
  if (!frame || frame.visible === visible) return;
  frame.visible = visible;
  if (!visible || isActive(frame) || !frame.live) return;
  if (frame.stale) init(frame);
  else {
    post(frame, { type: "select", ids: [...ui.get().selection], reveal: false });
    post(frame, { type: "stage", scale: stageScale });
  }
}

/** Tell every frame the zoom of the stage. */
export function setStageScale(scale: number): void {
  if (scale === stageScale) return;
  stageScale = scale;
  if (ui.get().canvasReady) bridge.post({ type: "stage", scale });
}

/** Stage gestures made inside any canvas frame, with the frame they were made in. */
export function onStageInput(
  listener: (frame: HTMLIFrameElement, message: StageInput) => void,
): () => void {
  inputListeners.add(listener);
  return () => inputListeners.delete(listener);
}

/** For tests and the status bar: how many frames there are and how many are being drawn. */
export function frameCounts(): { frames: number; live: number; paused: number } {
  let live = 0;
  let paused = 0;
  for (const frame of frames.values()) {
    if (frame.live || (isActive(frame) && ui.get().canvasReady)) live++;
    if (!frame.visible && !isActive(frame)) paused++;
  }
  return { frames: frames.size, live, paused };
}

window.addEventListener("message", (event) => {
  let frame: Frame | undefined;
  for (const candidate of frames.values())
    if (candidate.element.contentWindow === event.source) frame = candidate;
  const element =
    frame?.element ?? (bridge.element?.contentWindow === event.source ? bridge.element : null);
  if (!element) return;
  const message = parseFromCanvas(event.data);
  if (!message) return;
  if (message.type === "stageInput") {
    for (const listener of [...inputListeners]) listener(element, message);
    return;
  }
  // The active frame talks to the session through the bridge.
  if (frame && isActive(frame) && message.type === "ready") {
    frame.announced = true;
    frame.sessionKnows = true;
  }
  if (!frame || isActive(frame)) return;
  switch (message.type) {
    case "ready":
      frame.announced = true;
      init(frame);
      break;
    case "pointerDown":
    case "select":
    case "contextMenu":
      // Work began in this frame: it becomes the active one, and the session then gets
      // the message as if it had been the active frame all along.
      setBreakpoint(frame.breakpointId);
      if (isActive(frame))
        window.dispatchEvent(
          new MessageEvent("message", { data: event.data, source: event.source }),
        );
      break;
    case "rects":
      frame.rects = message.selection;
      break;
    case "computed":
      frame.computed = { id: message.id, styles: message.styles };
      break;
    case "hover":
      setHover(message.id);
      break;
    case "key":
      handleKey(message);
      break;
    default:
      break;
  }
});

client.onChanges((changes) => {
  if (frames.size > 1) toMirrors({ type: "changes", changes: [...changes] });
});

let last = ui.get();
ui.subscribe(() => {
  const state = ui.get();
  const before = last;
  last = state;
  if (state.canvasReady && !before.canvasReady) {
    for (const frame of frames.values())
      if (isActive(frame)) {
        frame.announced = true;
        frame.live = true;
        frame.stale = false;
      }
    bridge.post({ type: "stage", scale: stageScale });
  }
  if (frames.size === 0) return;
  if (state.breakpointId !== before.breakpointId) {
    const frame = frames.get(state.breakpointId);
    if (frame) makeActive(frame);
  }
  if (state.ready && !before.ready)
    for (const frame of frames.values()) {
      // The document arrived after the frames were ready for it. The session gives it to
      // the frame that announced itself there; every other frame gets it here.
      if (frame.live || frame.sessionKnows) continue;
      init(frame);
      if (frame.live && isActive(frame)) ui.set({ canvasReady: true });
    }
  if (state.pageId !== before.pageId) toMirrors({ type: "page", pageId: state.pageId });
  if (state.previewEntry !== before.previewEntry)
    toMirrors({ type: "previewEntry", entryId: state.previewEntry });
  if (state.variantEdit !== before.variantEdit)
    toMirrors({
      type: "variantPreview",
      ids: state.variantEdit === null ? [] : [state.variantEdit],
    });
  if (state.selection !== before.selection)
    toMirrors({ type: "select", ids: [...state.selection], reveal: true });
  if (state.hoverId !== before.hoverId) toMirrors({ type: "hover", id: state.hoverId });
  // Something dragged from the Add panel can be dropped in any frame: the one under the
  // pointer becomes the active frame, which is where the drop is resolved.
  const drag = state.addDrag;
  if (drag && drag !== before.addDrag)
    for (const frame of frames.values()) {
      if (isActive(frame) || !frame.live) continue;
      const box = frame.element.getBoundingClientRect();
      if (drag.x >= box.left && drag.x <= box.right && drag.y >= box.top && drag.y <= box.bottom)
        setBreakpoint(frame.breakpointId);
    }
});
