import { type FromCanvas, parseToCanvas, wrap } from "@pagestead/canvas-protocol";

/**
 * Stage gestures inside the frame. The Studio zooms and pans the stage, but a wheel turn, a
 * middle-button drag or a key pressed over the page happens in this document, which the
 * Studio cannot see: they are passed on here. Listeners sit on `window` in the capture
 * phase, ahead of the page and of the editing input, so neither ever acts on a gesture
 * meant for the stage.
 *
 * The other direction is the stage's scale, kept as `--cms-stage-scale` on the root
 * element, where the overlay (and anything else that should keep its size on screen at
 * any zoom) can read it: `calc(1px / var(--cms-stage-scale, 1))`.
 */

type StageInput = Extract<FromCanvas, { type: "stageInput" }>;

function post(kind: StageInput["kind"], delta = 0, x = 0, y = 0): void {
  const message: FromCanvas = { type: "stageInput", kind, delta, x, y };
  window.parent.postMessage(wrap(message), "*");
}

/** Wheel deltas in pixels, whatever unit the device reports. */
function pixels(event: WheelEvent): number {
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) return event.deltaY * 16;
  if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) return event.deltaY * window.innerHeight;
  return event.deltaY;
}

window.addEventListener(
  "wheel",
  (event) => {
    if (!event.ctrlKey && !event.metaKey) return;
    // Otherwise the browser zooms the whole Studio window.
    event.preventDefault();
    event.stopPropagation();
    post("zoom", pixels(event), event.clientX, event.clientY);
  },
  { capture: true, passive: false },
);

// ---- middle button: pan ---------------------------------------------------------

const MIDDLE = 1;
/** The pointer's last place on the screen while the middle button is down. */
let panning: { id: number; x: number; y: number } | null = null;

function endPan(event: PointerEvent): void {
  if (!panning || event.pointerId !== panning.id) return;
  panning = null;
  document.documentElement.style.removeProperty("cursor");
}

window.addEventListener(
  "pointerdown",
  (event) => {
    if (event.button !== MIDDLE) return;
    event.preventDefault();
    event.stopPropagation();
    // Screen coordinates: the frame moves under the pointer as the stage pans, so its
    // own coordinates would chase themselves.
    panning = { id: event.pointerId, x: event.screenX, y: event.screenY };
    document.documentElement.style.setProperty("cursor", "grabbing", "important");
  },
  true,
);
window.addEventListener(
  "pointermove",
  (event) => {
    if (!panning || event.pointerId !== panning.id) return;
    event.stopPropagation();
    if ((event.buttons & 4) === 0) {
      endPan(event);
      return;
    }
    const dx = event.screenX - panning.x;
    const dy = event.screenY - panning.y;
    if (dx === 0 && dy === 0) return;
    panning.x = event.screenX;
    panning.y = event.screenY;
    post("pan", 0, dx, dy);
  },
  true,
);
window.addEventListener("pointerup", endPan, true);
window.addEventListener("pointercancel", endPan, true);
// The middle button's own behaviour (autoscroll, opening a link in a tab) would fight the pan.
for (const type of ["mousedown", "auxclick"] as const)
  window.addEventListener(
    type,
    (event) => {
      if (event.button !== MIDDLE) return;
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );

// ---- keys -------------------------------------------------------------------------

function typing(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
  );
}

let spaceHeld = false;

window.addEventListener(
  "keydown",
  (event) => {
    // Text being edited on the page keeps every key.
    if (typing(event.target) || event.altKey) return;
    const command = event.ctrlKey || event.metaKey;
    let kind: StageInput["kind"] | undefined;
    if (event.key === " " && !command) kind = "hand";
    else if (command && (event.key === "=" || event.key === "+")) kind = "zoomIn";
    else if (command && event.key === "-") kind = "zoomOut";
    else if (command && event.key === "0") kind = "zoomReset";
    else if (!command && event.shiftKey && event.code === "Digit1") kind = "zoomFit";
    if (!kind) return;
    // Space would scroll the page, and the zoom keys would zoom the whole window.
    event.preventDefault();
    event.stopPropagation();
    if (kind !== "hand") post(kind);
    else if (!spaceHeld) {
      spaceHeld = true;
      post("hand", 1);
    }
  },
  true,
);

function releaseSpace(): void {
  if (!spaceHeld) return;
  spaceHeld = false;
  post("hand", 0);
}

window.addEventListener(
  "keyup",
  (event) => {
    if (event.key === " ") releaseSpace();
  },
  true,
);
window.addEventListener("blur", releaseSpace);

// ---- scale --------------------------------------------------------------------------

window.addEventListener("message", (event) => {
  if (event.source !== window.parent) return;
  const message = parseToCanvas(event.data);
  if (message?.type === "stage")
    document.documentElement.style.setProperty("--cms-stage-scale", String(message.scale));
});
