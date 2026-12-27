import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  declarationProblem,
  declarationsToText,
  diffDeclarations,
  parseCssText,
} from "./css-text.ts";

/** A stand-in for CSS.supports(): knows three properties and refuses the value "nope". */
const supports = (property: string, value: string) =>
  ["color", "padding-top", "background-image", "margin"].includes(property) && value !== "nope";

describe("parseCssText", () => {
  it("reads declarations, whatever the spacing", () => {
    const parsed = parseCssText("color: red;\n  padding-top:12px ;\n\nmargin: 0 auto", supports);
    expect(parsed.problems).toEqual([]);
    expect(parsed.declarations).toEqual({ color: "red", "padding-top": "12px", margin: "0 auto" });
  });

  it("does not cut inside a string, a url or brackets", () => {
    const parsed = parseCssText(
      'background-image: url("data:image/svg+xml;utf8,<svg/>");\n--note: "a;b";\ncolor: red !important;',
      supports,
    );
    expect(parsed.problems).toEqual([]);
    expect(parsed.declarations).toEqual({
      "background-image": 'url("data:image/svg+xml;utf8,<svg/>")',
      "--note": '"a;b"',
      color: "red !important",
    });
  });

  it("keeps the case of a custom property and lowers every other name", () => {
    const parsed = parseCssText("--Brand: #fff; COLOR: red;", supports);
    expect(parsed.declarations).toEqual({ "--Brand": "#fff", color: "red" });
  });

  it("reports each bad line and where it is", () => {
    const parsed = parseCssText(
      "color: red;\ncolor red;\nfloat: left;\npadding-top: nope;\n/* note */\nmargin: (;",
      supports,
    );
    expect(parsed.declarations).toEqual({ color: "red" });
    expect(parsed.problems).toEqual([
      { line: 2, text: "color red", reason: "syntax" },
      { line: 3, text: "float: left", reason: "value" },
      { line: 4, text: "padding-top: nope", reason: "value" },
      { line: 6, text: "margin: (;", reason: "syntax" },
    ]);
  });

  it("refuses a pasted rule: selectors and braces are not declarations", () => {
    const parsed = parseCssText("div { color: red; }", supports);
    expect(parsed.declarations).toEqual({});
    expect(parsed.problems.length).toBeGreaterThan(0);
  });

  it("lets the later of two declarations win", () => {
    expect(parseCssText("color: red; color: blue;", supports).declarations).toEqual({
      color: "blue",
    });
  });

  it("reads back what declarationsToText writes", async () => {
    const declaration = fc.record({
      property: fc.constantFrom("color", "padding-top", "margin", "--x", "--y-2"),
      value: fc.constantFrom("red", "12px", "0 auto", 'url("a;b")', "var(--x, 1px)"),
    });
    await fc.assert(
      fc.property(fc.array(declaration, { maxLength: 6 }), (list) => {
        const expected: Record<string, string> = {};
        for (const d of list) expected[d.property] = d.value;
        const parsed = parseCssText(declarationsToText(list), () => true);
        expect(parsed.problems).toEqual([]);
        expect(parsed.declarations).toEqual(expected);
      }),
    );
  });
});

describe("declarationProblem", () => {
  it("names what is wrong", () => {
    expect(declarationProblem("color", "red", supports)).toBeNull();
    expect(declarationProblem("co lor", "red", supports)).toBe("property");
    expect(declarationProblem("color", "", supports)).toBe("value");
    expect(declarationProblem("color", "red; margin: 0", supports)).toBe("value");
    expect(declarationProblem("color", "red } body { color: blue", supports)).toBe("value");
    expect(declarationProblem("color", "nope", supports)).toBe("value");
    // A custom property takes anything self-contained; the browser is not asked.
    expect(declarationProblem("--anything", "{ a: b }", supports)).toBeNull();
    expect(declarationProblem("--anything", "a; b", supports)).toBe("value");
  });
});

describe("diffDeclarations", () => {
  it("sends only what changed, and an empty value for what is gone", () => {
    expect(
      diffDeclarations({ color: "red", margin: "0", width: "1px" }, { color: "blue", margin: "0" }),
    ).toEqual({ color: "blue", width: "" });
    expect(diffDeclarations({ color: "red" }, { color: "red" })).toEqual({});
  });
});
