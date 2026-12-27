/**
 * Every theme token the built-in library depends on, with the value an item falls back
 * to on a site that does not define it. This is the one place a literal color, font
 * family, font size, radius, shadow or length of the spacing scale may be written: items take them
 * through `token()`, which prints `var(--name, fallback)`, so a theme restyles the whole
 * library by defining these names and a site with no theme still looks finished.
 */
const SANS = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';
const MONO = 'ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, monospace';

export const TOKENS = {
  // Color
  "color-bg": "#ffffff",
  "color-surface": "#f6f6f4",
  "color-text": "#111111",
  "color-muted": "#5f6368",
  "color-border": "#e6e6e3",
  "color-accent": "#ff7500",
  // Dark on the default orange: white would fall short of 4.5:1.
  "color-on-accent": "#1a1005",
  // The accent as text, dark enough to read on `color-bg` and `color-surface`.
  "color-accent-text": "color-mix(in srgb, var(--color-accent, #ff7500) 66%, black)",
  // Type
  "font-body": SANS,
  "font-heading": SANS,
  "font-mono": MONO,
  // Type scale: the default theme's own steps, so a site without a theme reads the same.
  "text-xs": "0.75rem",
  "text-sm": "0.875rem",
  "text-base": "1rem",
  "text-lg": "1.125rem",
  "text-xl": "1.25rem",
  "text-2xl": "1.5rem",
  "text-3xl": "1.875rem",
  "text-4xl": "2.5rem",
  "text-5xl": "3.5rem",
  "leading-tight": "1.15",
  "leading-normal": "1.6",
  // Shape
  radius: "10px",
  "radius-pill": "999px",
  "shadow-sm": "0 1px 2px rgba(17, 17, 17, 0.06), 0 4px 12px rgba(17, 17, 17, 0.06)",
  "shadow-lg": "0 2px 4px rgba(17, 17, 17, 0.04), 0 24px 48px rgba(17, 17, 17, 0.12)",
  // Spacing: `--space-N` is N × 4px.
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
  // Page rhythm: side padding, the space above and below a section, the content width.
  gutter: "clamp(20px, 5vw, 40px)",
  "section-y": "clamp(56px, 8vw, 104px)",
  container: "1120px",
} as const;

export type TokenName = keyof typeof TOKENS;

export const TOKEN_NAMES = Object.keys(TOKENS) as TokenName[];

/** `var(--name, fallback)`: the only form in which an item may use a theme value. */
export function token(name: TokenName): string {
  return `var(--${name}, ${TOKENS[name]})`;
}

export type SpaceStep = 0 | 0.5 | 1 | 2 | 3 | 4 | 5 | 6 | 8 | 10 | 12 | 16 | 20 | 24;

/** Lengths of the spacing scale, as a padding, margin or gap value: `sp(3, 6)`. */
export function sp(...steps: SpaceStep[]): string {
  return steps
    .map((step) =>
      step === 0 ? "0" : token(`space-${String(step).replace(".", "-")}` as TokenName),
    )
    .join(" ");
}
