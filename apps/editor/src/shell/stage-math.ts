import { BASE_BREAKPOINT, type Document } from "@pagestead/schema";

/** Zoom stops the buttons and keys step through. The wheel moves freely between the ends. */
export const ZOOM_STEPS = [0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4] as const;
export const ZOOM_MIN = ZOOM_STEPS[0];
export const ZOOM_MAX = ZOOM_STEPS[ZOOM_STEPS.length - 1]!;

/** The narrowest and widest a frame can be dragged or typed to. */
export const FRAME_MIN = 240;
export const FRAME_MAX = 3840;

export const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(value, max));

export function clampZoom(zoom: number): number {
  return clamp(zoom, ZOOM_MIN, ZOOM_MAX);
}

/** The next stop above (or below) the current zoom, or the current zoom at either end. */
export function stepZoom(zoom: number, direction: 1 | -1): number {
  const next =
    direction > 0
      ? ZOOM_STEPS.find((stop) => stop > zoom + 0.001)
      : [...ZOOM_STEPS].reverse().find((stop) => stop < zoom - 0.001);
  return next ?? zoom;
}

/**
 * Zoom after a wheel turn of `delta` pixels (negative zooms in). Exponential, so the same
 * turn feels the same at 25% and at 400%; one notch of a wheel is about 10%.
 */
export function wheelZoom(zoom: number, delta: number): number {
  return clampZoom(zoom * Math.exp(-clamp(delta, -400, 400) * 0.001));
}

/** The scale at which `content` pixels fit in `available`, never above 100%. */
export function fitZoom(content: number, available: number): number {
  if (content <= 0 || available <= 0) return 1;
  return clamp(available / content, ZOOM_MIN, 1);
}

/**
 * How far to scroll so the point under the pointer stays under it across a zoom.
 * `offset` is the pointer's distance from the content's edge, in screen pixels, before.
 */
export function zoomScroll(offset: number, from: number, to: number): number {
  return offset * (to / from) - offset;
}

/**
 * The breakpoint whose styles apply on a screen `width` pixels wide and that a new style
 * should go to: the narrowest max-width breakpoint that reaches the width, else the
 * widest min-width one below it, else base.
 */
export function breakpointAt(doc: Document, width: number): string {
  const others = Object.values(doc.breakpoints).filter((bp) => bp.id !== BASE_BREAKPOINT);
  const upTo = others
    .filter(
      (bp) => bp.maxWidth !== undefined && width <= bp.maxWidth && width >= (bp.minWidth ?? 0),
    )
    .sort((a, b) => a.maxWidth! - b.maxWidth! || (a.id < b.id ? -1 : 1))[0];
  if (upTo) return upTo.id;
  const from = others
    .filter((bp) => bp.maxWidth === undefined && bp.minWidth !== undefined && width >= bp.minWidth)
    .sort((a, b) => b.minWidth! - a.minWidth! || (a.id < b.id ? -1 : 1))[0];
  return from?.id ?? BASE_BREAKPOINT;
}

/** "max" for a breakpoint that styles screens up to a width, "min" for one from a width up. */
export function breakpointKind(bp: { minWidth?: number; maxWidth?: number }): "max" | "min" {
  return bp.maxWidth === undefined && bp.minWidth !== undefined ? "min" : "max";
}
