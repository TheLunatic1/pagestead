import { MAX_DROPPED_FILE_BYTES, MAX_DROPPED_FILES } from "@pagestead/canvas-protocol";
import { describe, expect, it } from "vitest";
import { carriesFiles, pickImageFiles } from "./files.ts";

const file = (name: string, type: string, size = 100) => ({ name, type, size });

describe("files dragged in from the desktop", () => {
  it("knows a drag of files from a drag of text or markup", () => {
    expect(carriesFiles(["Files"])).toBe(true);
    expect(carriesFiles(["text/plain", "Files"])).toBe(true);
    expect(carriesFiles(["text/plain", "text/html"])).toBe(false);
    expect(carriesFiles([])).toBe(false);
    expect(carriesFiles(undefined)).toBe(false);
  });

  it("takes the images, in order, and counts the rest", () => {
    const dropped = [
      file("a.png", "image/png"),
      file("notes.txt", "text/plain"),
      file("b.svg", "image/svg+xml"),
      file("setup.exe", "application/x-msdownload"),
      // No type from the browser: the name is the hint.
      file("c.AVIF", ""),
      file("README", ""),
      file("empty.png", "image/png", 0),
      file("huge.png", "image/png", MAX_DROPPED_FILE_BYTES + 1),
      file("exact.jpg", "image/jpeg", MAX_DROPPED_FILE_BYTES),
    ];
    const { taken, skipped } = pickImageFiles(dropped);
    expect(taken.map((f) => f.name)).toEqual(["a.png", "b.svg", "c.AVIF", "exact.jpg"]);
    expect(skipped).toBe(5);
  });

  it("carries no more than one drop may hold", () => {
    const many = Array.from({ length: MAX_DROPPED_FILES + 3 }, (_, i) =>
      file(`${i}.png`, "image/png"),
    );
    const { taken, skipped } = pickImageFiles(many);
    expect(taken).toHaveLength(MAX_DROPPED_FILES);
    expect(taken[0]!.name).toBe("0.png");
    expect(skipped).toBe(3);
  });
});
