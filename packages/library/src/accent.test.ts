import { THEME_PRESETS } from "@pagestead/commands";
import { describe, expect, it } from "vitest";
import { TEMPLATES } from "./index.ts";
import { C } from "./parts.ts";
import { TOKENS } from "./tokens.ts";

type Rgb = [number, number, number];
type Theme = Record<string, string>;

/** Splits on the commas that are not inside brackets. */
function args(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")") depth--;
    else if (text[i] === "," && depth === 0) {
      out.push(text.slice(from, i).trim());
      from = i + 1;
    }
  }
  return [...out, text.slice(from).trim()];
}

/** The color a browser would show, for the notations the theme uses. */
function resolve(value: string, theme: Theme): Rgb {
  if (value === "black") return [0, 0, 0];
  const hex = /^#([0-9a-f]{6})$/i.exec(value)?.[1];
  if (hex) return [0, 2, 4].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as Rgb;
  const call = /^(var|color-mix)\((.*)\)$/.exec(value);
  if (call?.[1] === "var") {
    const [name = "", ...fallback] = args(call[2]!);
    const set = theme[name.slice(2)];
    if (set !== undefined) return resolve(set, theme);
    if (fallback.length > 0) return resolve(fallback.join(", "), theme);
  }
  if (call?.[1] === "color-mix") {
    const [space, first = "", second = ""] = args(call[2]!);
    expect(space).toBe("in srgb");
    const [, color = "", percent = "50"] = /^(.*?)(?: (\d+)%)?$/.exec(first)!;
    const share = Number(percent) / 100;
    const other = resolve(second, theme);
    return resolve(color, theme).map((c, i) => c * share + other[i]! * (1 - share)) as Rgb;
  }
  throw new Error(`cannot read the color ${value}`);
}

function luminance(color: Rgb): number {
  const [r, g, b] = color.map((channel) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Rgb, b: Rgb): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

const themes: [name: string, theme: Theme][] = [["no theme", {}]];
for (const preset of THEME_PRESETS)
  for (const mode of ["light", "dark"] as const)
    themes.push([
      `${preset.id} ${mode}`,
      Object.fromEntries(
        preset.tokens.map((t) => [t.name, mode === "dark" ? (t.dark ?? t.value) : t.value]),
      ),
    ]);
for (const template of TEMPLATES) {
  const base = THEME_PRESETS.find((preset) => preset.id === (template.preset ?? "default"))!;
  for (const mode of ["light", "dark"] as const) {
    const theme: Theme = {};
    for (const t of base.tokens) theme[t.name] = mode === "dark" ? (t.dark ?? t.value) : t.value;
    for (const [name, value] of Object.entries(template.theme))
      theme[name] = typeof value === "string" ? value : value[mode === "dark" ? 1 : 0];
    themes.push([`template ${template.id} ${mode}`, theme]);
  }
}

describe("text in the accent color is readable (4.5:1)", () => {
  it.each(themes)("%s", (_, theme) => {
    const text = resolve(C.accentText, theme);
    const accent = resolve(C.accent, theme);
    const bg = resolve(C.bg, theme);
    expect(contrast(text, bg), "on the page").toBeGreaterThanOrEqual(4.5);
    expect(contrast(text, resolve(C.surface, theme)), "on a surface").toBeGreaterThanOrEqual(4.5);
    const wash = bg.map((c, i) => c * 0.86 + accent[i]! * 0.14) as Rgb;
    expect(contrast(text, wash), "on a wash of the accent").toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(resolve(C.accentInverted, theme), resolve(C.text, theme)),
      "on an inverted surface",
    ).toBeGreaterThanOrEqual(4.5);
  });

  it("follows the accent when only that is changed", () => {
    const preset = Object.fromEntries(THEME_PRESETS[0]!.tokens.map((t) => [t.name, t.value]));
    const blue = { ...preset, "color-accent": "#0000ff" };
    expect(resolve(C.accentText, blue)[2]).toBeCloseTo(255 * 0.66);
    // Without a theme the fallback says the same as the default theme.
    expect(resolve(TOKENS["color-accent-text"], {})).toEqual(resolve(C.accentText, preset));
  });
});
