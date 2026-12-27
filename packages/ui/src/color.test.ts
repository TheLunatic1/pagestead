import { describe, expect, it } from "vitest";
import { formatColor, formatHex, hsvaToRgba, parseColor, rgbaToHsva } from "./color.ts";

describe("parseColor", () => {
  it("reads every hex length", () => {
    expect(parseColor("#fff")).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColor("#f008")).toEqual({ r: 255, g: 0, b: 0, a: 0.533 });
    expect(parseColor("#FF7500")).toEqual({ r: 255, g: 117, b: 0, a: 1 });
    expect(parseColor("#ff750080")).toEqual({ r: 255, g: 117, b: 0, a: 0.502 });
  });

  it("reads rgb() and rgba() in comma and space syntax", () => {
    expect(parseColor("rgb(255, 117, 0)")).toEqual({ r: 255, g: 117, b: 0, a: 1 });
    expect(parseColor("rgba(0,0,0,.5)")).toEqual({ r: 0, g: 0, b: 0, a: 0.5 });
    expect(parseColor("rgb(10 20 30)")).toEqual({ r: 10, g: 20, b: 30, a: 1 });
    expect(parseColor("rgb(10 20 30 / 0.25)")).toEqual({ r: 10, g: 20, b: 30, a: 0.25 });
    expect(parseColor("rgb(10 20 30 / 50%)")).toEqual({ r: 10, g: 20, b: 30, a: 0.5 });
    expect(parseColor("rgb(100%, 0%, 0%)")).toEqual({ r: 255, g: 0, b: 0, a: 1 });
  });

  it("clamps out-of-range channels", () => {
    expect(parseColor("rgba(300, -5, 0, 2)")).toEqual({ r: 255, g: 0, b: 0, a: 1 });
  });

  it("gives null for anything else", () => {
    for (const value of [
      "",
      "red",
      "#ff",
      "#ggg",
      "var(--x, #fff)",
      "hsl(0 100% 50%)",
      "rgb(1, 2)",
      "rgb(1 2 3 / 1 / 1)",
      "rgb(a, b, c)",
    ]) {
      expect(parseColor(value)).toBeNull();
    }
  });
});

describe("formatColor", () => {
  it("writes hex when opaque and rgba() otherwise", () => {
    expect(formatColor({ r: 255, g: 117, b: 0, a: 1 })).toBe("#ff7500");
    expect(formatColor({ r: 0, g: 0, b: 0, a: 0.5 })).toBe("rgba(0, 0, 0, 0.5)");
    expect(formatColor({ r: 12.4, g: 0, b: 255, a: 0.12345 })).toBe("rgba(12, 0, 255, 0.123)");
  });

  it("is stable through parseColor", () => {
    for (const value of ["#0f0f0f", "rgba(255, 117, 0, 0.35)", "#ffffff"]) {
      const parsed = parseColor(value);
      expect(parsed && formatColor(parsed)).toBe(value);
    }
  });
});

describe("formatHex", () => {
  it("adds the alpha pair only when translucent", () => {
    expect(formatHex({ r: 255, g: 117, b: 0, a: 1 })).toBe("#ff7500");
    expect(formatHex({ r: 255, g: 117, b: 0, a: 0.5 })).toBe("#ff750080");
  });
});

describe("hsv conversion", () => {
  it("round-trips rgb through hsv", () => {
    for (const hex of ["#ff7500", "#000000", "#ffffff", "#1a2b3c", "#00ff80", "#8000ff"]) {
      const rgba = parseColor(hex);
      expect(rgba && formatColor(hsvaToRgba(rgbaToHsva(rgba)))).toBe(hex);
    }
  });

  it("maps the primaries to their hues", () => {
    expect(rgbaToHsva({ r: 255, g: 0, b: 0, a: 1 })).toEqual({ h: 0, s: 1, v: 1, a: 1 });
    expect(rgbaToHsva({ r: 0, g: 255, b: 0, a: 1 }).h).toBe(120);
    expect(rgbaToHsva({ r: 0, g: 0, b: 255, a: 1 }).h).toBe(240);
    expect(hsvaToRgba({ h: 360, s: 1, v: 1, a: 1 })).toEqual({ r: 255, g: 0, b: 0, a: 1 });
  });
});
