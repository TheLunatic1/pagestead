import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  channelsOf,
  colorFormatOf,
  formatColor,
  fromChannels,
  hslToRgb,
  hsvaToRgba,
  oklchToRgb,
  parseCssColor,
  rgbaToHsva,
  rgbToHsl,
  rgbToOklch,
  tokenNameOf,
  tokenReference,
} from "./color.ts";

const rgb = fc.record({
  r: fc.integer({ min: 0, max: 255 }),
  g: fc.integer({ min: 0, max: 255 }),
  b: fc.integer({ min: 0, max: 255 }),
});

describe("color conversions", () => {
  it("round-trips every sRGB color through HSV, HSL and OKLCH", async () => {
    await fc.assert(
      fc.property(rgb, (color) => {
        const viaHsv = hsvaToRgba(rgbaToHsva({ ...color, a: 1 }));
        const viaHsl = hslToRgb(rgbToHsl(color));
        const viaLch = oklchToRgb(rgbToOklch(color));
        for (const back of [viaHsv, viaHsl, viaLch]) {
          expect(Math.abs(back.r - color.r)).toBeLessThan(0.51);
          expect(Math.abs(back.g - color.g)).toBeLessThan(0.51);
          expect(Math.abs(back.b - color.b)).toBeLessThan(0.51);
        }
      }),
    );
  });

  it("matches the published OKLCH values of the primaries", () => {
    const red = rgbToOklch({ r: 255, g: 0, b: 0 });
    expect(red.l).toBeCloseTo(0.628, 3);
    expect(red.c).toBeCloseTo(0.2577, 3);
    expect(red.h).toBeCloseTo(29.23, 1);
    const white = rgbToOklch({ r: 255, g: 255, b: 255 });
    expect(white.l).toBeCloseTo(1, 4);
    expect(white.c).toBeLessThan(1e-3);
    expect(white.h).toBe(0);
  });

  it("brings an out-of-gamut OKLCH color into sRGB without changing its hue much", () => {
    const vivid = oklchToRgb({ l: 0.7, c: 0.4, h: 150 });
    for (const channel of [vivid.r, vivid.g, vivid.b]) {
      expect(channel).toBeGreaterThanOrEqual(0);
      expect(channel).toBeLessThanOrEqual(255);
    }
    expect(Math.abs(rgbToOklch(vivid).h - 150)).toBeLessThan(2);
  });
});

describe("parseCssColor", () => {
  it("reads every notation the picker writes", () => {
    expect(parseCssColor("#fff")).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseCssColor("#11223380")).toEqual({ r: 17, g: 34, b: 51, a: 0.502 });
    expect(parseCssColor("color(srgb 0.66 0.302 0)")).toEqual({ r: 168, g: 77, b: 0, a: 1 });
    expect(parseCssColor("color(srgb 1 0 0 / 0.5)")).toEqual({ r: 255, g: 0, b: 0, a: 0.5 });
    expect(parseCssColor("rgb(10 20 30 / 0.5)")).toEqual({ r: 10, g: 20, b: 30, a: 0.5 });
    expect(parseCssColor("rgba(10, 20, 30, 50%)")).toEqual({ r: 10, g: 20, b: 30, a: 0.5 });
    expect(parseCssColor("transparent")).toEqual({ r: 0, g: 0, b: 0, a: 0 });
    const hsl = parseCssColor("hsl(120 100% 50%)")!;
    expect([Math.round(hsl.r), Math.round(hsl.g), Math.round(hsl.b)]).toEqual([0, 255, 0]);
    const lch = parseCssColor("oklch(62.8% 0.2577 29.23)")!;
    expect([Math.round(lch.r), Math.round(lch.g), Math.round(lch.b)]).toEqual([255, 0, 0]);
  });

  it("leaves what only a browser can resolve", () => {
    for (const text of ["", "red", "var(--brand)", "rgb(1 2)", "#12", "hsl(a b c)", "oklch()"])
      expect(parseCssColor(text)).toBeNull();
  });

  it("reads back what formatColor writes, in every format", async () => {
    await fc.assert(
      fc.property(
        rgb,
        fc.integer({ min: 0, max: 100 }),
        fc.constantFrom("hex" as const, "rgb" as const, "hsl" as const, "oklch" as const),
        (color, percent, format) => {
          const source = { ...color, a: percent / 100 };
          const back = parseCssColor(formatColor(source, format));
          expect(back).not.toBeNull();
          // hsl and OKLCH are written with a few decimals, so allow a step of rounding.
          expect(Math.abs(back!.r - source.r)).toBeLessThan(1.5);
          expect(Math.abs(back!.g - source.g)).toBeLessThan(1.5);
          expect(Math.abs(back!.b - source.b)).toBeLessThan(1.5);
          expect(Math.abs(back!.a - source.a)).toBeLessThan(0.006);
          expect(colorFormatOf(formatColor(source, format))).toBe(format);
        },
      ),
    );
  });
});

describe("channels", () => {
  it("shows and reads the three numbers of a format", () => {
    const orange = { r: 255, g: 117, b: 0, a: 1 };
    expect(channelsOf(orange, "rgb")).toEqual(["255", "117", "0"]);
    for (const format of ["rgb", "hsl", "oklch"] as const) {
      const back = fromChannels(format, channelsOf(orange, format), 1)!;
      expect(Math.round(back.r)).toBe(255);
      expect(Math.abs(back.g - 117)).toBeLessThan(1.5);
      expect(Math.round(back.b)).toBe(0);
    }
    expect(fromChannels("rgb", ["1", "x", "3"], 1)).toBeNull();
  });
});

describe("tokens", () => {
  it("names the token a value points at", () => {
    expect(tokenReference("color-brand")).toBe("var(--color-brand)");
    expect(tokenNameOf("var(--color-brand)")).toBe("color-brand");
    expect(tokenNameOf("var( --color-brand , #fff)")).toBe("color-brand");
    expect(tokenNameOf("#fff")).toBeNull();
    expect(tokenNameOf("calc(var(--x) * 2)")).toBeNull();
  });
});
