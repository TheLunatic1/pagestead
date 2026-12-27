import { el, type LibraryItem, type Spec } from "../build.ts";
import { tabs } from "../interactive.ts";
import {
  arrowLink,
  badge,
  band,
  box,
  button,
  C,
  card,
  checkList,
  col,
  eyebrow,
  F,
  grid,
  heading,
  type IconName,
  INVERTED,
  icon,
  iconTile,
  image,
  kicker,
  LEADING,
  lead,
  ONE_COLUMN,
  paragraph,
  plainList,
  R,
  row,
  SHADOW,
  SIZE,
  sectionIntro,
  small,
  sp,
  span,
  TWO_COLUMNS,
  wrap,
} from "../parts.ts";
import { section } from "./shared.ts";

export const FEATURES: [icon: IconName, title: string, body: string][] = [
  [
    "layers",
    "Roadmaps that stay current",
    "Drag work between quarters and every linked task, owner and date updates with it.",
  ],
  [
    "clock",
    "Updates without meetings",
    "Weekly summaries are written from the work itself, so status calls can come off the calendar.",
  ],
  [
    "spark",
    "Works with your tools",
    "Two-way sync with the issue tracker, chat and calendar your team already uses.",
  ],
  [
    "lock",
    "Permissions that make sense",
    "Share a single board with a client or a whole workspace with the company, in two clicks.",
  ],
  [
    "bolt",
    "Fast on every device",
    "Pages open instantly on a laptop or a phone, even on a slow connection.",
  ],
  [
    "shield",
    "Your data stays yours",
    "Export everything to open formats at any time. No lock-in and no surprises.",
  ],
];

export const featureCard = ([icon, title, body]: (typeof FEATURES)[number]): Spec =>
  card(
    [
      iconTile(icon, { "margin-bottom": sp(2) }),
      heading("h3", "h3", title),
      paragraph(body, { "font-size": SIZE.base, "line-height": LEADING.normal }),
    ],
    { gap: sp(3), padding: sp(6) },
  );

const featuresGrid = (count: 3 | 6): Spec =>
  band(
    "section",
    [
      wrap([
        sectionIntro(
          "Features",
          "Everything you need, nothing you don't",
          "A focused set of tools that cover the whole journey from first idea to shipped work.",
        ),
        grid(3, FEATURES.slice(0, count).map(featureCard), {
          tablet: TWO_COLUMNS,
          mobile: ONE_COLUMN,
        }),
      ]),
    ],
    { styles: { "background-color": C.surface } },
  );

const BODY = { "font-size": SIZE.base, "line-height": LEADING.normal };

const STEPS: [title: string, body: string][] = [
  [
    "Bring your projects in",
    "Import from a spreadsheet or your issue tracker. Owners, dates and labels come along.",
  ],
  [
    "Invite the team",
    "Share one link. Everyone lands on the same board, with the right access from the first minute.",
  ],
  [
    "Plan your first week",
    "Drag Monday's work into place, and let Acme write the Friday update from what got done.",
  ],
];

const featuresSteps = band("section", [
  wrap([
    sectionIntro(
      "How it works",
      "Up and running in an afternoon",
      "No consultants and no migration project. Three steps and your team is planning in Acme.",
    ),
    el("ol", {
      styles: {
        display: "grid",
        "grid-template-columns": "repeat(3, minmax(0, 1fr))",
        gap: sp(8),
        margin: "0",
        padding: "0",
        "list-style": "none",
      },
      tablet: { gap: sp(6) },
      mobile: { ...ONE_COLUMN, gap: sp(8) },
      children: STEPS.map(([title, body], index) =>
        el("li", {
          styles: { ...col(3), "padding-top": sp(5), "border-top": `2px solid ${C.text}` },
          children: [
            span(String(index + 1).padStart(2, "0"), {
              "font-family": F.mono,
              "font-size": SIZE.sm,
              "font-weight": "500",
              "line-height": "1.4",
              color: C.accentText,
            }),
            heading("h3", "h3", title),
            paragraph(body, BODY),
          ],
        }),
      ),
    }),
  ]),
]);

type Dish = [name: string, description: string, price: string];

const MENU: [course: string, dishes: Dish[]][] = [
  [
    "To start",
    [
      ["Flatbread from the coals", "Cultured butter, smoked salt", "$7"],
      ["Charred leeks", "Hazelnut dressing, soft egg, chives", "$12"],
      ["Cured trout", "Pickled cucumber, dill oil, rye crisps", "$14"],
    ],
  ],
  [
    "From the fire",
    [
      ["Half chicken", "Brined overnight, roasted garlic, lemon", "$24"],
      ["Whole sea bream", "Fennel, capers, brown butter", "$29"],
      ["Hispi cabbage", "Miso glaze, toasted seeds, sour cream", "$18"],
    ],
  ],
  [
    "On the side",
    [
      ["Ember-baked potatoes", "Sour cream, spring onion", "$7"],
      ["Bitter leaves", "Mustard dressing, shaved pear", "$8"],
      ["Grilled greens", "Chilli, garlic, lemon", "$8"],
    ],
  ],
  [
    "To finish",
    [
      ["Burnt honey custard", "Thyme shortbread", "$10"],
      ["Baked apple", "Oat crumble, cold cream", "$9"],
      ["Three cheeses", "Quince, seeded crackers", "$13"],
    ],
  ],
];

const dish = ([name, description, price]: Dish): Spec =>
  box(
    {
      display: "flex",
      "align-items": "baseline",
      "justify-content": "space-between",
      gap: sp(6),
    },
    [
      box(col(1, { "min-width": "0" }), [
        span(name, { "font-size": SIZE.lg, "font-weight": "600", "line-height": "1.4" }),
        span(description, {
          "font-size": SIZE.base,
          "line-height": LEADING.normal,
          color: C.muted,
        }),
      ]),
      span(price, {
        "flex-shrink": "0",
        "font-size": SIZE.lg,
        "font-weight": "600",
        "line-height": "1.4",
        "font-variant-numeric": "tabular-nums",
      }),
    ],
  );

const featuresMenu = band("section", [
  wrap(
    [
      sectionIntro(
        "The menu",
        "This week at the fire",
        "A short menu that changes every Thursday, with whatever the growers and the boats bring in.",
      ),
      grid(
        2,
        MENU.map(([course, dishes]) =>
          box(col(6), [
            heading("h3", "h3", course, {
              "padding-bottom": sp(3),
              "border-bottom": `1px solid ${C.border}`,
              "font-size": SIZE["2xl"],
            }),
            plainList(dishes.map(dish), 5),
          ]),
        ),
        { styles: { gap: sp(12, 16) }, tablet: { gap: sp(10) }, mobile: ONE_COLUMN },
      ),
      small(
        "Please tell us about allergies when you book. Tables of six or more share the whole menu for $58 each.",
        { "margin-top": sp(12), "text-align": "center" },
      ),
    ],
    { styles: { "max-width": "960px" } },
  ),
]);

const ROWS: [label: string, title: string, body: string, alt: string][] = [
  [
    "Plan",
    "A roadmap the whole company can read",
    "Group work by quarter, team or goal. Anyone can see what is next and why, without asking for a status deck.",
    "The roadmap view, with work grouped by quarter",
  ],
  [
    "Track",
    "Progress that reports itself",
    "Every Friday, Acme turns closed tasks and moved dates into a short update you can send exactly as it is.",
    "A weekly update drafted from the tasks that were finished",
  ],
  [
    "Decide",
    "Trade-offs out in the open",
    "When a date slips, see what it pushes back and who is affected before you agree to it.",
    "A timeline showing what a delayed task moves",
  ],
];

const featuresRows = band("section", [
  wrap([
    sectionIntro(
      "Product",
      "One place for the plan, the work and the update",
      "Three parts that most teams keep in three tools. In Acme each one feeds the next.",
    ),
    box(
      col(20),
      ROWS.map(([label, title, body, alt], index) =>
        grid(
          2,
          [
            box(col(4, { "align-items": "flex-start" }), [
              kicker(label),
              heading("h3", "h2", title, {
                "font-size": `clamp(${SIZE["2xl"]}, 2.8vw, ${SIZE["3xl"]})`,
              }),
              paragraph(body, { "font-size": SIZE.lg }),
              arrowLink(`More about how teams ${label.toLowerCase()}`),
            ]),
            image(
              alt,
              {
                "aspect-ratio": "4 / 3",
                "border-radius": R.lg,
                ...(index % 2 ? { order: "-1" } : {}),
              },
              // Stacked, every row reads text first.
              index % 2 ? { mobile: { order: "0" } } : {},
              "screen",
            ),
          ],
          {
            styles: { gap: sp(16), "align-items": "center" },
            tablet: { gap: sp(10) },
            mobile: { ...ONE_COLUMN, gap: sp(6) },
          },
        ),
      ),
      { mobile: { gap: sp(16) } },
    ),
  ]),
]);

const TILE = {
  "box-sizing": "border-box",
  padding: sp(8),
  "border-radius": R.xl,
  "background-color": C.surface,
};
const WIDE = { "grid-column": "span 2" };
const NARROW_SCREEN = { mobile: { "grid-column": "auto", padding: sp(6) } };

const tileText = (title: string, body: string): Spec =>
  box(col(2), [heading("h3", "h3", title), paragraph(body, BODY)]);

/** A badge that stands out on a surface-colored tile. */
const chip = (text: string): Spec => {
  const spec = badge(text);
  return { ...spec, styles: { ...spec.styles, padding: sp(1, 3), "background-color": C.bg } };
};

const smallTile = (glyph: IconName, title: string, body: string): Spec =>
  box(
    { ...TILE, ...col(10, { "justify-content": "space-between" }) },
    [iconTile(glyph), tileText(title, body)],
    { mobile: { padding: sp(6) } },
  );

const featuresBento = band("section", [
  wrap([
    sectionIntro(
      "Features",
      "Small tools that add up to a calm week",
      "Each one does a single job well, and they all read from the same plan.",
    ),
    grid(
      3,
      [
        box(
          { ...TILE, ...WIDE, ...col(8) },
          [
            tileText(
              "Roadmaps that stay current",
              "Drag work between quarters and every linked task, owner and date moves with it.",
            ),
            image(
              "A roadmap with three quarters of work side by side",
              {
                "aspect-ratio": "16 / 7",
                "margin-top": "auto",
                "border-radius": R.lg,
                "background-color": C.bg,
              },
              {},
              "screen",
            ),
          ],
          NARROW_SCREEN,
        ),
        smallTile(
          "clock",
          "Updates without meetings",
          "Weekly summaries are written from the work itself, so the status call can go.",
        ),
        smallTile(
          "lock",
          "Permissions that make sense",
          "Share one board with a client, or the whole workspace with the company.",
        ),
        box(
          { ...TILE, ...WIDE, ...col(8, { "justify-content": "space-between" }) },
          [
            tileText(
              "Works with the tools you have",
              "Two-way sync keeps Acme and the rest of your stack in step, so nobody copies a date by hand.",
            ),
            box(
              { display: "flex", "flex-wrap": "wrap", gap: sp(2) },
              ["Issue tracker", "Team chat", "Calendar", "Documents", "Email", "Time off"].map(
                chip,
              ),
            ),
          ],
          NARROW_SCREEN,
        ),
      ],
      { styles: { gap: sp(4) }, tablet: TWO_COLUMNS, mobile: ONE_COLUMN },
    ),
  ]),
]);

const featuresList = band("section", [
  wrap([
    grid(
      2,
      [
        box(col(5, { "align-items": "flex-start" }), [
          eyebrow("Why Acme"),
          heading("h2", "h2", "Built for the way small teams really work"),
          lead("No setup week and no admin to hire. Everything here is on from the first day."),
          button("secondary", "See every feature"),
        ]),
        grid(
          2,
          FEATURES.map(([glyph, title, body]) =>
            box(row(4, { "align-items": "flex-start" }), [
              iconTile(glyph),
              box(col(1, { "min-width": "0" }), [
                heading("h3", "h3", title, { "font-size": SIZE.lg }),
                paragraph(body, BODY),
              ]),
            ]),
          ),
          { styles: { gap: sp(10, 8) }, mobile: { ...ONE_COLUMN, gap: sp(8) } },
        ),
      ],
      {
        styles: {
          "grid-template-columns": "minmax(0, 1fr) minmax(0, 2fr)",
          gap: sp(16),
          "align-items": "start",
        },
        tablet: { ...ONE_COLUMN, gap: sp(12) },
      },
    ),
  ]),
]);

const featuresChecklist = band(
  "section",
  [
    wrap([
      grid(
        2,
        [
          image(
            "The Friday review, listing what shipped, what slipped and what is next",
            { "aspect-ratio": "4 / 3", "border-radius": R.lg, "box-shadow": SHADOW.lg },
            {},
            "screen",
          ),
          box(col(6, { "align-items": "flex-start" }), [
            eyebrow("The Friday review"),
            heading("h2", "h2", "End the week knowing exactly where things stand"),
            paragraph(
              "Acme reads the week's work and drafts the review for you. You check it, add a line of context and send it.",
              { "font-size": SIZE.lg },
            ),
            checkList([
              "What shipped, grouped by goal",
              "What slipped, and what it pushes back",
              "Who is over capacity next week",
              "The three decisions that need an owner",
            ]),
            arrowLink("See a sample review"),
          ]),
        ],
        {
          styles: { gap: sp(16), "align-items": "center" },
          tablet: { gap: sp(10) },
          mobile: ONE_COLUMN,
        },
      ),
    ]),
  ],
  { styles: { "background-color": C.surface } },
);

const TAB_PANELS: [tab: string, title: string, body: string, points: string[], alt: string][] = [
  [
    "Plan",
    "Lay out the quarter in minutes",
    "Start from your goals and drop work under them. Acme spreads it across the weeks you have.",
    [
      "Goals, projects and tasks on one board",
      "Capacity per person, per week",
      "Drafts you can share before they are final",
    ],
    "A quarter laid out as goals with projects beneath them",
  ],
  [
    "Track",
    "See what moved without asking",
    "Every change to a date or an owner is recorded, and the board shows what is at risk today.",
    [
      "A daily summary of what changed",
      "Late work flagged before the deadline",
      "History for every task and date",
    ],
    "A board with late tasks marked and a list of recent changes",
  ],
  [
    "Share",
    "Give everyone the view they need",
    "Clients see their project, leadership sees the roadmap, and the team sees the week.",
    [
      "Read-only links for clients",
      "A one-page roadmap for leadership",
      "Weekly updates by email or chat",
    ],
    "A shared roadmap page as a client sees it",
  ],
];

const featuresTabs = band("section", [
  wrap([
    sectionIntro(
      "Product",
      "Plan it, track it, share it",
      "Three views of the same work. Change one and the others follow.",
      "left",
    ),
    tabs(
      TAB_PANELS.map(
        ([tab, title, body, points, alt]) =>
          [
            tab,
            [
              grid(
                2,
                [
                  box(col(5), [
                    heading("h3", "h2", title, {
                      "font-size": `clamp(${SIZE["2xl"]}, 2.6vw, ${SIZE["3xl"]})`,
                    }),
                    paragraph(body),
                    checkList(points),
                  ]),
                  image(
                    alt,
                    { "aspect-ratio": "4 / 3", "border-radius": R.lg, "background-color": C.bg },
                    {},
                    "screen",
                  ),
                ],
                {
                  styles: {
                    "box-sizing": "border-box",
                    gap: sp(12),
                    "align-items": "center",
                    padding: sp(10),
                    "border-radius": R.xl,
                    "background-color": C.surface,
                  },
                  tablet: { gap: sp(8), padding: sp(8) },
                  mobile: { ...ONE_COLUMN, gap: sp(6), padding: sp(5) },
                },
              ),
            ],
          ] as const,
      ),
      "pills",
      "Product areas",
    ),
  ]),
]);

const BEFORE = [
  "Status lives in five tools and one person's head",
  "Mondays start with an hour of catching up",
  "A date slips and nobody hears until the deadline",
  "Someone writes the Friday report by hand",
];

const AFTER = [
  "One board that everyone actually reads",
  "Mondays start with the plan already agreed",
  "A slipped date shows what it moves, straight away",
  "The Friday update writes itself from the work",
];

const featuresCompare = band("section", [
  wrap(
    [
      sectionIntro(
        "Before and after",
        "The same team, a different week",
        "What customers tell us changed in their first month.",
      ),
      grid(
        2,
        [
          card(
            [
              heading("h3", "h3", "Before Acme"),
              el("ul", {
                styles: { ...col(4), margin: "0", padding: "0", "list-style": "none" },
                children: BEFORE.map((text) =>
                  el("li", {
                    styles: {
                      ...row(3, { "align-items": "flex-start" }),
                      "font-size": SIZE.base,
                      "line-height": LEADING.normal,
                      color: C.muted,
                    },
                    children: [icon("close", 18, { "margin-top": sp(0.5) }), span(text)],
                  }),
                ),
              }),
            ],
            { gap: sp(6), "border-color": "transparent", "background-color": C.surface },
          ),
          card([heading("h3", "h3", "With Acme"), checkList(AFTER, { gap: sp(4) })], {
            gap: sp(6),
            border: `1px solid ${C.text}`,
            "box-shadow": SHADOW.lg,
            ...INVERTED,
          }),
        ],
        { styles: { gap: sp(6) }, mobile: ONE_COLUMN },
      ),
    ],
    { styles: { "max-width": "960px" } },
  ),
]);

export const FEATURE_SECTIONS: LibraryItem[] = [
  section(
    "features-grid",
    "Features — 3 cards",
    "Features",
    ["grid", "cards", "benefits", "three", "services"],
    featuresGrid(3),
  ),
  section(
    "features-grid-6",
    "Features — 6 cards",
    "Features",
    ["grid", "cards", "benefits", "six", "services"],
    featuresGrid(6),
  ),
  section(
    "features-steps",
    "Features — three numbered steps",
    "Features",
    ["steps", "how it works", "process", "numbered", "onboarding"],
    featuresSteps,
  ),
  section(
    "features-menu",
    "Features — restaurant menu",
    "Features",
    ["menu", "restaurant", "food", "dishes", "prices", "cafe"],
    featuresMenu,
  ),
  section(
    "features-rows",
    "Features — alternating image rows",
    "Features",
    ["alternating", "zigzag", "image", "rows", "screenshots", "benefits"],
    featuresRows,
  ),
  section(
    "features-bento",
    "Features — bento grid",
    "Features",
    ["bento", "grid", "tiles", "uneven", "cards", "benefits"],
    featuresBento,
  ),
  section(
    "features-list",
    "Features — heading beside an icon list",
    "Features",
    ["list", "icons", "two column", "split", "benefits", "services"],
    featuresList,
  ),
  section(
    "features-checklist",
    "Features — screenshot with checklist",
    "Features",
    ["checklist", "screenshot", "image", "single feature", "highlight"],
    featuresChecklist,
  ),
  section(
    "features-tabs",
    "Features — tabs",
    "Features",
    ["tabs", "switcher", "panels", "interactive", "product tour"],
    featuresTabs,
  ),
  section(
    "features-compare",
    "Features — before and after",
    "Features",
    ["comparison", "before", "after", "versus", "two column"],
    featuresCompare,
  ),
];
