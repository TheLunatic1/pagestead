import { describe, expect, it } from "vitest";
import { SCROLL_MAX, SCROLL_ZONE, scrollSpeed } from "./auto-scroll.ts";

describe("scrollSpeed", () => {
  const top = 100;
  const bottom = 500;

  it("is zero away from the edges", () => {
    expect(scrollSpeed(300, top, bottom)).toBe(0);
    expect(scrollSpeed(top + SCROLL_ZONE, top, bottom)).toBe(0);
    expect(scrollSpeed(bottom - SCROLL_ZONE, top, bottom)).toBe(0);
  });

  it("grows with the distance into an edge zone, up at the top and down at the bottom", () => {
    const quarter = scrollSpeed(top + SCROLL_ZONE * 0.75, top, bottom);
    const half = scrollSpeed(top + SCROLL_ZONE * 0.5, top, bottom);
    expect(quarter).toBeCloseTo(-SCROLL_MAX * 0.25);
    expect(half).toBeCloseTo(-SCROLL_MAX * 0.5);
    expect(scrollSpeed(bottom - SCROLL_ZONE * 0.5, top, bottom)).toBeCloseTo(SCROLL_MAX * 0.5);
  });

  it("tops out at the edge and stays there beyond it", () => {
    expect(scrollSpeed(top, top, bottom)).toBe(-SCROLL_MAX);
    expect(scrollSpeed(top - 200, top, bottom)).toBe(-SCROLL_MAX);
    expect(scrollSpeed(bottom + 200, top, bottom)).toBe(SCROLL_MAX);
  });

  it("leaves a still middle in a very short list", () => {
    expect(scrollSpeed(130, 100, 160)).toBe(0);
    expect(scrollSpeed(102, 100, 160)).toBeLessThan(0);
    expect(scrollSpeed(100, 100, 100)).toBe(0);
  });
});
