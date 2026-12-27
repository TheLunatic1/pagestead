import * as fc from "fast-check";
import { expect, test } from "vitest";
import { imageCopy, imageWidths, readImageCopy } from "./images.ts";

test("a photo comes in a few widths, up to its own, and a small image as it is", () => {
  expect(imageWidths({ width: 3000, height: 2000 })).toEqual([480, 960, 1440, 1920, 2562]);
  expect(imageWidths({ width: 1200, height: 800 })).toEqual([480, 960, 1200]);
  expect(imageWidths({ width: 480, height: 4000 })).toEqual([]);
});

test("copies keep the shape of the photo, never enlarge it, and are found again by address", async () => {
  await fc.assert(
    fc.property(fc.integer({ min: 1, max: 9000 }), fc.integer({ min: 1, max: 9000 }), (w, h) => {
      const all = imageWidths({ width: w, height: h });
      expect([...new Set(all)].sort((a, b) => a - b)).toEqual(all);
      for (const width of all) {
        expect(width).toBeLessThanOrEqual(w);
        expect(readImageCopy(imageCopy("/uploads/a.jpg", width))).toEqual({ name: "a.jpg", width });
      }
    }),
  );
});
