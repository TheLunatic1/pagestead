import { el, type LibraryItem, type Spec, type Styles } from "../build.ts";
import { slider } from "../interactive.ts";
import {
  arrowLink,
  band,
  box,
  C,
  card,
  col,
  F,
  grid,
  heading,
  INVERTED,
  icon,
  image,
  kicker,
  LEADING,
  ONE_COLUMN,
  paragraph,
  person,
  photoAvatar,
  QUIET,
  R,
  row,
  SIZE,
  sectionIntro,
  small,
  sp,
  span,
  wrap,
} from "../parts.ts";
import { onInverted } from "./footer.ts";
import { WORDMARKS, wordmark } from "./logos.ts";
import { section } from "./shared.ts";

export const QUOTES: [quote: string, name: string, role: string][] = [
  [
    "We replaced three tools with Acme in a week. For the first time, everyone can see what is being worked on and why.",
    "Maya Okafor",
    "Head of Product, Stackwell",
  ],
  [
    "The weekly summaries alone saved us two meetings. Our planning is calmer and our releases are more predictable.",
    "Daniel Reyes",
    "Engineering Lead, Voltline",
  ],
  [
    "Setup took an afternoon. Our clients now follow progress on a shared board instead of asking for updates by email.",
    "Priya Nair",
    "Founder, Studio Meridian",
  ],
];

export const quoteCard = ([quote, name, role]: (typeof QUOTES)[number]): Spec => ({
  ...card(
    [
      el("blockquote", {
        text: `“${quote}”`,
        styles: {
          margin: "0",
          "font-size": SIZE.lg,
          "line-height": LEADING.normal,
          color: "inherit",
        },
      }),
      el("figcaption", { children: [person(name, role)] }),
    ],
    { "justify-content": "space-between", gap: sp(8), margin: "0" },
  ),
  tag: "figure",
});

const testimonials = band(
  "section",
  [
    wrap([
      sectionIntro(
        "Customers",
        "Teams do their best work here",
        "Thousands of teams, from two-person studios to public companies, plan their week in Acme.",
      ),
      grid(3, QUOTES.map(quoteCard), {
        tablet: { ...ONE_COLUMN, "max-width": "640px", margin: "0 auto" },
      }),
    ]),
  ],
  { styles: { "background-color": C.surface } },
);

export const MORE_QUOTES: typeof QUOTES = [
  [
    "I open Acme on Monday and know what my week looks like in about a minute. That used to take a meeting.",
    "Ines Carvalho",
    "Operations Manager, Brightside",
  ],
  [
    "Honest timelines. When something slips, everyone sees it the same day.",
    "Kofi Mensah",
    "Programme Lead, Wardhouse",
  ],
  [
    "Our volunteers picked it up without any training, which I have never been able to say about a piece of software before. Two of them now run their own boards.",
    "Hannah Lindgren",
    "Coordinator, Kindred",
  ],
];

const BIG_QUOTE: Styles = {
  margin: "0",
  "font-family": F.heading,
  "font-size": `clamp(${SIZE["2xl"]}, 3vw, ${SIZE["3xl"]})`,
  "font-weight": "600",
  "line-height": "1.35",
  "letter-spacing": "-0.015em",
  "text-wrap": "balance",
};

/** A quote set large, for a section that holds only one. */
export const bigQuote = (text: string, styles: Styles = {}): Spec =>
  el("blockquote", { text: `“${text}”`, styles: { ...BIG_QUOTE, ...styles } });

const NAME: Styles = { "font-size": SIZE.base, "font-weight": "600", "line-height": "1.4" };
const ROLE: Styles = { "font-size": SIZE.sm, "line-height": "1.4", ...QUIET };

const testimonialSingle = band("section", [
  wrap([
    el("figure", {
      styles: {
        ...col(8, { "align-items": "center" }),
        "max-width": "820px",
        margin: "0 auto",
        "text-align": "center",
      },
      children: [
        icon("quote", 40, { color: C.accent }),
        bigQuote(
          "Before Acme, planning meant an hour of arguing over a spreadsheet. Now it is ten quiet minutes on a Monday, and the plan is still true on Friday.",
        ),
        el("figcaption", {
          styles: col(3, { "align-items": "center" }),
          children: [
            photoAvatar("Portrait of Maya Okafor", 64),
            box(col(0.5), [span("Maya Okafor", NAME), span("Head of Product, Stackwell", ROLE)]),
          ],
        }),
      ],
    }),
  ]),
]);

const testimonialSplit = band("section", [
  wrap([
    el("figure", {
      styles: {
        display: "grid",
        "grid-template-columns": "minmax(0, 5fr) minmax(0, 7fr)",
        gap: sp(16),
        "align-items": "center",
        margin: "0",
      },
      tablet: { ...ONE_COLUMN, gap: sp(8) },
      children: [
        image(
          "Priya Nair at her desk in the studio",
          { "aspect-ratio": "4 / 5", "border-radius": R.xl },
          { tablet: { "aspect-ratio": "3 / 2" } },
          "portrait",
        ),
        box(col(6, { "align-items": "flex-start" }), [
          kicker("Customer story"),
          bigQuote(
            "Our clients used to email twice a week asking where things stood. Now they look at the shared board, and the emails are about ideas instead.",
          ),
          el("figcaption", {
            styles: col(0.5),
            children: [span("Priya Nair", NAME), span("Founder, Studio Meridian", ROLE)],
          }),
          arrowLink("Read how the studio works"),
        ]),
      ],
    }),
  ]),
]);

// The wall mixes long and short quotes on purpose: columns only look like a wall when
// the cards are of uneven height.
const ALL_QUOTES = [...QUOTES, ...MORE_QUOTES];

/** A made-up company's wordmark by its name. */
const mark = (company: string): (typeof WORDMARKS)[number] =>
  WORDMARKS.find(([, name]) => name === company) ?? ["spark", company];

const testimonialWall = band(
  "section",
  [
    wrap([
      sectionIntro(
        "Customers",
        "What people say after a month",
        "We ask every new team how it is going. These are a few of the answers, unedited.",
      ),
      el("div", {
        styles: { "column-count": "3", "column-gap": sp(6) },
        tablet: { "column-count": "2" },
        mobile: { "column-count": "1" },
        children: ALL_QUOTES.map((quote) => {
          const tile = quoteCard(quote);
          return {
            ...tile,
            styles: {
              ...tile.styles,
              // A card is never split across two columns.
              "break-inside": "avoid",
              gap: sp(6),
              margin: `0 0 ${sp(6)}`,
            },
          };
        }),
      }),
    ]),
  ],
  { styles: { "background-color": C.surface } },
);

const testimonialSlider = band("section", [
  wrap([
    sectionIntro(
      "Customers",
      "Six teams, in their own words",
      "Swipe through, or focus the row and use the arrow keys.",
      "left",
    ),
    slider(
      ALL_QUOTES.map((quote) => {
        const slide = quoteCard(quote);
        return { ...slide, styles: { ...slide.styles, "background-color": C.surface } };
      }),
      "Customer quotes",
    ),
  ]),
]);

const BIG_NUMBER: Styles = {
  "font-family": F.heading,
  "font-size": `clamp(${SIZE["4xl"]}, 5vw, ${SIZE["5xl"]})`,
  "font-weight": "700",
  "line-height": "1",
  "letter-spacing": "-0.03em",
};

const caseStat = (value: string, label: string): Spec =>
  box(col(2), [
    span(value, BIG_NUMBER),
    span(label, { "font-size": SIZE.base, "line-height": LEADING.normal, ...QUIET }),
  ]);

const testimonialStat = band("section", [
  wrap([
    el("div", {
      styles: {
        display: "grid",
        "grid-template-columns": "minmax(0, 7fr) minmax(0, 4fr)",
        border: `1px solid ${C.border}`,
        "border-radius": R.xl,
        overflow: "hidden",
      },
      tablet: ONE_COLUMN,
      children: [
        el("figure", {
          styles: { ...col(8, { "align-items": "flex-start" }), margin: "0", padding: sp(12) },
          mobile: { padding: sp(6) },
          children: [
            wordmark(mark("Voltline")),
            bigQuote(
              "The weekly summaries alone saved us two meetings. Planning is calmer, and for the first time our releases land in the week we said they would.",
              { "font-size": `clamp(${SIZE.xl}, 2.4vw, ${SIZE["3xl"]})` },
            ),
            el("figcaption", { children: [person("Daniel Reyes", "Engineering Lead, Voltline")] }),
          ],
        }),
        el("div", {
          styles: {
            ...col(10, { "justify-content": "center" }),
            padding: sp(12),
            "background-color": C.surface,
          },
          tablet: {
            "flex-direction": "row",
            "flex-wrap": "wrap",
            "justify-content": "flex-start",
            gap: sp(8, 16),
          },
          mobile: { padding: sp(6) },
          children: [
            caseStat("2.4×", "more releases on schedule"),
            caseStat("6 hours", "of meetings saved every week"),
          ],
        }),
      ],
    }),
  ]),
]);

/** Five stars, the first `count` of them filled, announced as one rating. */
export const stars = (count: number, size = 18): Spec =>
  box(
    row(1, { color: C.accent }),
    Array.from({ length: 5 }, (_, at) =>
      icon("star", size, at < count ? { fill: "currentColor" } : { opacity: "0.4" }),
    ),
    { props: { role: "img", "aria-label": `${count} out of 5` } },
  );

const REVIEWS: [stars: number, title: string, text: string, name: string][] = [
  [
    5,
    "Calm, at last",
    "We tried four planning tools in two years. This is the first one the whole team still opens every day.",
    "Maya Okafor",
  ],
  [
    5,
    "Clients love the shared board",
    "I send one link at the start of a project and stop writing status emails. Worth it for that alone.",
    "Priya Nair",
  ],
  [
    4,
    "Great, and getting better",
    "I would like more options in reports, but support answered within a day and it is on their roadmap.",
    "Kofi Mensah",
  ],
  [
    5,
    "Set up in an afternoon",
    "Imported our old spreadsheet, invited nine people, and ran Monday planning in it the same week.",
    "Hannah Lindgren",
  ],
];

const testimonialStars = band(
  "section",
  [
    wrap([
      el("div", {
        styles: {
          display: "grid",
          "grid-template-columns": "minmax(0, 4fr) minmax(0, 8fr)",
          gap: sp(12),
          "align-items": "start",
        },
        tablet: ONE_COLUMN,
        children: [
          box(col(4, { "align-items": "flex-start" }), [
            kicker("Reviews"),
            heading("h2", "h2", "Rated 4.8 out of 5"),
            stars(5, 24),
            small("From 1,240 reviews by teams who have used Acme for at least a month."),
            arrowLink("Read all reviews"),
          ]),
          grid(
            2,
            REVIEWS.map(([rating, title, text, name]) =>
              card(
                [
                  stars(rating),
                  heading("h3", "h3", title, { "font-size": SIZE.lg }),
                  paragraph(text, { "font-size": SIZE.base, "line-height": LEADING.normal }),
                  span(name, { "margin-top": "auto", "font-size": SIZE.sm, "font-weight": "600" }),
                ],
                { padding: sp(6), gap: sp(3) },
              ),
            ),
            { styles: { gap: sp(4) }, mobile: ONE_COLUMN },
          ),
        ],
      }),
    ]),
  ],
  { styles: { "background-color": C.surface } },
);

const testimonialInverted = band(
  "section",
  [
    wrap([
      el("figure", {
        styles: { ...col(10), margin: "0" },
        children: [
          box(col(6, { "align-items": "flex-start", "max-width": "900px" }), [
            // The accent is chosen against the page background, not against the text color.
            kicker("In their words", QUIET),
            bigQuote(
              "We stopped asking “is it done yet?” in stand-up, because the answer is already on the board. I did not expect a planning tool to change how a meeting feels.",
            ),
          ]),
          el("figcaption", {
            styles: {
              ...row(6, { "justify-content": "space-between", "flex-wrap": "wrap" }),
              "padding-top": sp(8),
              "border-top": `1px solid ${C.currentSoft}`,
            },
            children: [
              onInverted(person("Ines Carvalho", "Operations Manager, Brightside", 52)),
              wordmark(mark("Brightside")),
            ],
          }),
        ],
      }),
    ]),
  ],
  { styles: INVERTED },
);

export const TESTIMONIALS: LibraryItem[] = [
  section(
    "testimonials",
    "Testimonials — 3 quotes",
    "Testimonials",
    ["quotes", "reviews", "customers", "social proof"],
    testimonials,
  ),
  section(
    "testimonials-single",
    "Testimonials — one large quote",
    "Testimonials",
    ["quote", "single", "centred", "large", "customer"],
    testimonialSingle,
  ),
  section(
    "testimonials-split",
    "Testimonials — quote beside a photo",
    "Testimonials",
    ["quote", "photo", "portrait", "two columns", "customer story"],
    testimonialSplit,
  ),
  section(
    "testimonials-wall",
    "Testimonials — wall of 6 quotes",
    "Testimonials",
    ["quotes", "wall", "masonry", "columns", "reviews", "social proof"],
    testimonialWall,
  ),
  section(
    "testimonials-slider",
    "Testimonials — slider of quotes",
    "Testimonials",
    ["quotes", "slider", "carousel", "scroll", "swipe", "reviews"],
    testimonialSlider,
  ),
  section(
    "testimonials-stat",
    "Testimonials — quote with logo and numbers",
    "Testimonials",
    ["quote", "case study", "logo", "stat", "numbers", "results"],
    testimonialStat,
  ),
  section(
    "testimonials-stars",
    "Testimonials — star ratings",
    "Testimonials",
    ["reviews", "stars", "rating", "score", "customers"],
    testimonialStars,
  ),
  section(
    "testimonials-inverted",
    "Testimonials — one quote on dark",
    "Testimonials",
    ["quote", "dark", "inverted", "single", "band"],
    testimonialInverted,
  ),
];
