import { describe, expect, it } from "vitest";
import {
  formatCssNumber,
  normalizeCssInput,
  numberWithoutUnit,
  parseCssNumber,
  resolveNumeric,
  stepNumber,
} from "./css-number.ts";

const plain = { shiftKey: false, altKey: false };

describe("parseCssNumber", () => {
  it("reads numbers with and without units", () => {
    expect(parseCssNumber("12px")).toEqual({ number: 12, unit: "px" });
    expect(parseCssNumber("1.5")).toEqual({ number: 1.5, unit: "" });
    expect(parseCssNumber("-0.02em")).toEqual({ number: -0.02, unit: "em" });
    expect(parseCssNumber(".5rem")).toEqual({ number: 0.5, unit: "rem" });
    expect(parseCssNumber(" 50% ")).toEqual({ number: 50, unit: "%" });
    expect(parseCssNumber("+3vw")).toEqual({ number: 3, unit: "vw" });
  });

  it("rejects everything that is not a plain number", () => {
    for (const value of ["auto", "calc(1rem + 2px)", "", "px", "12 px", "1px 2px", "var(--x)"]) {
      expect(parseCssNumber(value)).toBeNull();
    }
  });
});

describe("formatCssNumber", () => {
  it("rounds to three decimals without trailing zeros", () => {
    expect(formatCssNumber(12, "px")).toBe("12px");
    expect(formatCssNumber(1.23456, "rem")).toBe("1.235rem");
    expect(formatCssNumber(1.5, "")).toBe("1.5");
    expect(formatCssNumber(0.1 + 0.2, "em")).toBe("0.3em");
    expect(formatCssNumber(2.0004, "px")).toBe("2px");
  });

  it("never writes a negative zero", () => {
    expect(formatCssNumber(-0, "px")).toBe("0px");
    expect(formatCssNumber(-0.0001, "px")).toBe("0px");
  });

  it("round-trips with parseCssNumber", () => {
    for (const value of ["12px", "-0.02em", "0.5rem", "100%", "1.5"]) {
      const parsed = parseCssNumber(value);
      expect(parsed && formatCssNumber(parsed.number, parsed.unit)).toBe(value);
    }
  });
});

describe("stepNumber", () => {
  it("moves one step per unit of delta", () => {
    expect(stepNumber(10, 1, 1, plain)).toBe(11);
    expect(stepNumber(10, -4, 0.5, plain)).toBe(8);
  });

  it("applies the Shift and Alt multipliers", () => {
    expect(stepNumber(10, 1, 1, { shiftKey: true, altKey: false })).toBe(20);
    expect(stepNumber(10, 1, 1, { shiftKey: false, altKey: true })).toBe(10.1);
    expect(stepNumber(0.1, 2, 1, { shiftKey: false, altKey: true })).toBe(0.3);
  });

  it("stays inside the range", () => {
    expect(stepNumber(1, -5, 1, plain, 0)).toBe(0);
    expect(stepNumber(99, 5, 1, plain, 0, 100)).toBe(100);
  });
});

describe("resolveNumeric", () => {
  it("uses the value when it is numeric", () => {
    expect(resolveNumeric("12px", "auto", "rem")).toEqual({ number: 12, unit: "px" });
    expect(resolveNumeric("12", undefined, "px")).toEqual({ number: 12, unit: "px" });
  });

  it("falls back to the placeholder, then to zero", () => {
    expect(resolveNumeric("", "16px", "px")).toEqual({ number: 16, unit: "px" });
    expect(resolveNumeric("auto", "auto", "px")).toEqual({ number: 0, unit: "px" });
    expect(resolveNumeric("", undefined, undefined)).toEqual({ number: 0, unit: "" });
  });
});

describe("normalizeCssInput", () => {
  it("appends the default unit to bare numbers only", () => {
    expect(normalizeCssInput("12", "px")).toBe("12px");
    expect(normalizeCssInput("12rem", "px")).toBe("12rem");
    expect(normalizeCssInput("1.5", undefined)).toBe("1.5");
  });

  it("passes raw CSS through and keeps empty as unset", () => {
    expect(normalizeCssInput(" calc(1rem + 2px) ", "px")).toBe("calc(1rem + 2px)");
    expect(normalizeCssInput("auto", "px")).toBe("auto");
    expect(normalizeCssInput("  ", "px")).toBe("");
  });

  it("clamps numbers to the range", () => {
    expect(normalizeCssInput("-4", "px", 0)).toBe("0px");
    expect(normalizeCssInput("140%", undefined, 0, 100)).toBe("100%");
  });
});

describe("numberWithoutUnit", () => {
  it("drops the unit and keeps the number as written", () => {
    expect(numberWithoutUnit("200ms")).toBe("200");
    expect(numberWithoutUnit("50%")).toBe("50");
    expect(numberWithoutUnit("-0.02em")).toBe("-0.02");
    expect(numberWithoutUnit(" 12px ")).toBe("12");
    expect(numberWithoutUnit("1.5")).toBe("1.5");
  });

  it("leaves everything that is not a plain number alone", () => {
    for (const value of ["", "auto", "calc(1rem + 2px)", "var(--space)", "12px 4px"])
      expect(numberWithoutUnit(value)).toBe(value);
  });
});
