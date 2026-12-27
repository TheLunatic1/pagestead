import * as fc from "fast-check";
import { expect, it } from "vitest";
import { isBar, type PlacedBox, readingOrder, spread } from "./narrow.ts";

const box = (key: string, left: number, width: number, top = 0, height = 40): PlacedBox => ({
  key,
  at: { "justify-self": "start", "margin-left": `${left}%`, "margin-top": `${top}px` },
  width,
  height,
  fluid: false,
});

it("moves apart what would run into each other, and nothing else", () => {
  const bar = [box("logo", 0, 60), box("home", 27, 90, 4), box("about", 35, 85, 6)];
  const moved = spread(bar, 1200, 690);
  expect([...moved.keys()]).toEqual(["about"]);
  expect(moved.get("about")).toBeCloseTo(0.27 * 690 + 90 + 12);
  expect(spread([box("a", 0, 60), box("b", 50, 60)], 1200, 690).size).toBe(0);
});

it("knows that a text with a share of the width stays as wide as its words", () => {
  const text = (key: string, left: number) => ({ ...box(key, left, 95), fluid: true, words: 90 });
  expect(spread([text("home", 27), text("about", 35.5)], 1200, 690).size).toBe(1);
});

it("keeps things from touching that did not touch before", () => {
  // 100 of 700 is 100 px: exactly where the first one ends.
  expect(spread([box("a", 0, 100), box("b", 100 / 7, 100)], 1200, 700).size).toBe(1);
});

it("reads the words beside a picture before the picture", () => {
  const boxes = [
    { ...box("picture", 60, 480, 0), height: 320 },
    box("button two", 25, 120, 218),
    box("text", 8, 480, 92),
    box("button one", 8, 120, 218),
    box("title", 8, 480, 0),
  ];
  expect(readingOrder(boxes, 1200)).toEqual([
    "title",
    "text",
    "button one",
    "button two",
    "picture",
  ]);
});

it("pulls back what would hang out on the right", () => {
  const moved = spread([box("a", 60, 200), box("b", 80, 200)], 1200, 690);
  expect(moved.get("b")).toBeCloseTo(490);
  expect(moved.get("a")).toBeCloseTo(278);
});

it("leaves alone what lies on something on purpose, and what cannot fit", () => {
  const poster = { ...box("photo", 0, 1200, 0, 600) };
  expect(spread([poster, box("title", 10, 300, 200)], 1200, 690).size).toBe(0);
  expect(spread([box("a", 0, 500), box("b", 50, 500)], 1200, 690).size).toBe(0);
});

it("never leaves a collision where there is room, and keeps the order", async () => {
  await fc.assert(
    fc.property(
      fc.array(fc.tuple(fc.integer({ min: 20, max: 130 }), fc.integer({ min: 2, max: 60 })), {
        minLength: 1,
        maxLength: 4,
      }),
      (parts) => {
        let x = 0;
        const boxes = parts.map(([width, gap], i) => {
          x += gap;
          const made = box(String(i), (x / 1200) * 100, width);
          x += width;
          return made;
        });
        const moved = spread(boxes, 1200, 690);
        let end = 0;
        for (const each of boxes) {
          const at =
            moved.get(each.key) ?? (Number.parseFloat(each.at["margin-left"]!) / 100) * 690;
          expect(at).toBeGreaterThanOrEqual(end - 1.01);
          end = at + each.width;
        }
        expect(end).toBeLessThanOrEqual(691.01);
      },
    ),
  );
});

it("reads row by row, not by who is a few pixels higher", () => {
  const boxes = [box("home", 30, 90, 4), box("logo", 0, 60, 8), box("below", 0, 60, 80)];
  expect(readingOrder(boxes, 1200)).toEqual(["logo", "home", "below"]);
});

it("knows a bar from a section", () => {
  expect(isBar([box("logo", 0, 60), box("home", 30, 90, 6)], 1200)).toBe(true);
  expect(isBar([box("title", 0, 400), box("button", 60, 120)], 1200)).toBe(false);
  expect(isBar([box("title", 0, 100), box("button", 0, 120, 90)], 1200)).toBe(false);
});
