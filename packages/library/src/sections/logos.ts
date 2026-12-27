import { el, type LibraryItem, type Spec } from "../build.ts";
import {
  band,
  box,
  C,
  col,
  F,
  grid,
  heading,
  type IconName,
  INVERTED,
  icon,
  LEADING,
  ONE_COLUMN,
  paragraph,
  QUIET,
  R,
  row,
  SIZE,
  sectionIntro,
  small,
  sp,
  span,
  TWO_COLUMNS,
  wrap,
} from "../parts.ts";
import { section } from "./shared.ts";

/** Made-up company names, set as wordmarks: there are no real logos in the library. */
export const WORDMARKS: [icon: IconName, name: string][] = [
  ["layers", "Stackwell"],
  ["bolt", "Voltline"],
  ["globe", "Meridian"],
  ["spark", "Brightside"],
  ["shield", "Wardhouse"],
  ["heart", "Kindred"],
];

export const wordmark = ([glyph, name]: (typeof WORDMARKS)[number]): Spec =>
  box(row(2, { "justify-content": "center", ...QUIET }), [
    icon(glyph, 22),
    span(name, {
      "font-family": F.heading,
      "font-size": SIZE.xl,
      "font-weight": "700",
      "letter-spacing": "-0.02em",
      "line-height": LEADING.tight,
    }),
  ]);

const logosRow = band(
  "section",
  [
    wrap([
      box({ display: "flex", "flex-direction": "column", "align-items": "center", gap: sp(8) }, [
        small("Trusted by teams at fast-growing companies", { "text-align": "center" }),
        box(
          {
            display: "flex",
            "flex-wrap": "wrap",
            "align-items": "center",
            "justify-content": "center",
            gap: sp(6, 12),
          },
          WORDMARKS.map(wordmark),
        ),
      ]),
    ]),
  ],
  { styles: { "padding-top": sp(12), "padding-bottom": sp(12) } },
);

const logosGrid = band(
  "section",
  [
    wrap([
      sectionIntro(
        "",
        "Four thousand teams plan their week here",
        "From two-person studios to companies with offices on three continents.",
      ),
      grid(
        3,
        WORDMARKS.map((mark) =>
          box(
            {
              display: "flex",
              "align-items": "center",
              "justify-content": "center",
              padding: sp(8, 3),
              border: `1px solid ${C.border}`,
              "border-radius": R.lg,
              "background-color": C.bg,
            },
            [wordmark(mark)],
          ),
        ),
        { styles: { gap: sp(4) }, mobile: { ...TWO_COLUMNS, gap: sp(3) } },
      ),
    ]),
  ],
  { styles: { "background-color": C.surface } },
);

const logosSplit = band("section", [
  wrap([
    grid(
      2,
      [
        box(col(3), [
          heading("h2", "h3", "Trusted by teams who ship every week", { "font-size": SIZE["2xl"] }),
          small("Product, design and operations teams in more than forty countries."),
        ]),
        grid(3, WORDMARKS.map(wordmark), {
          styles: { gap: sp(10, 6) },
          mobile: TWO_COLUMNS,
        }),
      ],
      {
        styles: {
          "grid-template-columns": "minmax(0, 1fr) minmax(0, 2fr)",
          gap: sp(16),
          "align-items": "center",
        },
        tablet: { ...ONE_COLUMN, gap: sp(10), "text-align": "center" },
      },
    ),
  ]),
]);

const logosDark = band(
  "section",
  [
    wrap([
      grid(
        2,
        [
          span("Trusted by more than 4,000 teams", {
            "font-size": SIZE.base,
            "font-weight": "600",
            "line-height": "1.4",
          }),
          grid(4, WORDMARKS.slice(0, 4).map(wordmark), {
            styles: { gap: sp(6) },
            mobile: TWO_COLUMNS,
          }),
        ],
        {
          styles: {
            "grid-template-columns": "auto minmax(0, 1fr)",
            gap: sp(12),
            "align-items": "center",
          },
          tablet: { ...ONE_COLUMN, gap: sp(8), "text-align": "center" },
        },
      ),
    ]),
  ],
  { styles: { "padding-top": sp(10), "padding-bottom": sp(10), ...INVERTED } },
);

/** Three wordmarks on a line; on a phone they wrap rather than squeeze. */
const wordmarkRow = (marks: typeof WORDMARKS): Spec =>
  box(
    {
      display: "flex",
      "flex-wrap": "wrap",
      "align-items": "center",
      "justify-content": "center",
      gap: sp(5, 16),
    },
    marks.map(wordmark),
    { mobile: { gap: sp(5, 8) } },
  );

const logosQuote = band("section", [
  wrap([
    box(col(12, { "align-items": "center" }), [
      wordmarkRow(WORDMARKS.slice(0, 3)),
      el("figure", {
        styles: {
          ...col(5, { "align-items": "center" }),
          "max-width": "760px",
          margin: "0",
          "text-align": "center",
        },
        children: [
          icon("quote", 32, { color: C.accent }),
          el("blockquote", {
            styles: { margin: "0" },
            children: [
              paragraph(
                "We replaced three tools and a standing Monday meeting in our first month. Nobody has asked for either back.",
                {
                  "font-family": F.heading,
                  "font-size": `clamp(${SIZE.xl}, 2.6vw, ${SIZE["3xl"]})`,
                  "font-weight": "600",
                  "line-height": "1.4",
                  "letter-spacing": "-0.015em",
                  color: C.text,
                  "text-wrap": "balance",
                },
              ),
            ],
          }),
          el("figcaption", {
            text: "Head of operations at Meridian",
            styles: { "font-size": SIZE.base, "line-height": LEADING.normal, color: C.muted },
          }),
        ],
      }),
      wordmarkRow(WORDMARKS.slice(3)),
    ]),
  ]),
]);

export const LOGOS: LibraryItem[] = [
  section(
    "logos-row",
    "Logos — one row",
    "Logos",
    ["logo", "clients", "customers", "trusted by", "brands", "social proof"],
    logosRow,
  ),
  section(
    "logos-grid",
    "Logos — grid of cards",
    "Logos",
    ["logo", "clients", "customers", "grid", "cards", "social proof"],
    logosGrid,
  ),
  section(
    "logos-split",
    "Logos — heading on the left",
    "Logos",
    ["logo", "clients", "customers", "split", "heading", "social proof"],
    logosSplit,
  ),
  section(
    "logos-dark",
    "Logos — dark strip",
    "Logos",
    ["logo", "clients", "customers", "dark", "inverted", "strip", "social proof"],
    logosDark,
  ),
  section(
    "logos-quote",
    "Logos — two rows around a quote",
    "Logos",
    ["logo", "clients", "customers", "quote", "testimonial", "social proof"],
    logosQuote,
  ),
];
