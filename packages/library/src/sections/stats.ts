import { el, type LibraryItem, type Spec, type Styles } from "../build.ts";
import {
  arrowLink,
  band,
  box,
  C,
  col,
  eyebrow,
  F,
  grid,
  heading,
  INVERTED,
  LEADING,
  lead,
  ONE_COLUMN,
  paragraph,
  QUIET,
  R,
  SIZE,
  sectionIntro,
  sp,
  span,
  TWO_COLUMNS,
  wrap,
} from "../parts.ts";
import { section } from "./shared.ts";

export const STATS: [value: string, label: string][] = [
  ["4,000+", "teams plan their week here"],
  ["38%", "fewer status meetings"],
  ["2.4×", "more releases on schedule"],
  ["99.98%", "uptime over the last year"],
];

export const STAT_VALUE: Styles = {
  margin: "0",
  "font-family": F.heading,
  "font-size": `clamp(${SIZE["3xl"]}, 4.4vw, ${SIZE["5xl"]})`,
  "font-weight": "700",
  "line-height": "1",
  "letter-spacing": "-0.03em",
};

/**
 * Numbers with what they count, as a definition list: the label is the term and the
 * number its value, drawn number first.
 */
export function statList(
  stats: readonly (readonly [value: string, label: string])[],
  itemStyles: Styles = {},
  listStyles: Styles = {},
): Spec {
  return el("dl", {
    styles: {
      display: "grid",
      "grid-template-columns": `repeat(${stats.length}, minmax(0, 1fr))`,
      gap: sp(8),
      margin: "0",
      ...listStyles,
    },
    tablet: TWO_COLUMNS,
    children: stats.map(([value, label]) =>
      el("div", {
        styles: col(2, itemStyles),
        children: [
          el("dt", {
            text: label,
            styles: { order: "2", "font-size": SIZE.base, "line-height": LEADING.normal, ...QUIET },
          }),
          el("dd", { text: value, styles: STAT_VALUE }),
        ],
      }),
    ),
  });
}

const statsRow = band("section", [
  wrap([statList(STATS, { "padding-left": sp(6), "border-left": `2px solid ${C.accent}` })]),
]);

const statsDark = band(
  "section",
  [
    wrap([
      grid(
        2,
        [
          heading("h2", "h2", "What ninety days on Acme looks like"),
          paragraph(
            "Averages from teams of ten to two hundred people, measured across their first full quarter.",
            { "font-size": SIZE.lg, ...QUIET },
          ),
        ],
        { styles: { gap: sp(12), "align-items": "end" }, mobile: { ...ONE_COLUMN, gap: sp(4) } },
      ),
      statList(
        STATS,
        {},
        {
          "margin-top": sp(12),
          "padding-top": sp(12),
          "border-top": `1px solid ${C.currentSoft}`,
        },
      ),
    ]),
  ],
  { styles: INVERTED },
);

const statsCards = band("section", [
  wrap([
    sectionIntro(
      "Results",
      "What changes when everyone reads the same plan",
      "Four numbers our customers bring up when they renew.",
    ),
    {
      ...statList(
        STATS,
        {
          "justify-content": "space-between",
          gap: sp(8),
          padding: sp(6),
          border: `1px solid ${C.border}`,
          "border-radius": R.lg,
          "background-color": C.surface,
        },
        { gap: sp(6) },
      ),
      // A padded card is too narrow for the widest number at half a phone's width.
      mobile: ONE_COLUMN,
    },
  ]),
]);

const statsSplit = band("section", [
  wrap([
    grid(
      2,
      [
        box(col(5, { "align-items": "flex-start" }), [
          eyebrow("Why teams stay"),
          heading("h2", "h2", "Less time reporting on the work, more time doing it"),
          lead(
            "Acme writes the update, moves the dates and keeps the roadmap honest, so the people on your team can get on with the week.",
          ),
          arrowLink("Read the customer stories"),
        ]),
        statList(
          STATS,
          { "padding-top": sp(5), "border-top": `2px solid ${C.text}` },
          { ...TWO_COLUMNS, gap: sp(10, 8) },
        ),
      ],
      {
        styles: { gap: sp(16), "align-items": "center" },
        tablet: { ...ONE_COLUMN, gap: sp(12) },
      },
    ),
  ]),
]);

const FEATURED_STAT = STATS[1];

// The headline figure is part of the heading, so it is announced with what it measures.
const statsFeature = band(
  "section",
  [
    wrap([
      grid(
        2,
        [
          el("h2", {
            styles: { ...col(5), margin: "0", "font-family": F.heading },
            children: [
              span("38%", {
                ...STAT_VALUE,
                "font-size": `clamp(calc(${SIZE["5xl"]} * 1.6), 15vw, calc(${SIZE["5xl"]} * 3.15))`,
                "line-height": "0.9",
                "letter-spacing": "-0.05em",
                color: C.accentText,
              }),
              span("fewer status meetings after one quarter", {
                "font-size": `clamp(${SIZE["2xl"]}, 3vw, ${SIZE["3xl"]})`,
                "font-weight": "700",
                "line-height": LEADING.tight,
                "letter-spacing": "-0.02em",
                "max-width": "20ch",
              }),
            ],
          }),
          lead(
            "When the plan updates itself, nobody has to gather the team to ask where things stand. That hour goes back to the work.",
          ),
        ],
        {
          styles: { gap: sp(16), "align-items": "end" },
          tablet: { ...ONE_COLUMN, gap: sp(6) },
        },
      ),
      {
        ...statList(
          STATS.filter((stat) => stat !== FEATURED_STAT),
          {},
          {
            "margin-top": sp(12),
            "padding-top": sp(10),
            "border-top": `1px solid ${C.border}`,
          },
        ),
        // Three numbers fill three columns down to a tablet; two would leave one alone.
        tablet: { "grid-template-columns": "repeat(3, minmax(0, 1fr))", gap: sp(6) },
        mobile: ONE_COLUMN,
      },
    ]),
  ],
  { styles: { "background-color": C.surface } },
);

/** A stat list whose numbers are centred with a hairline between neighbours. */
function dividedStats(stats: typeof STATS): Spec {
  const list = statList(stats, { "align-items": "center", padding: sp(0, 3) }, { gap: sp(10, 0) });
  const divider = `1px solid ${C.border}`;
  return {
    ...list,
    styles: { ...list.styles, "text-align": "center" },
    children: (list.children ?? []).map((child, index) =>
      typeof child === "string" || index === 0
        ? child
        : {
            ...child,
            styles: { ...child.styles, "border-left": divider },
            // In two columns every odd one starts a row, and a row starts with no line.
            ...(index % 2 === 0 ? { tablet: { "border-left": "0" } } : {}),
          },
    ),
  };
}

const statsCentered = band("section", [
  wrap([
    sectionIntro(
      "",
      "A calmer week, by the numbers",
      "Measured across every team that has used Acme for a year or more.",
    ),
    dividedStats(STATS),
  ]),
]);

export const STAT_SECTIONS: LibraryItem[] = [
  section(
    "stats-row",
    "Stats — four numbers",
    "Stats",
    ["numbers", "metrics", "figures", "counters", "results"],
    statsRow,
  ),
  section(
    "stats-dark",
    "Stats — dark band with heading",
    "Stats",
    ["numbers", "metrics", "dark", "inverted", "figures", "results"],
    statsDark,
  ),
  section(
    "stats-cards",
    "Stats — four cards",
    "Stats",
    ["numbers", "metrics", "cards", "figures", "results"],
    statsCards,
  ),
  section(
    "stats-split",
    "Stats — heading beside a grid",
    "Stats",
    ["numbers", "metrics", "split", "two column", "intro", "results"],
    statsSplit,
  ),
  section(
    "stats-feature",
    "Stats — one big number",
    "Stats",
    ["numbers", "metrics", "headline", "big", "highlight", "results"],
    statsFeature,
  ),
  section(
    "stats-centered",
    "Stats — centred with dividers",
    "Stats",
    ["numbers", "metrics", "centered", "dividers", "figures", "results"],
    statsCentered,
  ),
];
