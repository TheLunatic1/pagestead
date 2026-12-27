import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { freeIssues, spotName, tidyRect } from "./free.ts";

const container = { x: 100, y: 50, width: 400, height: 200 };
const at = (x: number, y: number) => ({ x: 100 + x, y: 50 + y, width: 80, height: 40 });

describe("spotName", () => {
  it.each([
    [at(320, 80), "Middle right"],
    [at(0, 80), "Middle left"],
    [at(160, 80), "Middle center"],
    [at(0, 0), "Top left"],
    [at(320, 160), "Bottom right"],
    [at(33, 80), "Middle"],
    [at(160, 21), "Center"],
    [at(33, 21), ""],
  ])("names %j", (rect, name) => {
    expect(spotName(container, rect)).toBe(name);
  });

  it("does not name an axis the box fills", () => {
    expect(spotName(container, { x: 100, y: 130, width: 400, height: 40 })).toBe("Middle");
  });
});

describe("tidyRect", () => {
  const container = { x: 0, y: 0, width: 600, height: 200 };
  const rect = (x: number, y: number, width: number, height = 40) => ({ x, y, width, height });

  it("moves something the shortest way off the others", () => {
    expect(tidyRect(container, rect(90, 10, 100), [rect(0, 10, 100)])).toEqual(rect(112, 10, 100));
    // No room beside it: below.
    expect(tidyRect(container, rect(20, 10, 300), [rect(0, 10, 600)])).toEqual(rect(20, 62, 300));
  });

  it("brings what sticks out back in, and narrows what is wider than the container", () => {
    expect(tidyRect(container, rect(550, 10, 100), [])).toEqual(rect(500, 10, 100));
    expect(tidyRect(container, rect(50, -20, 900), [])).toEqual(rect(0, 0, 600));
  });

  it("always ends inside and clear of everything", async () => {
    const box = fc.record({
      x: fc.integer({ min: -200, max: 700 }),
      y: fc.integer({ min: -100, max: 400 }),
      width: fc.integer({ min: 5, max: 800 }),
      height: fc.integer({ min: 5, max: 200 }),
    });
    await fc.assert(
      fc.property(box, fc.array(box, { maxLength: 6 }), (one, others) => {
        const at = tidyRect(container, one, others);
        const kids = [{ id: "one", rect: at }, ...others.map((r, i) => ({ id: `${i}`, rect: r }))];
        const issues = freeIssues({ ...container, height: 100_000 }, kids);
        expect(issues.some(({ id }) => id === "one")).toBe(false);
      }),
    );
  });
});
