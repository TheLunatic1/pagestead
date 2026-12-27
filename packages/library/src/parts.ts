import { type Child, el, type Spec, type SpecOptions, type Styles } from "./build.ts";
import { type SpaceStep, sp, token } from "./tokens.ts";

export { sp } from "./tokens.ts";

// Every color, font, radius, shadow and spacing step is a theme token with a fallback
// (see tokens.ts), so a theme restyles the whole library by defining those names once.

export const C = {
  /** Fills, borders, focus rings and decorative icons. For words use `accentText`. */
  accent: token("color-accent"),
  /** The accent as the color of text and links, on the page background or a surface. */
  accentText: token("color-accent-text"),
  /**
   * The accent as text on an `INVERTED` surface, where `accentText` is too dark (and in
   * dark mode too light): the accent halfway to the text color of that surface.
   */
  accentInverted: `color-mix(in srgb, ${token("color-accent")}, ${token("color-bg")})`,
  text: token("color-text"),
  muted: token("color-muted"),
  bg: token("color-bg"),
  surface: token("color-surface"),
  border: token("color-border"),
  onAccent: token("color-on-accent"),
  /** A wash of the accent, for icon tiles, avatars and focus rings. */
  accentSoft: `color-mix(in srgb, ${token("color-accent")} 14%, transparent)`,
  /** A hairline that works on any background the text color works on. */
  currentSoft: "color-mix(in srgb, currentcolor 24%, transparent)",
  /** A faint fill on any background: hover states on inverted surfaces. */
  currentFaint: "color-mix(in srgb, currentcolor 10%, transparent)",
} as const;

/** The type scale. A theme that redefines `--text-*` resizes every item's text. */
export const SIZE = {
  xs: token("text-xs"),
  sm: token("text-sm"),
  base: token("text-base"),
  lg: token("text-lg"),
  xl: token("text-xl"),
  "2xl": token("text-2xl"),
  "3xl": token("text-3xl"),
  "4xl": token("text-4xl"),
  "5xl": token("text-5xl"),
} as const;

export const LEADING = {
  tight: token("leading-tight"),
  normal: token("leading-normal"),
} as const;

/** The step of the type scale nearest to a size in px, for text sized after its box. */
function sizeNear(px: number): string {
  const steps = [
    [12, SIZE.xs],
    [14, SIZE.sm],
    [16, SIZE.base],
    [18, SIZE.lg],
    [20, SIZE.xl],
    [24, SIZE["2xl"]],
    [30, SIZE["3xl"]],
    [40, SIZE["4xl"]],
    [56, SIZE["5xl"]],
  ] as const;
  let best: (typeof steps)[number] = steps[0];
  for (const step of steps) if (Math.abs(step[0] - px) < Math.abs(best[0] - px)) best = step;
  return best[1];
}

export const F = {
  body: token("font-body"),
  heading: token("font-heading"),
  mono: token("font-mono"),
} as const;

export const R = {
  sm: `calc(${token("radius")} * 0.6)`,
  md: token("radius"),
  lg: `calc(${token("radius")} * 1.6)`,
  xl: `calc(${token("radius")} * 2.4)`,
  pill: token("radius-pill"),
} as const;

export const SHADOW = { sm: token("shadow-sm"), lg: token("shadow-lg") } as const;

/** Side padding that eases from phone to desktop. */
export const GUTTER = token("gutter");
export const SECTION_Y = token("section-y");
export const MAX_WIDTH = token("container");

/** What every top-level item sets so it looks right on a page with no styles of its own. */
export function root(styles: Styles = {}): Styles {
  return { "box-sizing": "border-box", "font-family": F.body, color: C.text, ...styles };
}

export const FOCUS_RING: Styles = { outline: `2px solid ${C.accent}`, "outline-offset": "2px" };
const FOCUS = { ":focus-visible": FOCUS_RING };

/** A vertical flex box with a gap from the spacing scale. */
export function col(gap: SpaceStep, extra: Styles = {}): Styles {
  return { display: "flex", "flex-direction": "column", gap: sp(gap), ...extra };
}

/** A horizontal flex box, centred on the cross axis. */
export function row(gap: SpaceStep, extra: Styles = {}): Styles {
  return { display: "flex", "align-items": "center", gap: sp(gap), ...extra };
}

export function box(styles: Styles, children: Child[] = [], options: SpecOptions = {}): Spec {
  return el("div", { ...options, styles, children });
}

/** Content that only assistive technology reads. */
export const VISUALLY_HIDDEN: Styles = {
  position: "absolute",
  width: "1px",
  height: "1px",
  margin: "0",
  padding: "0",
  overflow: "hidden",
  "clip-path": "inset(50%)",
  "white-space": "nowrap",
  border: "0",
};

// --- text ---------------------------------------------------------------------------

const HEADING_SIZES = {
  display: {
    "font-size": `clamp(${SIZE["4xl"]}, 6vw, calc(${SIZE["5xl"]} * 1.2))`,
    "line-height": LEADING.tight,
    "letter-spacing": "-0.03em",
  },
  h1: {
    "font-size": `clamp(${SIZE["3xl"]}, 4.6vw, ${SIZE["5xl"]})`,
    "line-height": LEADING.tight,
    "letter-spacing": "-0.028em",
  },
  h2: {
    "font-size": `clamp(${SIZE["3xl"]}, 3.6vw, ${SIZE["4xl"]})`,
    "line-height": LEADING.tight,
    "letter-spacing": "-0.022em",
  },
  h3: { "font-size": SIZE.xl, "line-height": "1.3", "letter-spacing": "-0.01em" },
  h4: { "font-size": SIZE.sm, "line-height": "1.4", "letter-spacing": "0" },
} satisfies Record<string, Styles>;

export type HeadingTag = "h1" | "h2" | "h3" | "h4";
export type HeadingSize = keyof typeof HEADING_SIZES;

export function heading(
  tag: HeadingTag,
  size: HeadingSize,
  text: string,
  styles: Styles = {},
): Spec {
  return el(tag, {
    text,
    styles: {
      margin: "0",
      "font-family": F.heading,
      "font-weight": size === "h3" || size === "h4" ? "600" : "700",
      "text-wrap": "balance",
      ...HEADING_SIZES[size],
      ...styles,
    },
  });
}

export function paragraph(text: string, styles: Styles = {}, options: SpecOptions = {}): Spec {
  return el("p", {
    text,
    styles: {
      margin: "0",
      "font-size": SIZE.base,
      "line-height": LEADING.normal,
      // No single word left alone on the last line.
      "text-wrap": "pretty",
      color: C.muted,
      ...styles,
    },
    ...options,
  });
}

/** Larger intro copy under a big heading. */
export function lead(text: string, styles: Styles = {}): Spec {
  return paragraph(text, {
    "font-size": `clamp(${SIZE.lg}, 1.8vw, ${SIZE.xl})`,
    "line-height": LEADING.normal,
    "text-wrap": "balance",
    ...styles,
  });
}

/** Fine print: captions, notes under a button, meta lines. */
export function small(text: string, styles: Styles = {}): Spec {
  return paragraph(text, { "font-size": SIZE.sm, "line-height": LEADING.normal, ...styles });
}

/** Secondary text on a surface whose color the muted token was not chosen for. */
export const QUIET: Styles = { color: "inherit", opacity: "0.72" };

export function span(text: string, styles: Styles = {}, options: SpecOptions = {}): Spec {
  return el("span", { ...options, text, styles });
}

export function eyebrow(text: string, styles: Styles = {}): Spec {
  return span(text, {
    display: "inline-block",
    padding: sp(1, 3),
    border: `1px solid ${C.border}`,
    "border-radius": R.pill,
    "background-color": C.surface,
    color: C.accentText,
    "font-size": SIZE.sm,
    "font-weight": "600",
    "line-height": "1.4",
    "letter-spacing": "0.01em",
    ...styles,
  });
}

/** A small upper-case mono label: section numbers, categories, dates. */
export function kicker(text: string, styles: Styles = {}): Spec {
  return span(text, {
    "font-family": F.mono,
    "font-size": SIZE.xs,
    "font-weight": "500",
    "line-height": "1.4",
    "letter-spacing": "0.08em",
    "text-transform": "uppercase",
    color: C.accentText,
    ...styles,
  });
}

export function badge(text: string, tone: "neutral" | "accent" | "outline" = "neutral"): Spec {
  const look: Styles =
    tone === "accent"
      ? { "background-color": C.accent, color: C.onAccent, border: `1px solid ${C.accent}` }
      : tone === "outline"
        ? { "background-color": "transparent", color: C.text, border: `1px solid ${C.currentSoft}` }
        : { "background-color": C.surface, color: C.text, border: `1px solid ${C.border}` };
  return span(text, {
    display: "inline-flex",
    "align-items": "center",
    "box-sizing": "border-box",
    padding: sp(0.5, 2),
    "border-radius": R.pill,
    "font-family": F.body,
    "font-size": SIZE.xs,
    "font-weight": "600",
    "line-height": LEADING.normal,
    "white-space": "nowrap",
    ...look,
  });
}

// --- icons --------------------------------------------------------------------------

// Original 24px line icons: plain strokes, drawn for this library.
const ICONS = {
  check: "M5 12.5l4.5 4.5L19 7.5",
  arrow: "M5 12h14M13 6l6 6-6 6",
  chevron: "M9 6l6 6-6 6",
  plus: "M12 5v14M5 12h14",
  close: "M6 6l12 12M18 6L6 18",
  menu: "M4 7h16M4 12h16M4 17h16",
  star: "M12 4l2.5 5.1 5.5.8-4 3.9.9 5.6-4.9-2.6-4.9 2.6.9-5.6-4-3.9 5.5-.8z",
  bolt: "M13 3L5 14h6l-1 7 8-11h-6z",
  shield: "M12 3l7 3v5.5c0 4.3-2.9 7.6-7 9.5-4.1-1.9-7-5.2-7-9.5V6z",
  heart: "M12 20s-7-4.4-7-10a4 4 0 017-2.6A4 4 0 0119 10c0 5.6-7 10-7 10z",
  mail: "M4 6h16v12H4zM4 7l8 6 8-6",
  phone:
    "M6 3h4l1.5 5-2.5 1.5a11 11 0 005.5 5.5L16 12.5l5 1.5v4a2 2 0 01-2 2A16 16 0 014 5a2 2 0 012-2z",
  pin: "M12 21s-6-5.6-6-11a6 6 0 0112 0c0 5.4-6 11-6 11zM12 12.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z",
  clock: "M12 21a9 9 0 100-18 9 9 0 000 18zM12 7v5l3 2",
  search: "M11 18a7 7 0 100-14 7 7 0 000 14zM20 20l-4-4",
  user: "M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c0-4 3.6-6 8-6s8 2 8 6",
  layers: "M12 3l9 5-9 5-9-5zM3 13l9 5 9-5",
  chart: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  globe: "M12 21a9 9 0 100-18 9 9 0 000 18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18",
  lock: "M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 017 0v3",
  spark: "M12 3v6M12 15v6M3 12h6M15 12h6M6 6l3 3M15 15l3 3M18 6l-3 3M9 15l-3 3",
  quote: "M5 17c0-5 1.5-8 5-10M13 17c0-5 1.5-8 5-10",
  play: "M8 5l11 7-11 7z",
  cart: "M3 4h3l2.5 11h10L21 7H7M9.5 20a1 1 0 100-2 1 1 0 000 2zM17.5 20a1 1 0 100-2 1 1 0 000 2z",
} as const;

export type IconName = keyof typeof ICONS;
export const ICON_NAMES = Object.keys(ICONS) as IconName[];

/** A decorative line icon in the current text color. Give `label` when it stands alone. */
export function icon(name: IconName, size = 20, styles: Styles = {}, label?: string): Spec {
  return el("svg", {
    props: {
      viewBox: "0 0 24 24",
      width: size,
      height: size,
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      ...(label ? { role: "img", "aria-label": label } : { "aria-hidden": "true" }),
    },
    styles: { "flex-shrink": "0", ...styles },
    children: [el("path", { props: { d: ICONS[name] } })],
  });
}

/** An icon on a soft accent tile, the mark that opens a feature card. */
export function iconTile(name: IconName, styles: Styles = {}): Spec {
  return box(
    {
      display: "flex",
      "align-items": "center",
      "justify-content": "center",
      "flex-shrink": "0",
      width: "44px",
      height: "44px",
      "border-radius": R.md,
      "background-color": C.accentSoft,
      color: C.accent,
      ...styles,
    },
    [icon(name, 22)],
  );
}

// --- buttons and links --------------------------------------------------------------

export type ButtonVariant = "primary" | "secondary" | "ghost" | "link";
export type ButtonSize = "sm" | "md" | "lg";

const BUTTON_BASE: Styles = {
  display: "inline-flex",
  "align-items": "center",
  "justify-content": "center",
  "box-sizing": "border-box",
  gap: sp(2),
  "border-radius": R.md,
  "font-family": F.body,
  "font-weight": "600",
  "line-height": LEADING.tight,
  "text-align": "center",
  "text-decoration": "none",
  "white-space": "nowrap",
  cursor: "pointer",
  transition:
    "transform 150ms ease, box-shadow 150ms ease, filter 150ms ease, background-color 150ms ease, border-color 150ms ease",
};

const BUTTON_SIZES: Record<ButtonSize, Styles> = {
  sm: { padding: sp(2, 4), "font-size": SIZE.sm },
  md: { padding: sp(3, 5), "font-size": SIZE.base },
  lg: { padding: sp(4, 8), "font-size": SIZE.lg },
};

const BUTTON_VARIANTS: Record<ButtonVariant, { styles: Styles; hover: Styles }> = {
  primary: {
    styles: { border: `1px solid ${C.accent}`, "background-color": C.accent, color: C.onAccent },
    hover: { filter: "brightness(1.07)", transform: "translateY(-1px)", "box-shadow": SHADOW.sm },
  },
  secondary: {
    styles: { border: `1px solid ${C.border}`, "background-color": C.bg, color: C.text },
    hover: { "border-color": C.text, transform: "translateY(-1px)" },
  },
  ghost: {
    styles: { border: "1px solid transparent", "background-color": "transparent", color: C.text },
    hover: { "background-color": C.surface },
  },
  link: {
    styles: {
      border: "1px solid transparent",
      "background-color": "transparent",
      color: C.accentText,
      "padding-left": "0",
      "padding-right": "0",
      "text-underline-offset": "4px",
    },
    hover: { "text-decoration": "underline" },
  },
};

export interface ButtonOptions {
  size?: ButtonSize;
  /** Render a real <button> instead of a link: "submit" in forms, "button" for controls. */
  type?: "submit" | "button";
  href?: string;
  props?: Record<string, string>;
  styles?: Styles;
  /** Replaces the variant's hover look (for buttons placed on a dark surface). */
  hover?: Styles;
  mobile?: Styles;
  children?: Child[];
}

export function button(variant: ButtonVariant, label: string, options: ButtonOptions = {}): Spec {
  const look = BUTTON_VARIANTS[variant];
  return el(options.type ? "button" : "a", {
    text: label,
    props: {
      ...(options.type ? { type: options.type } : { href: options.href ?? "#" }),
      ...options.props,
    },
    styles: {
      ...BUTTON_BASE,
      ...BUTTON_SIZES[options.size ?? "md"],
      ...look.styles,
      ...options.styles,
    },
    hover: options.hover ?? look.hover,
    states: FOCUS,
    ...(options.mobile ? { mobile: options.mobile } : {}),
    ...(options.children ? { children: options.children } : {}),
  });
}

/** An outline button for an inverted or colored surface: it takes the surface's own text color. */
export function buttonOnDark(label: string, options: ButtonOptions = {}): Spec {
  return button("ghost", label, {
    ...options,
    styles: { border: `1px solid ${C.currentSoft}`, color: "inherit", ...options.styles },
    hover: { "background-color": C.currentFaint },
  });
}

/** Buttons side by side that stack, full width, on a phone. */
export function buttonRow(children: Spec[], justify = "flex-start"): Spec {
  return el("div", {
    styles: { display: "flex", "flex-wrap": "wrap", "justify-content": justify, gap: sp(3) },
    // Full-width, stacked buttons are easier to hit with a thumb.
    mobile: { "flex-direction": "column", "align-items": "stretch", width: "100%" },
    children,
  });
}

/** A quiet navigation link: muted until hovered. */
export function navLink(label: string, styles: Styles = {}, href = "#"): Spec {
  return el("a", {
    text: label,
    props: { href },
    styles: {
      color: C.muted,
      "font-size": SIZE.base,
      "line-height": "1.4",
      "text-decoration": "none",
      transition: "color 150ms ease",
      ...styles,
    },
    hover: { color: C.text },
    states: FOCUS,
  });
}

/** A link in the accent color with an arrow: "Read more →". */
export function arrowLink(label: string, styles: Styles = {}, href = "#"): Spec {
  return el("a", {
    text: label,
    props: { href },
    styles: {
      display: "inline-flex",
      "align-items": "center",
      gap: sp(2),
      color: C.accentText,
      "font-size": SIZE.base,
      "font-weight": "600",
      "line-height": "1.4",
      "text-decoration": "none",
      "text-underline-offset": "4px",
      ...styles,
    },
    hover: { "text-decoration": "underline" },
    states: FOCUS,
    children: [icon("arrow", 16)],
  });
}

export function logo(name: string, styles: Styles = {}): Spec {
  return el("a", {
    text: name,
    props: { href: "/" },
    styles: {
      color: "inherit",
      "font-family": F.heading,
      "font-size": SIZE.xl,
      "font-weight": "700",
      "letter-spacing": "-0.02em",
      "line-height": LEADING.tight,
      "text-decoration": "none",
      ...styles,
    },
    states: FOCUS,
  });
}

// --- layout -------------------------------------------------------------------------

/** A full-width band: the outer element of every section template. */
export function band(tag: string, children: Child[], options: SpecOptions = {}): Spec {
  return el(tag, {
    ...options,
    styles: root({
      padding: `${SECTION_Y} ${GUTTER}`,
      "background-color": C.bg,
      ...options.styles,
    }),
    children,
  });
}

/** The styles of a band in the text color: the inverted look, whatever the theme. */
export const INVERTED: Styles = { "background-color": C.text, color: C.bg };

/** A centred column with a maximum width. */
export function wrap(children: Child[], options: SpecOptions = {}): Spec {
  return el("div", {
    ...options,
    styles: {
      "box-sizing": "border-box",
      width: "100%",
      "max-width": MAX_WIDTH,
      margin: "0 auto",
      ...options.styles,
    },
    children,
  });
}

export function grid(columns: number, children: Child[], options: SpecOptions = {}): Spec {
  return el("div", {
    ...options,
    styles: {
      display: "grid",
      "grid-template-columns": `repeat(${columns}, minmax(0, 1fr))`,
      gap: sp(6),
      ...options.styles,
    },
    children,
  });
}

export const ONE_COLUMN: Styles = { "grid-template-columns": "minmax(0, 1fr)" };
export const TWO_COLUMNS: Styles = { "grid-template-columns": "repeat(2, minmax(0, 1fr))" };

/** A bordered, padded surface: the shell of most cards. */
export function card(children: Child[], styles: Styles = {}, options: SpecOptions = {}): Spec {
  return el("div", {
    ...options,
    styles: {
      "box-sizing": "border-box",
      ...col(4),
      padding: sp(8),
      border: `1px solid ${C.border}`,
      "border-radius": R.lg,
      "background-color": C.bg,
      ...styles,
    },
    children,
  });
}

/** The eyebrow / heading / intro block that opens most sections. */
export function sectionIntro(
  label: string,
  title: string,
  intro: string,
  align: "center" | "left" = "center",
): Spec {
  const centered = align === "center";
  return el("div", {
    styles: {
      ...col(4, { "align-items": centered ? "center" : "flex-start" }),
      "max-width": "680px",
      margin: centered ? `0 auto ${sp(12)}` : `0 0 ${sp(12)}`,
      "text-align": align,
    },
    children: [
      ...(label ? [eyebrow(label)] : []),
      heading("h2", "h2", title),
      ...(intro ? [lead(intro)] : []),
    ],
  });
}

/** A list with no bullets and no indent, laid out as a column. */
export function plainList(items: Child[], gap: SpaceStep = 3, styles: Styles = {}): Spec {
  return el("ul", {
    styles: { ...col(gap), margin: "0", padding: "0", "list-style": "none", ...styles },
    children: items.map((item) =>
      typeof item === "string" ? el("li", { text: item }) : el("li", { children: [item] }),
    ),
  });
}

/** Lines that each start with a check mark in the accent color. */
export function checkList(items: string[], styles: Styles = {}): Spec {
  return el("ul", {
    styles: { ...col(3), margin: "0", padding: "0", "list-style": "none", ...styles },
    children: items.map((text) =>
      el("li", {
        styles: {
          display: "flex",
          "align-items": "flex-start",
          gap: sp(3),
          "font-size": SIZE.base,
          "line-height": LEADING.normal,
        },
        children: [icon("check", 18, { color: C.accent, "margin-top": sp(0.5) }), span(text)],
      }),
    ),
  });
}

// --- people -------------------------------------------------------------------------

const initials = (name: string): string =>
  name
    .split(" ")
    .map((part) => part[0] ?? "")
    .join("")
    .slice(0, 2);

/** A round mark with a person's initials, for where there is no photo. */
export function avatar(name: string, size = 44, styles: Styles = {}): Spec {
  return el("div", {
    text: initials(name),
    props: { "aria-hidden": "true" },
    styles: {
      display: "flex",
      "align-items": "center",
      "justify-content": "center",
      "flex-shrink": "0",
      width: `${size}px`,
      height: `${size}px`,
      "border-radius": R.pill,
      "background-color": C.accentSoft,
      color: C.accentText,
      "font-size": sizeNear(size * 0.34),
      "font-weight": "700",
      "line-height": "1",
      ...styles,
    },
  });
}

/** Avatar, name and a line under it: an author, a customer, a team member. */
export function person(name: string, role: string, size = 44): Spec {
  return box(row(3), [
    avatar(name, size),
    box(col(0.5, { "min-width": "0" }), [
      span(name, { "font-size": SIZE.base, "font-weight": "600", "line-height": "1.4" }),
      span(role, { "font-size": SIZE.sm, "line-height": "1.4", ...QUIET }),
    ]),
  ]);
}

// --- forms --------------------------------------------------------------------------

export const CONTROL: Styles = {
  "box-sizing": "border-box",
  width: "100%",
  padding: sp(3, 4),
  border: `1px solid ${C.border}`,
  "border-radius": R.md,
  "background-color": C.bg,
  color: C.text,
  "font-family": "inherit",
  // 16px stops iOS Safari from zooming the page when the field takes focus.
  "font-size": SIZE.base,
  "line-height": "1.4",
  transition: "border-color 150ms ease, box-shadow 150ms ease",
};

export const CONTROL_FOCUS: Styles = {
  "border-color": C.accent,
  "box-shadow": `0 0 0 3px ${C.accentSoft}`,
  // Transparent rather than none, so forced-colors mode still draws a focus outline.
  outline: "2px solid transparent",
};

export const LABEL_TEXT: Styles = {
  "font-size": SIZE.sm,
  "font-weight": "600",
  "line-height": "1.4",
  color: "inherit",
};

export interface FieldOptions {
  label: string;
  name: string;
  type?: string;
  placeholder?: string;
  autocomplete?: string;
  multiline?: boolean;
  required?: boolean;
  /** A line of help under the control. */
  help?: string;
  /** Options turn the control into a <select>. */
  options?: string[];
  /** Extra styles for the wrapping label (top-level items pass `root()`). */
  styles?: Styles;
}

/** A label wrapping its control, so the pair stays associated without ids. */
export function field(options: FieldOptions): Spec {
  const props: Record<string, string | number | boolean> = { name: options.name };
  if (options.placeholder) props.placeholder = options.placeholder;
  if (options.autocomplete) props.autocomplete = options.autocomplete;
  if (options.required) props.required = true;
  const control = options.options
    ? el("select", {
        props,
        styles: { ...CONTROL, cursor: "pointer" },
        focus: CONTROL_FOCUS,
        children: options.options.map((text) => el("option", { text })),
      })
    : options.multiline
      ? el("textarea", {
          props: { ...props, rows: 5 },
          styles: { ...CONTROL, "min-height": "120px", resize: "vertical" },
          focus: CONTROL_FOCUS,
        })
      : el("input", {
          props: { ...props, type: options.type ?? "text" },
          styles: CONTROL,
          focus: CONTROL_FOCUS,
        });
  return el("label", {
    styles: { ...col(2), ...options.styles },
    children: [
      span(options.label, LABEL_TEXT),
      control,
      ...(options.help
        ? [span(options.help, { "font-size": SIZE.sm, "line-height": "1.4", color: C.muted })]
        : []),
    ],
  });
}

/** A checkbox or radio with its label beside it. */
export function choice(
  type: "checkbox" | "radio",
  label: string,
  name: string,
  options: { checked?: boolean; value?: string; styles?: Styles } = {},
): Spec {
  return el("label", {
    styles: {
      ...row(3, { "align-items": "flex-start" }),
      cursor: "pointer",
      "font-size": SIZE.base,
      "line-height": LEADING.normal,
      ...options.styles,
    },
    children: [
      el("input", {
        props: {
          type,
          name,
          ...(options.value ? { value: options.value } : {}),
          ...(options.checked ? { checked: true } : {}),
        },
        styles: {
          "flex-shrink": "0",
          width: "18px",
          height: "18px",
          margin: `${sp(0.5)} 0 0`,
          "accent-color": C.accent,
          cursor: "pointer",
        },
        states: FOCUS,
      }),
      span(label),
    ],
  });
}

/** An email field and a button on one line: newsletter and waiting-list sign-ups. */
export function inlineSignup(placeholder: string, cta: string, label = "Email address"): Spec {
  return el("form", {
    props: { method: "post" },
    styles: { display: "flex", gap: sp(2), width: "100%", "max-width": "460px" },
    mobile: { "flex-direction": "column" },
    children: [
      el("input", {
        props: {
          type: "email",
          name: "email",
          placeholder,
          autocomplete: "email",
          required: true,
          "aria-label": label,
        },
        styles: { ...CONTROL, "flex-grow": "1", width: "auto", "min-width": "0" },
        focus: CONTROL_FOCUS,
      }),
      button("primary", cta, { type: "submit" }),
    ],
  });
}

// --- media --------------------------------------------------------------------------

function svgUrl(svg: string): string {
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

// Placeholders are mid-grey at low opacity on a transparent ground, so the same picture
// sits quietly on a light theme and on a dark one. They are drawn here, never fetched.
const INK =
  'fill="none" stroke="#8a8a8a" stroke-opacity=".55" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"';
const placeholder = (width: number, height: number, art: string): string =>
  svgUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid slice">` +
      '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
      '<stop offset="0" stop-color="#8a8a8a" stop-opacity=".10"/><stop offset="1" stop-color="#8a8a8a" stop-opacity=".26"/>' +
      "</linearGradient></defs>" +
      `<rect width="${width}" height="${height}" fill="url(#g)"/>${art}</svg>`,
  );

export const PLACEHOLDERS = {
  /** A small landscape glyph: any photograph. */
  photo: placeholder(
    1200,
    800,
    `<g ${INK}><rect x="480" y="300" width="240" height="200" rx="24"/><circle cx="546" cy="366" r="20"/><path d="M492 470l62-62 44 44 46-56 64 74"/></g>`,
  ),
  /** Head and shoulders: a portrait. */
  portrait: placeholder(
    800,
    800,
    `<g ${INK}><circle cx="400" cy="330" r="80"/><path d="M240 600c0-90 70-150 160-150s160 60 160 150"/></g>`,
  ),
  /** An app window with a sidebar and rows: a product screenshot. */
  screen: placeholder(
    1200,
    800,
    `<g ${INK}><rect x="170" y="130" width="860" height="540" rx="28"/><path d="M170 220h860M400 220v450"/><path d="M230 300h110M230 360h110M230 420h80M470 310h300M470 390h480M470 450h480M470 510h340"/></g>` +
      '<g fill="#8a8a8a" fill-opacity=".55"><circle cx="220" cy="176" r="10"/><circle cx="256" cy="176" r="10"/><circle cx="292" cy="176" r="10"/></g>',
  ),
  /** A box seen from a corner: a product. */
  product: placeholder(
    800,
    800,
    `<g ${INK}><path d="M400 250l150 80v170l-150 80-150-80V330z"/><path d="M250 330l150 80 150-80M400 410v170"/></g>`,
  ),
  /** A plate with a fork: food. */
  plate: placeholder(
    1200,
    800,
    `<g ${INK}><circle cx="600" cy="400" r="130"/><circle cx="600" cy="400" r="70"/><path d="M380 290v90c0 20 12 34 30 34v96M380 290v70M410 290v70M440 290v90c0 20-12 34-30 34M800 290c-30 30-40 80-30 130h30zm0 130v90"/></g>`,
  ),
} as const;

export type PlaceholderKind = keyof typeof PLACEHOLDERS;

export const PLACEHOLDER_IMAGE = PLACEHOLDERS.photo;

export function image(
  alt: string,
  styles: Styles = {},
  options: SpecOptions = {},
  kind: PlaceholderKind = "photo",
): Spec {
  return el("img", {
    ...options,
    props: { src: PLACEHOLDERS[kind], alt, loading: "lazy", ...options.props },
    styles: {
      "box-sizing": "border-box",
      display: "block",
      width: "100%",
      "max-width": "100%",
      height: "auto",
      "aspect-ratio": "3 / 2",
      "object-fit": "cover",
      "border-radius": R.md,
      "background-color": C.surface,
      ...styles,
    },
  });
}

/** A round photo of a person. */
export function photoAvatar(alt: string, size = 56, styles: Styles = {}): Spec {
  return image(
    alt,
    {
      width: `${size}px`,
      height: `${size}px`,
      "aspect-ratio": "1 / 1",
      "flex-shrink": "0",
      "border-radius": R.pill,
      ...styles,
    },
    {},
    "portrait",
  );
}
