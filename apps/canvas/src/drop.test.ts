import { describe, expect, it } from "vitest";
import {
  type ChildBox,
  type ContainerLayout,
  inEdgeZone,
  insertionIndex,
  layoutFromStyle,
} from "./drop.ts";

const box = { x: 0, y: 0, width: 300, height: 300 };
const layout = (flow: ContainerLayout["flow"], wrap = false, rtl = false) => ({ flow, wrap, rtl });
const kid = (index: number, x: number, y: number, width = 100, height = 100): ChildBox => ({
  index,
  rect: { x, y, width, height },
});

describe("layoutFromStyle", () => {
  const style = (display: string, flexDirection = "row", flexWrap = "nowrap") => ({
    display,
    flexDirection,
    flexWrap,
    direction: "ltr",
  });
  it("classifies containers", () => {
    expect(layoutFromStyle(style("block")).flow).toBe("block");
    expect(layoutFromStyle(style("flex")).flow).toBe("row");
    expect(layoutFromStyle(style("inline-flex", "column-reverse")).flow).toBe("column-reverse");
    expect(layoutFromStyle(style("flex", "row", "wrap")).wrap).toBe(true);
    expect(layoutFromStyle(style("grid")).flow).toBe("grid");
    expect(layoutFromStyle(style("block"), true).flow).toBe("inline");
  });
});

describe("insertionIndex", () => {
  const column = [kid(0, 0, 0, 300), kid(1, 0, 100, 300), kid(2, 0, 200, 300)];
  const row = [kid(0, 0, 0), kid(1, 100, 0), kid(2, 200, 0)];

  it("block flow: by vertical centre", () => {
    expect(insertionIndex(layout("block"), box, column, { x: 5, y: 10 }, 3).index).toBe(0);
    expect(insertionIndex(layout("block"), box, column, { x: 5, y: 60 }, 3).index).toBe(1);
    expect(insertionIndex(layout("block"), box, column, { x: 5, y: 160 }, 3).index).toBe(2);
    expect(insertionIndex(layout("block"), box, column, { x: 5, y: 290 }, 3).index).toBe(3);
  });

  it("block flow: the line sits between the neighbours and spans the container", () => {
    const gap = [kid(0, 0, 0, 300, 80), kid(1, 0, 120, 300, 80)];
    const { line } = insertionIndex(layout("block"), box, gap, { x: 5, y: 100 }, 2);
    expect(line).toEqual({ x1: 0, y1: 100, x2: 300, y2: 100 });
  });

  it("flex column and column-reverse", () => {
    expect(insertionIndex(layout("column"), box, column, { x: 5, y: 160 }, 3).index).toBe(2);
    // Reversed: document order 0,1,2 is drawn bottom to top.
    const reversed = [kid(0, 0, 200, 300), kid(1, 0, 100, 300), kid(2, 0, 0, 300)];
    expect(insertionIndex(layout("column-reverse"), box, reversed, { x: 5, y: 290 }, 3).index).toBe(
      0,
    );
    expect(insertionIndex(layout("column-reverse"), box, reversed, { x: 5, y: 160 }, 3).index).toBe(
      1,
    );
    expect(insertionIndex(layout("column-reverse"), box, reversed, { x: 5, y: 10 }, 3).index).toBe(
      3,
    );
  });

  it("flex row: by horizontal centre, with a vertical line", () => {
    expect(insertionIndex(layout("row"), box, row, { x: 10, y: 50 }, 3).index).toBe(0);
    const middle = insertionIndex(layout("row"), box, row, { x: 160, y: 50 }, 3);
    expect(middle.index).toBe(2);
    expect(middle.line).toEqual({ x1: 200, y1: 0, x2: 200, y2: 100 });
    expect(insertionIndex(layout("row"), box, row, { x: 290, y: 50 }, 3).index).toBe(3);
  });

  it("flex row-reverse and rtl mirror the row", () => {
    const reversed = [kid(0, 200, 0), kid(1, 100, 0), kid(2, 0, 0)];
    expect(insertionIndex(layout("row-reverse"), box, reversed, { x: 290, y: 50 }, 3).index).toBe(
      0,
    );
    expect(insertionIndex(layout("row-reverse"), box, reversed, { x: 10, y: 50 }, 3).index).toBe(3);
    expect(
      insertionIndex(layout("row", false, true), box, reversed, { x: 160, y: 50 }, 3).index,
    ).toBe(1);
    // row-reverse in rtl runs left to right again.
    expect(
      insertionIndex(layout("row-reverse", false, true), box, row, { x: 160, y: 50 }, 3).index,
    ).toBe(2);
  });

  it("wrapped rows and grids: line first, then position in the line", () => {
    const grid = [kid(0, 0, 0), kid(1, 100, 0), kid(2, 200, 0), kid(3, 0, 100), kid(4, 100, 100)];
    expect(insertionIndex(layout("grid", true), box, grid, { x: 110, y: 50 }, 5).index).toBe(1);
    expect(insertionIndex(layout("grid", true), box, grid, { x: 290, y: 50 }, 5).index).toBe(3);
    expect(insertionIndex(layout("grid", true), box, grid, { x: 10, y: 150 }, 5).index).toBe(3);
    expect(insertionIndex(layout("row", true), box, grid, { x: 290, y: 150 }, 5).index).toBe(5);
    // Below every line: the last line is used.
    expect(insertionIndex(layout("grid", true), box, grid, { x: 60, y: 290 }, 5).index).toBe(4);
    const { line } = insertionIndex(layout("grid", true), box, grid, { x: 110, y: 150 }, 5);
    expect(line).toEqual({ x1: 100, y1: 100, x2: 100, y2: 200 });
  });

  it("inline runs behave like wrapped rows", () => {
    const words = [kid(0, 0, 0, 80, 20), kid(1, 80, 0, 80, 20), kid(2, 0, 20, 80, 20)];
    expect(insertionIndex(layout("inline", true), box, words, { x: 90, y: 10 }, 3).index).toBe(1);
    expect(insertionIndex(layout("inline", true), box, words, { x: 70, y: 30 }, 3).index).toBe(3);
  });

  it("children without boxes keep their index", () => {
    // Child 0 and 2 are text nodes with no rect of their own.
    const sparse = [kid(1, 0, 0, 300), kid(3, 0, 100, 300)];
    expect(insertionIndex(layout("block"), box, sparse, { x: 5, y: 10 }, 4).index).toBe(1);
    expect(insertionIndex(layout("block"), box, sparse, { x: 5, y: 60 }, 4).index).toBe(2);
    expect(insertionIndex(layout("block"), box, sparse, { x: 5, y: 190 }, 4).index).toBe(4);
  });

  it("an empty container appends", () => {
    expect(insertionIndex(layout("block"), box, [], { x: 5, y: 10 }, 0).index).toBe(0);
    expect(insertionIndex(layout("row"), box, [], { x: 5, y: 10 }, 2).index).toBe(2);
  });
});

describe("inEdgeZone", () => {
  const rect = { x: 0, y: 100, width: 200, height: 100 };
  it("is the band next to the edges on the parent's axis", () => {
    expect(inEdgeZone(rect, { x: 50, y: 104 }, true)).toBe(true);
    expect(inEdgeZone(rect, { x: 50, y: 150 }, true)).toBe(false);
    expect(inEdgeZone(rect, { x: 50, y: 196 }, true)).toBe(true);
    expect(inEdgeZone(rect, { x: 3, y: 150 }, false)).toBe(true);
    expect(inEdgeZone(rect, { x: 3, y: 150 }, true)).toBe(false);
  });
  it("shrinks for small boxes so the inside stays reachable", () => {
    const small = { x: 0, y: 0, width: 200, height: 16 };
    expect(inEdgeZone(small, { x: 5, y: 8 }, true)).toBe(false);
  });
});
