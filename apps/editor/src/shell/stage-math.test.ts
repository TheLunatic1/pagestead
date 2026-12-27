import { emptyDocument } from "@pagestead/schema";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  breakpointAt,
  breakpointKind,
  clampZoom,
  fitZoom,
  stepZoom,
  wheelZoom,
  ZOOM_MAX,
  ZOOM_MIN,
  zoomScroll,
} from "./stage-math.ts";

describe("zoom", () => {
  it("steps through the stops and stays at the ends", () => {
    expect(stepZoom(1, 1)).toBe(1.25);
    expect(stepZoom(1, -1)).toBe(0.75);
    expect(stepZoom(0.6, 1)).toBe(0.67);
    expect(stepZoom(0.6, -1)).toBe(0.5);
    expect(stepZoom(ZOOM_MAX, 1)).toBe(ZOOM_MAX);
    expect(stepZoom(ZOOM_MIN, -1)).toBe(ZOOM_MIN);
  });

  it("fits content into the room there is, never above 100%", () => {
    expect(fitZoom(1280, 640)).toBe(0.5);
    expect(fitZoom(390, 1200)).toBe(1);
    expect(fitZoom(100000, 10)).toBe(ZOOM_MIN);
    expect(fitZoom(0, 100)).toBe(1);
  });

  it("zooms in on a turn up and out on a turn down, within the limits", () => {
    expect(wheelZoom(1, -100)).toBeGreaterThan(1);
    expect(wheelZoom(1, 100)).toBeLessThan(1);
    expect(wheelZoom(ZOOM_MAX, -5000)).toBe(ZOOM_MAX);
    expect(wheelZoom(ZOOM_MIN, 5000)).toBe(ZOOM_MIN);
    expect(clampZoom(99)).toBe(ZOOM_MAX);
  });

  it("a wheel turn and its opposite come back to the same zoom", async () => {
    await fc.assert(
      fc.property(
        fc.double({ min: 0.2, max: 2, noNaN: true }),
        fc.double({ min: -300, max: 300, noNaN: true }),
        (z, d) => {
          expect(wheelZoom(wheelZoom(z, d), -d)).toBeCloseTo(z, 6);
        },
      ),
    );
  });

  it("keeps the point under the pointer where it is", async () => {
    await fc.assert(
      fc.property(
        fc.double({ min: 0, max: 5000, noNaN: true }),
        fc.double({ min: 0.1, max: 4, noNaN: true }),
        fc.double({ min: 0.1, max: 4, noNaN: true }),
        (offset, from, to) => {
          // The same content point, measured at the new scale, is `offset + scroll` away.
          const point = offset / from;
          expect(point * to).toBeCloseTo(offset + zoomScroll(offset, from, to), 6);
        },
      ),
    );
  });
});

describe("breakpointAt", () => {
  const doc = emptyDocument();
  it("picks the narrowest max-width breakpoint that reaches the width", () => {
    expect(breakpointAt(doc, 1280)).toBe("base");
    expect(breakpointAt(doc, 992)).toBe("base");
    expect(breakpointAt(doc, 991)).toBe("tablet");
    expect(breakpointAt(doc, 768)).toBe("tablet");
    expect(breakpointAt(doc, 767)).toBe("mobile");
    expect(breakpointAt(doc, 320)).toBe("mobile");
  });

  it("picks the widest min-width breakpoint below the width, and respects a range", () => {
    const wide = {
      ...doc,
      breakpoints: {
        ...doc.breakpoints,
        xl: { id: "xl", label: "XL", minWidth: 1600 },
        xxl: { id: "xxl", label: "XXL", minWidth: 1920 },
        band: { id: "band", label: "Band", minWidth: 1000, maxWidth: 1100 },
      },
    };
    expect(breakpointAt(wide, 1700)).toBe("xl");
    expect(breakpointAt(wide, 2000)).toBe("xxl");
    expect(breakpointAt(wide, 1050)).toBe("band");
    expect(breakpointAt(wide, 1200)).toBe("base");
    expect(breakpointKind(wide.breakpoints.xl)).toBe("min");
    expect(breakpointKind(wide.breakpoints.band)).toBe("max");
    expect(breakpointKind(doc.breakpoints.tablet!)).toBe("max");
  });
});
