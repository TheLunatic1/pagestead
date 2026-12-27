import { describe, expect, it } from "vitest";
import { marqueeHits } from "./marquee.ts";
import { anchorOf, edgesOf, fewHandles, handlesOf, planAxis, resizeBox } from "./resize.ts";
import { spacingSpec } from "./spacing.ts";

describe("resizeBox", () => {
  const start = { width: 200, height: 100 };

  it("moves only the axes a handle touches", () => {
    expect(resizeBox("e", start, 30, 99, false)).toEqual({ width: 230, height: null });
    expect(resizeBox("w", start, 30, 0, false)).toEqual({ width: 170, height: null });
    expect(resizeBox("n", start, 0, -20, false)).toEqual({ width: null, height: 120 });
    expect(resizeBox("se", start, 10, 20, false)).toEqual({ width: 210, height: 120 });
    expect(resizeBox("nw", start, 10, 20, false)).toEqual({ width: 190, height: 80 });
  });

  it("keeps the aspect ratio with Shift, from an edge or a corner", () => {
    expect(resizeBox("e", start, 100, 0, true)).toEqual({ width: 300, height: 150 });
    expect(resizeBox("s", start, 0, 50, true)).toEqual({ width: 300, height: 150 });
    expect(resizeBox("se", start, 100, 5, true)).toEqual({ width: 300, height: 150 });
    expect(resizeBox("se", start, 2, 100, true)).toEqual({ width: 400, height: 200 });
  });

  it("never goes below the minimum, and doubles for a centred box", () => {
    expect(resizeBox("e", start, -500, 0, false)).toEqual({ width: 4, height: null });
    expect(resizeBox("e", start, 10, 0, false, { x: 2, y: 1 })).toEqual({
      width: 220,
      height: null,
    });
    expect(resizeBox("sw", start, -10, 10, false, { x: 2, y: 2 })).toEqual({
      width: 220,
      height: 120,
    });
  });
});

describe("which resize handles tell the truth", () => {
  const span = (start: number, size: number) => ({ start, end: start + size });

  it("reads from a small change of size which edges move", () => {
    // Normal flow: the left edge stays, the right one takes the whole change.
    expect(anchorOf(span(100, 200), span(100, 192))).toEqual({ start: 0, end: 1 });
    // Pushed to the right: the other way round.
    expect(anchorOf(span(100, 200), span(108, 192))).toEqual({ start: 1, end: 0 });
    // Centred: half each.
    expect(anchorOf(span(100, 200), span(104, 192))).toEqual({ start: 0.5, end: 0.5 });
    // Growing says the same as shrinking.
    expect(anchorOf(span(100, 200), span(96, 208))).toEqual({ start: 0.5, end: 0.5 });
    // The layout did not let the size change: nothing was learnt.
    expect(anchorOf(span(100, 200), span(100, 200))).toBeNull();
    expect(anchorOf(span(100, 200), span(100.2, 200))).toBeNull();
  });

  it("gives a box in normal flow only the handles that can do what they show", () => {
    const flow = { x: planAxis({ start: 0, end: 1 }), y: planAxis({ start: 0, end: 1 }) };
    expect(handlesOf(flow)).toEqual(["s", "e", "se"]);
    expect(flow.x.end).toEqual({ factor: 1 });
    expect(flow.x.start).toBeNull();
    // Nothing measured: the same, as a box grows right and down unless something says otherwise.
    expect(handlesOf({ x: planAxis(null), y: planAxis(null) })).toEqual(["s", "e", "se"]);
  });

  it("gives a centred box both sides, each moving half as far as the box grows", () => {
    const centred = { x: planAxis({ start: 0.5, end: 0.5 }), y: planAxis({ start: 0, end: 1 }) };
    expect(handlesOf(centred)).toEqual(["s", "e", "w", "se", "sw"]);
    expect(centred.x.start).toEqual({ factor: 2 });
    expect(centred.x.end).toEqual({ factor: 2 });
  });

  it("gives a right-aligned box its left edge, and a bottom-aligned one its top", () => {
    const pushed = { x: planAxis({ start: 1, end: 0 }), y: planAxis({ start: 1, end: 0 }) };
    expect(handlesOf(pushed)).toEqual(["n", "w", "nw"]);
    expect(pushed.x.start).toEqual({ factor: 1 });
  });

  it("drags a held edge through the offset that positions the box", () => {
    const left = { property: "left" };
    const top = { property: "top" };
    const right = { property: "right" };
    const pinned = {
      x: planAxis({ start: 0, end: 1 }, { start: left, end: right }),
      y: planAxis({ start: 0, end: 1 }, { start: top }),
    };
    expect(handlesOf(pinned)).toEqual(["n", "s", "e", "w", "ne", "nw", "se", "sw"]);
    // The held edge moves by its offset; the free edge needs none.
    expect(edgesOf("nw", pinned)).toEqual({
      x: { factor: 1, offset: left },
      y: { factor: 1, offset: top },
    });
    expect(edgesOf("se", pinned)).toEqual({ x: { factor: 1 }, y: { factor: 1 } });
    expect(edgesOf("n", pinned)).toEqual({ x: null, y: { factor: 1, offset: top } });
    // Positioned from the right: now the right edge is the held one.
    const fromRight = planAxis({ start: 1, end: 0 }, { start: left, end: right });
    expect(fromRight).toEqual({ start: { factor: 1 }, end: { factor: 1, offset: right } });
  });

  it("never lets a nearly fixed edge demand a huge change", () => {
    expect(planAxis({ start: 0.05, end: 0.95 }).start).toBeNull();
    expect(planAxis({ start: 0.15, end: 0.85 }).start).toEqual({ factor: 4 });
  });

  it("keeps the far corner on a box too small for every handle", () => {
    expect(fewHandles(["n", "s", "e", "w", "ne", "nw", "se", "sw"])).toEqual(["s", "e", "se"]);
    expect(fewHandles(["n", "w", "nw"])).toEqual(["n", "w", "nw"]);
    expect(fewHandles([])).toEqual([]);
  });
});

describe("marqueeHits", () => {
  const nodes = [
    { id: "section", parentId: null, rect: { x: 0, y: 0, width: 1000, height: 400 } },
    { id: "card1", parentId: "section", rect: { x: 20, y: 20, width: 200, height: 200 } },
    { id: "title1", parentId: "card1", rect: { x: 30, y: 30, width: 180, height: 40 } },
    { id: "card2", parentId: "section", rect: { x: 240, y: 20, width: 200, height: 200 } },
    { id: "title2", parentId: "card2", rect: { x: 250, y: 30, width: 180, height: 40 } },
  ];

  it("takes what is fully enclosed, at the outermost level", () => {
    expect(marqueeHits(nodes, { x: 10, y: 10, width: 440, height: 220 })).toEqual([
      "card1",
      "card2",
    ]);
    expect(marqueeHits(nodes, { x: 25, y: 25, width: 190, height: 50 })).toEqual(["title1"]);
  });

  it("with nothing enclosed, takes the innermost elements it touches", () => {
    expect(marqueeHits(nodes, { x: 100, y: 40, width: 200, height: 10 })).toEqual([
      "title1",
      "title2",
    ]);
    expect(marqueeHits(nodes, { x: 600, y: 300, width: 50, height: 50 })).toEqual(["section"]);
    expect(marqueeHits(nodes, { x: 600, y: 300, width: 0, height: 0 })).toEqual([]);
  });
});

describe("spacingSpec", () => {
  it("padding grows inwards, margin outwards", () => {
    expect(spacingSpec("padding:top", false, false)?.delta(0, 10)).toBe(10);
    expect(spacingSpec("padding:right", false, false)?.delta(10, 0)).toBe(-10);
    expect(spacingSpec("margin:top", false, false)?.delta(0, 10)).toBe(-10);
    expect(spacingSpec("margin:right", false, false)?.delta(10, 0)).toBe(10);
  });

  it("Shift takes the opposite side along, Alt all four", () => {
    expect(spacingSpec("padding:left", true, false)?.properties).toEqual([
      "padding-left",
      "padding-right",
    ]);
    expect(spacingSpec("margin:top", false, true)?.properties).toHaveLength(4);
  });

  it("gap and radius", () => {
    expect(spacingSpec("gap:both:y", false, false)).toMatchObject({ properties: ["gap"] });
    expect(spacingSpec("gap:both:y", false, false)?.delta(5, 9)).toBe(9);
    expect(spacingSpec("gap:column", false, false)?.delta(5, 9)).toBe(5);
    expect(spacingSpec("radius:br", false, false)?.properties).toEqual(["border-radius"]);
    expect(spacingSpec("radius:br", false, true)?.properties).toEqual([
      "border-bottom-right-radius",
    ]);
    expect(spacingSpec("radius:br", false, false)?.delta(-10, -10)).toBe(10);
    expect(spacingSpec("nonsense:x", false, false)).toBeNull();
  });
});
