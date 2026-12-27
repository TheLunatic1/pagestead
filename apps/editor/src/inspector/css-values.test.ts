import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  collapseBox,
  cssUrl,
  expandBox,
  formatFilters,
  formatGradient,
  formatLayers,
  formatShadows,
  formatTracks,
  formatTransform,
  formatTransitions,
  IDENTITY,
  layerKind,
  parseFilters,
  parseGradient,
  parseLayers,
  parseShadows,
  parseSpan,
  parseTracks,
  parseTransform,
  parseTransitions,
  splitTop,
  stopPercents,
  urlOf,
} from "./css-values.ts";

const px = fc.integer({ min: -40, max: 40 }).map((n) => `${n}px`);
const color = fc.constantFrom("#000000", "rgb(0 0 0 / 0.2)", "var(--shadow)", "oklch(60% 0.1 20)");

describe("splitTop", () => {
  it("leaves brackets and strings whole", () => {
    expect(splitTop("a, rgb(1, 2, 3), 'x, y'", ",")).toEqual(["a", "rgb(1, 2, 3)", "'x, y'"]);
    expect(splitTop("1px  calc(1px + 2px)\tred", " ")).toEqual(["1px", "calc(1px + 2px)", "red"]);
    expect(splitTop("", ",")).toEqual([]);
  });
});

describe("box-shadow", () => {
  it("reads the usual forms", () => {
    expect(parseShadows("none")).toEqual([]);
    expect(parseShadows("0 1px 2px rgba(0, 0, 0, 0.3), inset 0 0 0 1px red")).toEqual([
      { inset: false, x: "0", y: "1px", blur: "2px", spread: "0px", color: "rgba(0, 0, 0, 0.3)" },
      { inset: true, x: "0", y: "0", blur: "0", spread: "1px", color: "red" },
    ]);
    expect(parseShadows("#000 0 2px 4px")?.[0]?.color).toBe("#000");
  });

  it("gives up on what it cannot hold", () => {
    expect(parseShadows("var(--shadow-md)")).toBeNull();
    expect(parseShadows("1px red blue 2px")).toBeNull();
  });

  it("round-trips a list of shadows", async () => {
    const shadow = fc.record({ inset: fc.boolean(), x: px, y: px, blur: px, spread: px, color });
    await fc.assert(
      fc.property(fc.array(shadow, { minLength: 1, maxLength: 4 }), (list) => {
        expect(parseShadows(formatShadows(list))).toEqual(list);
      }),
    );
  });
});

describe("filter", () => {
  it("round-trips a list of functions", () => {
    const text = "blur(4px) brightness(110%) drop-shadow(0 1px 2px rgb(0 0 0 / 0.4))";
    const filters = parseFilters(text)!;
    expect(filters.map((f) => f.name)).toEqual(["blur", "brightness", "drop-shadow"]);
    expect(formatFilters(filters)).toBe(text);
    expect(parseFilters("none")).toEqual([]);
    expect(parseFilters("url(#f) 4px")).toBeNull();
  });
});

describe("transform", () => {
  it("reads and writes the canonical list", () => {
    const parsed = parseTransform("translate(10px, 20%) rotate(45deg) scale(1.5)")!;
    expect(parsed).toEqual({
      ...IDENTITY,
      x: "10px",
      y: "20%",
      rotate: "45deg",
      scaleX: "1.5",
      scaleY: "1.5",
    });
    expect(formatTransform(parsed)).toBe("translate(10px, 20%) rotate(45deg) scale(1.5)");
    expect(formatTransform(IDENTITY)).toBe("");
    expect(parseTransform("")).toEqual(IDENTITY);
  });

  it("refuses a list whose order it would change", () => {
    expect(parseTransform("rotate(45deg) translate(10px, 0)")).toBeNull();
    expect(parseTransform("matrix(1, 0, 0, 1, 0, 0)")).toBeNull();
    expect(parseTransform("translateX(4px)")).toBeNull();
    expect(parseTransform("scale(1) scale(2)")).toBeNull();
  });

  it("round-trips through text", async () => {
    const deg = fc.integer({ min: -180, max: 180 }).map((n) => `${n}deg`);
    const factor = fc.integer({ min: 1, max: 30 }).map((n) => String(n / 10));
    await fc.assert(
      fc.property(px, px, deg, factor, factor, (x, y, rotate, scaleX, scaleY) => {
        const transform = { ...IDENTITY, x, y, rotate, scaleX, scaleY };
        const back = parseTransform(formatTransform(transform))!;
        expect(formatTransform(back)).toBe(formatTransform(transform));
      }),
    );
  });
});

describe("transition", () => {
  it("reads property, duration, easing and delay in any order", () => {
    expect(
      parseTransitions("opacity 200ms ease-in-out, transform .3s cubic-bezier(0.2, 0, 0, 1) 50ms"),
    ).toEqual([
      { property: "opacity", duration: "200ms", easing: "ease-in-out", delay: "0s" },
      {
        property: "transform",
        duration: ".3s",
        easing: "cubic-bezier(0.2, 0, 0, 1)",
        delay: "50ms",
      },
    ]);
    expect(parseTransitions("0.2s")).toEqual([
      { property: "all", duration: "0.2s", easing: "ease", delay: "0s" },
    ]);
    expect(parseTransitions("none")).toEqual([]);
    expect(parseTransitions("opacity 1s 2s 3s")).toBeNull();
  });

  it("writes back what it read", () => {
    const text = "opacity 200ms ease-in-out, transform 0.3s ease 50ms";
    expect(formatTransitions(parseTransitions(text)!)).toBe(text);
  });
});

describe("gradients", () => {
  it("reads linear and radial gradients with their stops", () => {
    expect(parseGradient("linear-gradient(135deg, #ff7500 0%, rgb(0 0 0 / 0.5) 100%)")).toEqual({
      kind: "linear",
      repeating: false,
      direction: "135deg",
      stops: [
        { color: "#ff7500", position: "0%" },
        { color: "rgb(0 0 0 / 0.5)", position: "100%" },
      ],
    });
    const radial = parseGradient("radial-gradient(circle at top left, red, blue 40%, green)")!;
    expect(radial.kind).toBe("radial");
    expect(radial.direction).toBe("circle at top left");
    expect(radial.stops).toHaveLength(3);
    expect(parseGradient("linear-gradient(red, blue)")?.direction).toBe("180deg");
    expect(parseGradient("linear-gradient(to right, red, blue)")?.direction).toBe("to right");
  });

  it("refuses what the stop editor cannot show", () => {
    expect(parseGradient("conic-gradient(red, blue)")).toBeNull();
    expect(parseGradient("linear-gradient(red, 30%, blue)")).toBeNull();
    expect(parseGradient("linear-gradient(red 10% 20%, blue)")).toBeNull();
    expect(parseGradient("linear-gradient(red)")).toBeNull();
    expect(parseGradient("url(a.png)")).toBeNull();
  });

  it("round-trips", () => {
    for (const text of [
      "linear-gradient(90deg, red 0%, blue 100%)",
      "repeating-linear-gradient(45deg, #fff 0%, #000 10%)",
      "radial-gradient(circle at center, var(--a), var(--b) 60%)",
    ])
      expect(formatGradient(parseGradient(text)!)).toBe(text);
  });

  it("places unpositioned stops evenly between their neighbours", () => {
    const stops = (...positions: string[]) =>
      positions.map((position) => ({ color: "red", position }));
    expect(stopPercents(stops("", ""))).toEqual([0, 100]);
    expect(stopPercents(stops("", "", "", ""))).toEqual([0, 100 / 3, 200 / 3, 100]);
    expect(stopPercents(stops("10%", "", "50%", ""))).toEqual([10, 30, 50, 100]);
    expect(stopPercents(stops("10px", ""))).toBeNull();
  });
});

describe("background layers", () => {
  it("quotes and reads back any address", async () => {
    await fc.assert(
      fc.property(fc.string({ maxLength: 40 }), (text) => {
        const url = text.replace(/[\n\r\f]/g, "").trim();
        expect(urlOf(cssUrl(url))).toBe(url);
      }),
    );
    expect(urlOf("url(a.png)")).toBe("a.png");
    expect(urlOf("url('a b.png')")).toBe("a b.png");
    expect(urlOf("linear-gradient(red, blue)")).toBeNull();
  });

  it("pairs each image with its size, position and repeat", () => {
    const layers = parseLayers(
      'url("a.png"), linear-gradient(red, blue)',
      "cover",
      "center, 0% 0%",
      "",
    );
    expect(layers).toEqual([
      { image: 'url("a.png")', size: "cover", position: "center", repeat: "" },
      { image: "linear-gradient(red, blue)", size: "cover", position: "0% 0%", repeat: "" },
    ]);
    expect(layers.map((layer) => layerKind(layer.image))).toEqual(["image", "linear"]);
    expect(formatLayers(layers)).toEqual({
      "background-image": 'url("a.png"), linear-gradient(red, blue)',
      "background-size": "cover, cover",
      "background-position": "center, 0% 0%",
      "background-repeat": "",
    });
    expect(parseLayers("none", "", "", "")).toEqual([]);
    expect(formatLayers([])["background-image"]).toBe("");
  });
});

describe("grid tracks", () => {
  it("expands repeat() and collapses equal tracks", () => {
    expect(parseTracks("repeat(3, minmax(0, 1fr))")).toEqual(Array(3).fill("minmax(0, 1fr)"));
    expect(parseTracks("200px 1fr auto")).toEqual(["200px", "1fr", "auto"]);
    expect(parseTracks("repeat(2, 100px 1fr)")).toEqual(["100px", "1fr", "100px", "1fr"]);
    expect(parseTracks("none")).toEqual([]);
    expect(formatTracks(["1fr", "1fr", "1fr"])).toBe("repeat(3, 1fr)");
    expect(formatTracks(["200px", "1fr"])).toBe("200px 1fr");
    expect(formatTracks(["1fr"])).toBe("1fr");
    expect(formatTracks([])).toBe("");
  });

  it("leaves templates it cannot list", () => {
    expect(parseTracks("repeat(auto-fill, minmax(200px, 1fr))")).toBeNull();
    expect(parseTracks("[full-start] 1fr [full-end]")).toBeNull();
    expect(parseTracks("subgrid")).toBeNull();
  });

  it("round-trips any list of plain tracks", async () => {
    const track = fc.constantFrom("1fr", "2fr", "auto", "200px", "minmax(0, 1fr)", "min-content");
    await fc.assert(
      fc.property(fc.array(track, { minLength: 1, maxLength: 12 }), (tracks) => {
        expect(parseTracks(formatTracks(tracks))).toEqual(tracks);
      }),
    );
  });

  it("reads a span", () => {
    expect(parseSpan("span 3")).toBe(3);
    expect(parseSpan("")).toBe(1);
    expect(parseSpan("1 / 3")).toBeNull();
  });
});

describe("box shorthands", () => {
  it("expands one to four values", () => {
    expect(expandBox("1px")).toEqual(["1px", "1px", "1px", "1px"]);
    expect(expandBox("1px 2px")).toEqual(["1px", "2px", "1px", "2px"]);
    expect(expandBox("1px 2px 3px")).toEqual(["1px", "2px", "3px", "2px"]);
    expect(expandBox("1px 2px 3px 4px")).toEqual(["1px", "2px", "3px", "4px"]);
    expect(expandBox("10px / 20px")).toBeNull();
    expect(expandBox("")).toBeNull();
  });

  it("collapses to the shortest form that expands back", async () => {
    const side = fc.constantFrom("0", "1px", "2px", "auto");
    await fc.assert(
      fc.property(fc.tuple(side, side, side, side), (sides) => {
        expect(expandBox(collapseBox(sides))).toEqual(sides);
      }),
    );
    expect(collapseBox(["1px", "1px", "1px", "1px"])).toBe("1px");
  });
});
