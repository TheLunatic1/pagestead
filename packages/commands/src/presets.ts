import type { Token } from "@pagestead/schema";

/**
 * The default design tokens and the theme presets.
 *
 * A preset is a full set of token values, light and dark. The names are the contract the
 * built-in library is written against (`packages/library/src/tokens.ts`): a preset may
 * add names, never drop or rename one, and the default preset's values are the fallbacks
 * the library prints, so a site looks the same before and after it gets the tokens.
 */
export interface PresetToken {
  name: string;
  kind: Token["kind"];
  value: string;
  /** The value in the `dark` mode, for tokens that change with it. */
  dark?: string;
}

export interface ThemePreset {
  id: string;
  name: string;
  /** One line for the gallery: what the theme feels like. */
  description: string;
  tokens: PresetToken[];
}

export const DEFAULT_PRESET_ID = "default";

const SANS = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';
const MONO = 'ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, monospace';
const SERIF = '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif';
const HUMANIST = 'Seravek, "Gill Sans Nova", Ubuntu, Calibri, "DejaVu Sans", sans-serif';
const ROUNDED =
  'ui-rounded, "Hiragino Maru Gothic ProN", Quicksand, Comfortaa, "Arial Rounded MT Bold", Calibri, sans-serif';
const INDUSTRIAL =
  'Bahnschrift, "DIN Alternate", "Franklin Gothic Medium", "Nimbus Sans Narrow", sans-serif';
const SLAB = 'Rockwell, "Rockwell Nova", "Roboto Slab", "DejaVu Serif", "Sitka Small", serif';

type Value = string | readonly [light: string, dark: string];

const color = (name: string, light: string, dark: string): PresetToken => ({
  name,
  kind: "color",
  value: light,
  dark,
});
const plain = (kind: Token["kind"], entries: Record<string, string>): PresetToken[] =>
  Object.entries(entries).map(([name, value]) => ({ name, kind, value }));

const BASE: PresetToken[] = [
  color("color-bg", "#ffffff", "#0f1011"),
  color("color-surface", "#f6f6f4", "#1a1b1d"),
  color("color-text", "#111111", "#f2f2f0"),
  color("color-muted", "#5f6368", "#a1a5ab"),
  color("color-border", "#e6e6e3", "#2c2e31"),
  color("color-primary", "#111111", "#f2f2f0"),
  color("color-on-primary", "#ffffff", "#111111"),
  color("color-accent", "#ff7500", "#ff8a26"),
  color("color-on-accent", "#1a1005", "#1a1005"),
  // Text and links in the accent. A bright accent is too light to read on a light page, so
  // it is darkened there. Made from the accent, so it follows when only that is changed.
  color(
    "color-accent-text",
    "color-mix(in srgb, var(--color-accent) 66%, black)",
    "var(--color-accent)",
  ),
  color("color-success", "#1a7f4b", "#4ade80"),
  color("color-warning", "#b45309", "#fbbf24"),
  color("color-danger", "#c62828", "#f87171"),
  ...plain("font", { "font-body": SANS, "font-heading": SANS, "font-mono": MONO }),
  ...plain("font-size", {
    "text-xs": "0.75rem",
    "text-sm": "0.875rem",
    "text-base": "1rem",
    "text-lg": "1.125rem",
    "text-xl": "1.25rem",
    "text-2xl": "1.5rem",
    "text-3xl": "1.875rem",
    "text-4xl": "2.5rem",
    "text-5xl": "3.5rem",
  }),
  ...plain("other", { "leading-tight": "1.15", "leading-normal": "1.6" }),
  // `--space-N` is N × 4px, the scale the library's items are spaced on.
  ...plain("spacing", {
    "space-0-5": "2px",
    "space-1": "4px",
    "space-2": "8px",
    "space-3": "12px",
    "space-4": "16px",
    "space-5": "20px",
    "space-6": "24px",
    "space-8": "32px",
    "space-10": "40px",
    "space-12": "48px",
    "space-16": "64px",
    "space-20": "80px",
    "space-24": "96px",
  }),
  ...plain("size", {
    gutter: "clamp(20px, 5vw, 40px)",
    "section-y": "clamp(56px, 8vw, 104px)",
    container: "1120px",
  }),
  ...plain("radius", {
    "radius-sm": "6px",
    radius: "10px",
    "radius-lg": "16px",
    "radius-pill": "999px",
  }),
  {
    name: "shadow-sm",
    kind: "shadow",
    value: "0 1px 2px rgba(17, 17, 17, 0.06), 0 4px 12px rgba(17, 17, 17, 0.06)",
    dark: "0 1px 2px rgba(0, 0, 0, 0.4), 0 4px 12px rgba(0, 0, 0, 0.3)",
  },
  {
    name: "shadow-md",
    kind: "shadow",
    value: "0 2px 4px rgba(17, 17, 17, 0.05), 0 12px 24px rgba(17, 17, 17, 0.09)",
    dark: "0 2px 4px rgba(0, 0, 0, 0.4), 0 12px 24px rgba(0, 0, 0, 0.4)",
  },
  {
    name: "shadow-lg",
    kind: "shadow",
    value: "0 2px 4px rgba(17, 17, 17, 0.04), 0 24px 48px rgba(17, 17, 17, 0.12)",
    dark: "0 2px 4px rgba(0, 0, 0, 0.4), 0 24px 48px rgba(0, 0, 0, 0.55)",
  },
];

/** Names of the default tokens, in the order the Theme panel lists them. */
export const DEFAULT_TOKEN_NAMES: readonly string[] = BASE.map((token) => token.name);

function preset(
  id: string,
  name: string,
  description: string,
  overrides: Record<string, Value>,
): ThemePreset {
  for (const key of Object.keys(overrides))
    if (!DEFAULT_TOKEN_NAMES.includes(key)) throw new Error(`preset ${id}: unknown token ${key}`);
  const tokens = BASE.map((token): PresetToken => {
    const value = overrides[token.name];
    if (value === undefined) return { ...token };
    if (typeof value === "string") {
      // A single value replaces both modes: a font or a radius is the same in the dark.
      const { dark: _dark, ...rest } = token;
      return { ...rest, value };
    }
    return { ...token, value: value[0], dark: value[1] };
  });
  return { id, name, description, tokens };
}

const softShadows = (rgb: string): Record<string, Value> => ({
  "shadow-sm": [
    `0 1px 2px rgba(${rgb}, 0.07), 0 4px 12px rgba(${rgb}, 0.07)`,
    "0 1px 2px rgba(0, 0, 0, 0.4), 0 4px 12px rgba(0, 0, 0, 0.3)",
  ],
  "shadow-md": [
    `0 2px 4px rgba(${rgb}, 0.06), 0 12px 24px rgba(${rgb}, 0.1)`,
    "0 2px 4px rgba(0, 0, 0, 0.4), 0 12px 24px rgba(0, 0, 0, 0.4)",
  ],
  "shadow-lg": [
    `0 2px 4px rgba(${rgb}, 0.05), 0 24px 48px rgba(${rgb}, 0.14)`,
    "0 2px 4px rgba(0, 0, 0, 0.4), 0 24px 48px rgba(0, 0, 0, 0.55)",
  ],
});

export const THEME_PRESETS: readonly ThemePreset[] = [
  preset(DEFAULT_PRESET_ID, "Neutral", "Clean white, ink text, one warm accent.", {}),
  preset("ink", "Ink", "Editorial: warm paper, serif headings, a deep red.", {
    "color-bg": ["#fbfaf7", "#141311"],
    "color-surface": ["#f2efe8", "#1e1c19"],
    "color-text": ["#1b1a17", "#efece4"],
    "color-muted": ["#6b665c", "#a8a294"],
    "color-border": ["#e2ddd0", "#33302a"],
    "color-primary": ["#1b1a17", "#efece4"],
    "color-on-primary": ["#fbfaf7", "#141311"],
    "color-accent": ["#b3261e", "#e5675f"],
    "color-on-accent": ["#ffffff", "#1c0503"],
    "font-heading": SERIF,
    "font-body": SERIF,
    "radius-sm": "2px",
    radius: "4px",
    "radius-lg": "8px",
    "leading-normal": "1.7",
    ...softShadows("40, 30, 10"),
  }),
  preset("fjord", "Fjord", "Cool and calm: slate blues with a clear blue accent.", {
    "color-bg": ["#f7fafc", "#0b1420"],
    "color-surface": ["#edf2f7", "#121d2c"],
    "color-text": ["#0f1f2e", "#e6eef7"],
    "color-muted": ["#52657a", "#93a4b8"],
    "color-border": ["#d8e1ea", "#22324a"],
    "color-primary": ["#0f1f2e", "#e6eef7"],
    "color-on-primary": ["#ffffff", "#0b1420"],
    "color-accent": ["#0b6bcb", "#5aa9f5"],
    "color-on-accent": ["#ffffff", "#03182e"],
    "radius-sm": "5px",
    radius: "8px",
    "radius-lg": "14px",
    ...softShadows("15, 31, 46"),
  }),
  preset("moss", "Moss", "Earthy greens on a soft natural background.", {
    "color-bg": ["#f8f7f1", "#111612"],
    "color-surface": ["#eeede3", "#19211b"],
    "color-text": ["#1e2a1f", "#e9efe6"],
    "color-muted": ["#5c6b5d", "#9aa99a"],
    "color-border": ["#dcdccc", "#2a362c"],
    "color-primary": ["#1e2a1f", "#e9efe6"],
    "color-on-primary": ["#f8f7f1", "#111612"],
    "color-accent": ["#2f7d4f", "#6fcf97"],
    "color-on-accent": ["#ffffff", "#062313"],
    "font-body": HUMANIST,
    "font-heading": HUMANIST,
    "radius-sm": "8px",
    radius: "12px",
    "radius-lg": "20px",
    ...softShadows("30, 42, 31"),
  }),
  preset("plum", "Plum", "Modern and vivid: violet accent, generous corners.", {
    "color-bg": ["#ffffff", "#0f0b17"],
    "color-surface": ["#f6f4fb", "#181225"],
    "color-text": ["#1a1326", "#efeaf8"],
    "color-muted": ["#645a78", "#a79dbb"],
    "color-border": ["#e6e0f2", "#2c2340"],
    "color-primary": ["#1a1326", "#efeaf8"],
    "color-on-primary": ["#ffffff", "#0f0b17"],
    "color-accent": ["#6d3df5", "#a385ff"],
    "color-on-accent": ["#ffffff", "#150a33"],
    "radius-sm": "8px",
    radius: "14px",
    "radius-lg": "22px",
    ...softShadows("77, 44, 170"),
  }),
  preset("signal", "Signal", "Loud and square: black, white and one red.", {
    "color-bg": ["#ffffff", "#000000"],
    "color-surface": ["#f2f2f2", "#141414"],
    "color-text": ["#000000", "#ffffff"],
    "color-muted": ["#4d4d4d", "#b3b3b3"],
    "color-border": ["#000000", "#ffffff"],
    "color-primary": ["#000000", "#ffffff"],
    "color-on-primary": ["#ffffff", "#000000"],
    "color-accent": ["#e6002b", "#ff3355"],
    "color-on-accent": ["#ffffff", "#000000"],
    "font-heading": INDUSTRIAL,
    "radius-sm": "0px",
    radius: "0px",
    "radius-lg": "0px",
    "radius-pill": "0px",
    "leading-tight": "1.05",
    "shadow-sm": ["2px 2px 0 #000000", "2px 2px 0 #ffffff"],
    "shadow-md": ["4px 4px 0 #000000", "4px 4px 0 #ffffff"],
    "shadow-lg": ["8px 8px 0 #000000", "8px 8px 0 #ffffff"],
  }),
  preset("sand", "Sand", "Soft and friendly: warm beige, terracotta, round shapes.", {
    "color-bg": ["#faf6f0", "#1c1713"],
    "color-surface": ["#f1eadf", "#26201a"],
    "color-text": ["#3a2f25", "#f3ebe0"],
    "color-muted": ["#7a6b5d", "#b3a595"],
    "color-border": ["#e5dacb", "#3b3229"],
    "color-primary": ["#3a2f25", "#f3ebe0"],
    "color-on-primary": ["#faf6f0", "#1c1713"],
    "color-accent": ["#c2571f", "#ec9566"],
    "color-on-accent": ["#ffffff", "#2a1104"],
    "font-body": ROUNDED,
    "font-heading": ROUNDED,
    "radius-sm": "10px",
    radius: "18px",
    "radius-lg": "28px",
    ...softShadows("90, 60, 30"),
  }),
  preset("terminal", "Terminal", "Technical: graphite, a mint accent, monospace headings.", {
    "color-bg": ["#f5f7fa", "#0c1016"],
    "color-surface": ["#e9edf2", "#141a22"],
    "color-text": ["#0e141b", "#e8eef5"],
    "color-muted": ["#566373", "#8b98a8"],
    "color-border": ["#d3dae3", "#263040"],
    "color-primary": ["#0e141b", "#e8eef5"],
    "color-on-primary": ["#f5f7fa", "#0c1016"],
    "color-accent": ["#0a8f6f", "#19c39a"],
    "color-on-accent": ["#ffffff", "#03231b"],
    "font-heading": MONO,
    "radius-sm": "3px",
    radius: "6px",
    "radius-lg": "10px",
    "text-5xl": "3rem",
    ...softShadows("14, 20, 27"),
  }),
  preset("slab", "Slab", "Confident and classic: navy, gold and slab headings.", {
    "color-bg": ["#fdfcf9", "#0d1320"],
    "color-surface": ["#f3f0e8", "#151d2e"],
    "color-text": ["#13203a", "#eef1f7"],
    "color-muted": ["#5a6478", "#9aa5ba"],
    "color-border": ["#dedacd", "#27324a"],
    "color-primary": ["#13203a", "#eef1f7"],
    "color-on-primary": ["#fdfcf9", "#0d1320"],
    "color-accent": ["#b7791f", "#e9b44c"],
    "color-on-accent": ["#ffffff", "#241601"],
    "font-heading": SLAB,
    "radius-sm": "4px",
    radius: "6px",
    "radius-lg": "12px",
    ...softShadows("19, 32, 58"),
  }),
];

export function themePreset(id: string): ThemePreset | undefined {
  return THEME_PRESETS.find((preset) => preset.id === id);
}

/** The modes a preset token gives a token: `dark` when it has a dark value. */
export function presetModes(token: PresetToken): Record<string, string> {
  return token.dark === undefined ? {} : { dark: token.dark };
}
