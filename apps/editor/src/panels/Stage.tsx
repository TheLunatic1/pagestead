import { IconButton, Input, Segmented } from "@pagestead/ui";
import { Columns3, Hand, RotateCcw, Square } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useCan } from "../access/access.ts";
import { setFreePlacement, useCanvasState } from "../canvas-actions.ts";
import { t } from "../i18n.ts";
import { bridge, canvasDetached, getDoc, setBreakpoint, ui, useDoc, useUi } from "../session.ts";
import { BreakpointsPopover } from "../shell/BreakpointsPopover.tsx";
import { attachFrame, onStageInput, setFrameVisible, setStageScale } from "../shell/frames.ts";
import { setStageView, shell, useShell } from "../shell/shell.ts";
import {
  breakpointAt,
  clamp,
  clampZoom,
  FRAME_MAX,
  FRAME_MIN,
  fitZoom,
  stepZoom,
  wheelZoom,
  zoomScroll,
} from "../shell/stage-math.ts";
import { frameWidth } from "../style-origin.ts";
import { FloatingToolbar } from "./FloatingToolbar.tsx";

/** Where the Engine (and the dev server) serve the canvas app. */
/** The demo on a static host has its canvas elsewhere (`scripts/try-demo.ts`). */
const CANVAS_URL: string = import.meta.env.VITE_CANVAS_URL ?? "/_canvas/";
const PADDING = 20;
/** Screen pixels between two frames of the side-by-side view, and the height of a frame's label. */
const GAP = 32;
const LABEL = 26;

interface Slot {
  id: string;
  label: string;
  width: number;
}

/** Zoom the stage to `zoom`, keeping what is under `point` (viewport coordinates) in place. */
type ZoomAt = (zoom: number, point?: { x: number; y: number }) => void;

/** Dragging pans a scroll container; returns the handlers for the element that is pressed. */
function usePan(host: React.RefObject<HTMLDivElement | null>) {
  return useCallback(
    (down: React.PointerEvent<HTMLElement>) => {
      const scroller = host.current;
      if (!scroller) return;
      down.preventDefault();
      const target = down.currentTarget;
      target.setPointerCapture(down.pointerId);
      target.dataset.panning = "";
      let last = { x: down.clientX, y: down.clientY };
      const move = (event: PointerEvent) => {
        scroller.scrollLeft -= event.clientX - last.x;
        scroller.scrollTop -= event.clientY - last.y;
        last = { x: event.clientX, y: event.clientY };
      };
      const end = () => {
        delete target.dataset.panning;
        target.removeEventListener("pointermove", move);
        target.removeEventListener("pointerup", end);
        target.removeEventListener("pointercancel", end);
      };
      target.addEventListener("pointermove", move);
      target.addEventListener("pointerup", end);
      target.addEventListener("pointercancel", end);
    },
    [host],
  );
}

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(target.tagName))
  );
}

/**
 * The canvas stage. Each frame is given the real viewport width of what it shows and is
 * scaled with a transform, so media queries inside it behave exactly as in a browser
 * window of that size, whatever the zoom. One frame follows the active breakpoint; the
 * side-by-side view has a frame for every breakpoint (see `frames.ts`).
 *
 * The stage is a scroll container: its scrollbars, a drag with the hand tool or with Space
 * held, and the middle mouse button all pan it. Zooming in past "fit" keeps the frame's
 * viewport as tall as it was and lets the stage overflow, so the zoom is a magnifier and
 * never changes what the page believes its window height to be.
 */
export function Stage() {
  const host = useRef<HTMLDivElement | null>(null);
  const world = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const { breakpointId, zoom, fit, addDrag, ready, componentsShown } = useUi((s) => ({
    breakpointId: s.breakpointId,
    zoom: s.zoom,
    fit: s.fit,
    addDrag: s.addDrag !== null,
    ready: s.ready,
    componentsShown: s.componentsShown,
  }));
  const { view, custom, panTool } = useShell((s) => ({
    view: s.stageView,
    custom: s.frameWidth,
    panTool: s.hand || s.spaceHeld,
  }));
  const hand = useShell((s) => s.hand);
  const breakpoints = useDoc((doc) =>
    Object.values(doc.breakpoints)
      .map((bp) => ({ id: bp.id, label: bp.label, width: frameWidth(doc, bp.id) }))
      .sort((a, b) => b.width - a.width || (a.id < b.id ? -1 : 1))
      .map((bp) => `${bp.id}\n${bp.label}\n${bp.width}`),
  );
  const all = view === "all";
  const slots = useMemo<Slot[]>(() => {
    const list = breakpoints.map((entry) => {
      const [id = "", label = "", width = "0"] = entry.split("\n");
      return { id, label, width: Number(width) };
    });
    if (all) return list;
    const active = list.find((slot) => slot.id === breakpointId) ?? list[0];
    return active ? [{ ...active, width: custom ?? active.width }] : [];
  }, [breakpoints, all, breakpointId, custom]);

  useLayoutEffect(() => {
    const element = host.current;
    if (!element) return;
    const observer = new ResizeObserver(() =>
      setSize({ width: element.clientWidth, height: element.clientHeight }),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const gaps = GAP * Math.max(0, slots.length - 1);
  const total = slots.reduce((sum, slot) => sum + slot.width, 0);
  const available = Math.max(100, size.width - PADDING * 2 - gaps);
  const fitScale = fitZoom(total, available);
  const scale = fit ? fitScale : zoom;
  const room = Math.max(200, size.height - PADDING * 2 - (all ? LABEL : 0));
  // The viewport height the page sees: what fills the stage, and no less once zoomed in.
  const height = Math.round(room / Math.min(scale, fitScale));

  useEffect(() => {
    if (fit && size.width > 0) ui.set({ zoom: scale });
  }, [fit, scale, size.width]);
  useEffect(() => setStageScale(scale), [scale]);

  // A width set by hand belongs to the breakpoint it falls in: choosing another breakpoint
  // goes back to that breakpoint's own width.
  useEffect(() => {
    const width = shell.get().frameWidth;
    if (width !== null && breakpointAt(getDoc(), width) !== breakpointId)
      shell.set({ frameWidth: null });
  }, [breakpointId]);

  // ---- zoom ---------------------------------------------------------------

  const anchor = useRef<{ x: number; y: number; dx: number; dy: number; from: number } | null>(
    null,
  );
  const current = useRef(scale);
  current.current = scale;
  const zoomAt = useCallback<ZoomAt>((next, point) => {
    const target = clampZoom(next);
    const box = world.current?.getBoundingClientRect();
    anchor.current =
      point && box
        ? { ...point, dx: point.x - box.left, dy: point.y - box.top, from: current.current }
        : null;
    ui.set({ zoom: target, fit: false });
  }, []);
  // After the frames have their new size: scroll so the anchored point has not moved.
  useLayoutEffect(() => {
    const at = anchor.current;
    const scroller = host.current;
    const box = world.current?.getBoundingClientRect();
    anchor.current = null;
    if (!at || !scroller || !box) return;
    scroller.scrollLeft += box.left + at.dx + zoomScroll(at.dx, at.from, scale) - at.x;
    scroller.scrollTop += box.top + at.dy + zoomScroll(at.dy, at.from, scale) - at.y;
  }, [scale]);

  // Ctrl+wheel over the stage itself; over a frame the canvas reports it (below).
  useEffect(() => {
    const element = host.current?.parentElement;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      zoomAt(wheelZoom(current.current, event.deltaY), { x: event.clientX, y: event.clientY });
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  useEffect(
    () =>
      onStageInput((frame, message) => {
        const scroller = host.current;
        const box = frame.getBoundingClientRect();
        const ratio = box.width / (frame.offsetWidth || box.width);
        const point = { x: box.left + message.x * ratio, y: box.top + message.y * ratio };
        switch (message.kind) {
          case "zoom":
            zoomAt(wheelZoom(current.current, message.delta), point);
            break;
          case "pan":
            if (scroller) {
              scroller.scrollLeft -= message.x;
              scroller.scrollTop -= message.y;
            }
            break;
          case "hand":
            shell.set({ spaceHeld: message.delta > 0 });
            break;
          case "zoomIn":
            zoomAt(stepZoom(current.current, 1));
            break;
          case "zoomOut":
            zoomAt(stepZoom(current.current, -1));
            break;
          case "zoomReset":
            zoomAt(1);
            break;
          case "zoomFit":
            ui.set({ fit: true });
            break;
        }
      }),
    [zoomAt],
  );

  // The same keys when the Studio, not a frame, has the keyboard.
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (isTyping(event.target) || event.defaultPrevented) return;
      if (event.target instanceof HTMLElement && event.target.closest("[role=dialog],[role=menu]"))
        return;
      const command = event.ctrlKey || event.metaKey;
      if (event.key === " " && !command) {
        event.preventDefault();
        if (!event.repeat) shell.set({ spaceHeld: true });
      } else if (command && (event.key === "=" || event.key === "+"))
        zoomAt(stepZoom(current.current, 1));
      else if (command && event.key === "-") zoomAt(stepZoom(current.current, -1));
      else if (command && event.key === "0") zoomAt(1);
      else if (event.shiftKey && !command && event.code === "Digit1") ui.set({ fit: true });
      else return;
      event.preventDefault();
    };
    const up = (event: KeyboardEvent) => {
      if (event.key === " ") shell.set({ spaceHeld: false });
    };
    const blur = () => shell.set({ spaceHeld: false });
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, [zoomAt]);

  // ---- pan ----------------------------------------------------------------

  const pan = usePan(host);
  const onStagePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button === 1) pan(event);
  };

  // ---- frames -------------------------------------------------------------

  const attachSingle = useCallback((frame: HTMLIFrameElement | null) => {
    bridge.attach(frame);
    if (!frame) canvasDetached();
  }, []);
  // One ref per breakpoint that stays the same from render to render: a new function
  // would detach and attach the frame, and with it the session, every time.
  const slotRefs = useRef(new Map<string, (frame: HTMLIFrameElement | null) => () => void>());
  const attachSlot = (id: string) => {
    let ref = slotRefs.current.get(id);
    if (!ref) {
      ref = (frame) => {
        attachFrame(id, frame);
        return () => attachFrame(id, null);
      };
      slotRefs.current.set(id, ref);
    }
    return ref;
  };

  // Frames scrolled out of the stage are not kept up to date until they come back.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a changed list of breakpoints means other frames to watch
  useEffect(() => {
    const scroller = host.current;
    if (!all || !scroller) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.breakpoint;
          if (id) setFrameVisible(id, entry.isIntersecting);
        }
      },
      { root: scroller },
    );
    for (const element of scroller.querySelectorAll(".stage-frame")) observer.observe(element);
    return () => observer.disconnect();
  }, [all, breakpoints]);

  // A breakpoint made active from somewhere else (the status bar, the top bar, a shortcut)
  // may be a frame scrolled out of the stage: bring it in. A frame that shows at all is
  // left where it is, so a click inside one never moves it under the pointer.
  useEffect(() => {
    const scroller = host.current;
    if (!all || !scroller) return;
    const frame = scroller.querySelector(
      `.stage-frame[data-breakpoint="${CSS.escape(breakpointId)}"]`,
    );
    if (!frame) return;
    const view = scroller.getBoundingClientRect();
    const box = frame.getBoundingClientRect();
    if (box.right > view.left && box.left < view.right) return;
    const room = view.width - box.width;
    scroller.scrollLeft += box.left - view.left - (room > 0 ? room / 2 : PADDING);
  }, [all, breakpointId]);

  // Drag the frame's edge to any width. The stage is centred, so the edge follows the
  // pointer only if the frame grows by twice the distance, unless it overflows.
  const resize = (down: React.PointerEvent<HTMLDivElement>, slot: Slot) => {
    if (down.button !== 0) return;
    down.preventDefault();
    const handle = down.currentTarget;
    handle.setPointerCapture(down.pointerId);
    const at = current.current;
    // A fitted frame would shrink as it widens; hold the zoom for the drag.
    ui.set({ zoom: at, fit: false });
    const scroller = host.current;
    const centred = scroller ? scroller.scrollWidth <= scroller.clientWidth : true;
    const start = { x: down.clientX, width: slot.width };
    const move = (event: PointerEvent) => {
      const delta = ((event.clientX - start.x) / at) * (centred ? 2 : 1);
      const width = clamp(Math.round(start.width + delta), FRAME_MIN, FRAME_MAX);
      shell.set({ frameWidth: width });
      const match = breakpointAt(getDoc(), width);
      if (match !== ui.get().breakpointId) setBreakpoint(match);
    };
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  };

  const setWidth = (text: string) => {
    const typed = Number.parseInt(text, 10);
    if (!Number.isFinite(typed)) return;
    const width = clamp(typed, FRAME_MIN, FRAME_MAX);
    shell.set({ frameWidth: width });
    setBreakpoint(breakpointAt(getDoc(), width));
  };

  const single = all ? undefined : slots[0];
  const free = useCanvasState((s) => s.free);
  const design = useCan("design.write");

  return (
    <div className="stage-shell" data-view={view}>
      <div className="stage-bar" data-testid="stage-bar">
        <Segmented
          ariaLabel={t("stage.view")}
          size="sm"
          value={view}
          onChange={(next) => setStageView(next === "all" ? "all" : "single")}
          options={[
            { value: "single", label: t("stage.view.single"), icon: <Square size={13} /> },
            { value: "all", label: t("stage.view.all"), icon: <Columns3 size={13} /> },
          ]}
        />
        {design && <BreakpointsPopover />}
        {design && (
          <span title={t(free ? "canvas.place.free.hint" : "canvas.place.layout.hint")}>
            <Segmented
              ariaLabel={t("canvas.place")}
              size="sm"
              value={free ? "free" : "layout"}
              onChange={(next) => setFreePlacement(next === "free")}
              options={[
                { value: "free", label: t("canvas.place.free") },
                { value: "layout", label: t("canvas.place.layout") },
              ]}
            />
          </span>
        )}
        <span className="stage-bar-spacer" />
        {single && (
          <span className="stage-width" title={t("stage.width.hint")}>
            <Input
              mono
              aria-label={t("stage.width")}
              inputMode="numeric"
              value={String(single.width)}
              onCommit={setWidth}
              data-testid="frame-width"
            />
            <span className="stage-width-unit">px</span>
            {custom !== null && (
              <IconButton
                label={t("stage.width.reset", { label: single.label })}
                size="sm"
                onClick={() => shell.set({ frameWidth: null })}
                data-testid="frame-width-reset"
              >
                <RotateCcw size={12} />
              </IconButton>
            )}
          </span>
        )}
        <span className="stage-bar-spacer" />
        <IconButton
          label={t("stage.hand")}
          shortcut="Space"
          size="sm"
          active={hand}
          onClick={() => shell.set({ hand: !hand })}
          data-testid="stage-hand"
        >
          <Hand size={13} />
        </IconButton>
        <button
          type="button"
          className="stage-zoom-reset"
          title={t("stage.zoom100")}
          onClick={() => zoomAt(1)}
          data-testid="zoom-100"
        >
          100%
        </button>
      </div>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the middle button pans; there is no keyboard form of a drag */}
      <div
        className="stage ui-scroll"
        ref={host}
        data-testid="stage"
        data-zoom={scale}
        onPointerDown={onStagePointerDown}
        onMouseDown={(event) => {
          // The middle button pans; its own autoscroll would fight that.
          if (event.button === 1) event.preventDefault();
        }}
      >
        {size.width > 0 && (
          <div className="stage-world" ref={world} style={{ gap: GAP }}>
            {slots.map((slot) => {
              const active = !all || slot.id === breakpointId;
              return (
                <div className="stage-slot" key={all ? slot.id : "single"}>
                  {all && (
                    <button
                      type="button"
                      className="stage-label"
                      data-active={active || undefined}
                      onClick={() => setBreakpoint(slot.id)}
                      data-testid={`frame-label-${slot.id}`}
                    >
                      <b>{slot.label}</b> {slot.width}px
                    </button>
                  )}
                  <div
                    className="stage-frame"
                    style={{ width: slot.width * scale, height: height * scale }}
                    data-breakpoint={slot.id}
                    data-active={active || undefined}
                    data-components={componentsShown}
                  >
                    {/* allow-scripts only: an opaque origin, with no access to the Studio's session. */}
                    <iframe
                      ref={all ? attachSlot(slot.id) : attachSingle}
                      className="stage-iframe"
                      title={all ? `${t("panel.canvas")}: ${slot.label}` : t("panel.canvas")}
                      src={CANVAS_URL}
                      sandbox="allow-scripts"
                      data-testid={active ? "canvas-frame" : "canvas-mirror"}
                      data-breakpoint={slot.id}
                      style={{ width: slot.width, height, transform: `scale(${scale})` }}
                    />
                    {/* Pointer events do not cross into a frame: cover it while a Studio drag is over it. */}
                    {addDrag && <div className="stage-capture" />}
                    {!ready && active && (
                      <div className="stage-loading ui-micro">{t("conn.connecting")}</div>
                    )}
                    {!all && (
                      <div
                        className="stage-handle"
                        title={t("stage.handle")}
                        onPointerDown={(event) => resize(event, slot)}
                        data-testid="frame-handle"
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <FloatingToolbar />
      </div>
      {/* The hand tool: a sheet over the stage takes the drag the frames would swallow. */}
      {panTool && (
        <div
          className="stage-pan"
          data-testid="stage-pan"
          onPointerDown={(event) => {
            if (event.button === 0 || event.button === 1) pan(event);
          }}
          onWheel={(event) => {
            const scroller = host.current;
            if (!scroller || event.ctrlKey || event.metaKey) return;
            scroller.scrollLeft += event.deltaX;
            scroller.scrollTop += event.deltaY;
          }}
        />
      )}
    </div>
  );
}
