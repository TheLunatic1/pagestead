import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type Box, intersects, type PlacementInput, placeToolbar } from "./toolbar-placement.ts";

const view: Box = { left: 300, top: 100, right: 1100, bottom: 900 };
const bounds: Box = { left: 280, top: 80, right: 1120, bottom: 920 };
const toolbar = { width: 360, height: 36 };
const base = { view, bounds, toolbar, label: 18, gap: 6 };

const box = (left: number, top: number, width: number, height: number): Box => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
});

const toolbarBox = (at: { left: number; top: number }): Box =>
  box(at.left, at.top, toolbar.width, toolbar.height);

/** Where the canvas draws the selection's name tag: on top of its top-left corner. */
const tagBox = (selection: Box, label: number): Box =>
  box(selection.left, selection.top - label, 240, label);

describe("placeToolbar", () => {
  it("goes above the selection, clear of its name tag, when there is room", () => {
    const selection = box(400, 400, 300, 80);
    const at = placeToolbar({ ...base, selection })!;
    expect(at.side).toBe("above");
    expect(at.top + toolbar.height).toBeLessThanOrEqual(selection.top - base.label);
    expect(at.left).toBe(400);
    expect(intersects(toolbarBox(at), selection)).toBe(false);
    expect(intersects(toolbarBox(at), tagBox(selection, base.label))).toBe(false);
  });

  it("is docked at the bottom, off the next section, for a section at the top of the page", () => {
    const selection = box(300, 100, 800, 64);
    const at = placeToolbar({ ...base, selection, container: true })!;
    expect(at.side).toBe("docked");
    expect(at.top + toolbar.height).toBe(view.bottom - base.gap);
    expect(intersects(toolbarBox(at), box(300, 164, 800, 300))).toBe(false);
    // Near the bottom of the view that is where the section is: beside it as before.
    expect(
      placeToolbar({ ...base, selection: box(300, 700, 800, 150), container: true })!.side,
    ).toBe("above");
  });

  it("goes below when the selection is at the top of the page", () => {
    const selection = box(300, 100, 300, 64);
    const at = placeToolbar({ ...base, selection })!;
    expect(at.side).toBe("below");
    expect(at.top).toBe(selection.bottom + base.gap);
    expect(intersects(toolbarBox(at), selection)).toBe(false);
  });

  it("goes inside the top edge, under the tag, when the selection fills the view", () => {
    const selection = box(300, 100, 800, 2000);
    const at = placeToolbar({ ...base, selection })!;
    expect(at.side).toBe("inside");
    expect(at.top).toBeGreaterThanOrEqual(selection.top + base.label);
    expect(at.top + toolbar.height).toBeLessThanOrEqual(view.bottom);
  });

  it("stays under the top of the view when a tall selection is scrolled past it", () => {
    const selection = box(300, -600, 800, 2000);
    const at = placeToolbar({ ...base, selection })!;
    expect(at.side).toBe("inside");
    expect(at.top).toBe(view.top + base.label + base.gap);
  });

  it("keeps a toolbar wider than a narrow page inside the stage", () => {
    const phone: Box = { left: 600, top: 100, right: 990, bottom: 900 };
    const stage: Box = { left: 300, top: 80, right: 1100, bottom: 920 };
    const selection = box(900, 400, 80, 40);
    const at = placeToolbar({ ...base, view: phone, bounds: stage, selection })!;
    expect(at.left + toolbar.width).toBeLessThanOrEqual(stage.right);
    expect(at.left).toBeGreaterThanOrEqual(stage.left);
    expect(at.side).toBe("above");
  });

  it("goes beside the page for a selection as wide as it, when the stage has room", () => {
    const phone: Box = { left: 300, top: 100, right: 690, bottom: 900 };
    const stage: Box = { left: 100, top: 80, right: 1300, bottom: 920 };
    const section = box(300, 400, 390, 300);
    const at = placeToolbar({ ...base, view: phone, bounds: stage, selection: section })!;
    expect(at.side).toBe("beside");
    // Off the page altogether: it covers neither the section nor its neighbours.
    expect(at.left).toBeGreaterThanOrEqual(phone.right);
    expect(at.top).toBe(400);
    // Room on the left only.
    const left = placeToolbar({
      ...base,
      view: { ...phone, left: 900, right: 1290 },
      bounds: stage,
      selection: box(900, 400, 390, 300),
    })!;
    expect(left.side).toBe("beside");
    expect(left.left + toolbar.width).toBeLessThanOrEqual(900);
    // A small element keeps its toolbar next to it, and a full stage has no room beside.
    const small = placeToolbar({
      ...base,
      view: phone,
      bounds: stage,
      selection: box(320, 400, 80, 40),
    })!;
    expect(small.side).toBe("above");
    expect(placeToolbar({ ...base, selection: box(300, 400, 800, 300) })!.side).toBe("above");
  });

  it("is not shown for a selection scrolled out of view", () => {
    expect(placeToolbar({ ...base, selection: box(400, -300, 200, 100) })).toBeNull();
    expect(placeToolbar({ ...base, selection: box(400, 950, 200, 100) })).toBeNull();
  });

  it("never leaves the view, covers the tag, or overlaps a selection it sits beside", async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 200, max: 1200 }),
        fc.integer({ min: -400, max: 1100 }),
        fc.integer({ min: 4, max: 1200 }),
        fc.integer({ min: 4, max: 1600 }),
        fc.constantFrom(0.5, 1, 1.5),
        fc.boolean(),
        fc.boolean(),
        (left, top, width, height, zoom, wideStage, container) => {
          const input: PlacementInput = {
            ...base,
            container,
            label: 18 * zoom,
            selection: box(left, top, width, height),
            ...(wideStage ? { bounds: { ...bounds, right: 1600 } } : {}),
          };
          const at = placeToolbar(input);
          if (!at) return;
          const placed = toolbarBox(at);
          expect(placed.top).toBeGreaterThanOrEqual(view.top);
          expect(placed.bottom).toBeLessThanOrEqual(view.bottom);
          expect(placed.left).toBeGreaterThanOrEqual(input.bounds.left);
          expect(placed.right).toBeLessThanOrEqual(input.bounds.right);
          if (at.side === "beside") expect(intersects(placed, view)).toBe(false);
          else if (at.side !== "inside") {
            expect(intersects(placed, input.selection)).toBe(false);
            expect(intersects(placed, tagBox(input.selection, input.label))).toBe(false);
          } else {
            // Inside: the tag is drawn at the visible top edge; the toolbar starts under it.
            const tagBottom = Math.max(input.selection.top, view.top) + input.label;
            const pinned = placed.bottom === view.bottom - base.gap;
            expect(pinned || placed.top >= tagBottom).toBe(true);
          }
        },
      ),
      { numRuns: 500 },
    );
  });
});
