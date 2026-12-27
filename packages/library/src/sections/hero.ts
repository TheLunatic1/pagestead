import { el, type LibraryItem, type Spec } from "../build.ts";
import {
  arrowLink,
  band,
  box,
  button,
  buttonOnDark,
  buttonRow,
  C,
  CONTROL,
  CONTROL_FOCUS,
  card,
  col,
  eyebrow,
  GUTTER,
  grid,
  heading,
  type IconName,
  INVERTED,
  icon,
  iconTile,
  image,
  inlineSignup,
  kicker,
  LEADING,
  lead,
  ONE_COLUMN,
  paragraph,
  person,
  photoAvatar,
  plainList,
  QUIET,
  R,
  row,
  SHADOW,
  SIZE,
  small,
  sp,
  span,
  wrap,
} from "../parts.ts";
import { section } from "./shared.ts";
import { STATS, statList } from "./stats.ts";

const heroCentered = band(
  "section",
  [
    box(
      {
        ...col(6, { "align-items": "center" }),
        "max-width": "780px",
        margin: "0 auto",
        "text-align": "center",
      },
      [
        eyebrow("New: shared timelines for every project"),
        heading("h1", "display", "Plan the work. Ship it on time."),
        lead(
          "Acme brings your roadmap, tasks and updates into one calm workspace, so the whole team knows what matters this week.",
          { "max-width": "600px" },
        ),
        buttonRow(
          [button("primary", "Start free trial"), button("secondary", "Book a demo")],
          "center",
        ),
        small("Free for 14 days. No credit card required."),
      ],
    ),
  ],
  { styles: { padding: `${sp(24)} ${GUTTER}` }, mobile: { padding: `${sp(16)} ${GUTTER}` } },
);

const heroSplit = band("section", [
  wrap([
    grid(
      2,
      [
        box(col(6, { "align-items": "flex-start" }), [
          eyebrow("Built for small teams"),
          heading("h1", "h1", "Everything your team needs to stay in sync"),
          lead(
            "Replace the scattered docs, chats and spreadsheets with one place to plan, decide and follow through.",
          ),
          buttonRow([button("primary", "Get started"), button("ghost", "See how it works")]),
          small("Trusted by more than 4,000 teams worldwide."),
        ]),
        image(
          "Product screenshot",
          { "aspect-ratio": "4 / 3", "border-radius": R.lg, "box-shadow": SHADOW.lg },
          {},
          "screen",
        ),
      ],
      {
        styles: { "align-items": "center", gap: sp(16) },
        tablet: { gap: sp(10) },
        mobile: ONE_COLUMN,
      },
    ),
  ]),
]);

const heroScreenshot = band(
  "section",
  [
    wrap([
      box(
        {
          ...col(6, { "align-items": "center" }),
          "max-width": "720px",
          margin: `0 auto ${sp(16)}`,
          "text-align": "center",
        },
        [
          eyebrow("Early access is open"),
          heading("h1", "h1", "The week, planned before Monday starts"),
          lead(
            "Acme drafts next week from what is still open, who is away and what is due. You adjust it over coffee and get on with the work.",
          ),
          inlineSignup("you@company.com", "Get early access"),
          small("One email when your place is ready. Nothing else."),
        ],
        { mobile: { margin: `0 auto ${sp(10)}` } },
      ),
      image(
        "The Acme week view, with tasks laid out across five days",
        {
          "aspect-ratio": "16 / 9",
          border: `1px solid ${C.border}`,
          "border-radius": R.xl,
          "background-color": C.bg,
          "box-shadow": SHADOW.lg,
        },
        { mobile: { "aspect-ratio": "4 / 3", "border-radius": R.lg } },
        "screen",
      ),
    ]),
  ],
  { styles: { "background-color": C.surface } },
);

const heroDark = band(
  "section",
  [
    wrap([
      box(col(6, { "align-items": "flex-start" }), [
        kicker("Planning for product teams", { color: C.accentInverted }),
        {
          ...heading("h1", "display", "Fewer meetings. More shipped work.", {
            "max-width": "720px",
          }),
          // Each sentence keeps a line of its own on a phone.
          mobile: { "font-size": `calc(${SIZE["4xl"]} * 0.88)` },
        },
        lead(
          "Acme keeps the roadmap, the tasks and the weekly update in one place, and keeps them in step without anyone chasing.",
          { "max-width": "560px", ...QUIET },
        ),
        buttonRow([
          button("primary", "Start free trial"),
          buttonOnDark("Watch the two-minute tour"),
        ]),
      ]),
      statList(
        STATS,
        {},
        {
          "margin-top": sp(16),
          "padding-top": sp(10),
          "border-top": `1px solid ${C.currentSoft}`,
        },
      ),
    ]),
  ],
  { styles: INVERTED },
);

const PROFILE_LINKS = [
  "Shop prints and postcards",
  "Commission a portrait",
  "Read the monthly letter",
  "Watch the studio diary",
  "Say hello",
];

// A link page: one narrow column, every link a full-width button for a thumb.
const heroProfile = band("section", [
  box(
    {
      ...col(4, { "align-items": "center" }),
      "max-width": "480px",
      margin: "0 auto",
      "text-align": "center",
    },
    [
      photoAvatar("Portrait of Juno Hale", 104),
      heading("h1", "h2", "Juno Hale", { "margin-top": sp(2) }),
      paragraph(
        "Illustrator and printmaker. I draw slow mornings, small harbours and other people's dogs.",
      ),
      plainList(
        PROFILE_LINKS.map((label, index) =>
          button(index === 0 ? "primary" : "secondary", label, {
            size: "lg",
            styles: { width: "100%", "font-size": SIZE.base, "white-space": "normal" },
          }),
        ),
        3,
        { width: "100%", "margin-top": sp(4) },
      ),
    ],
  ),
]);

const heroRestaurant = band("section", [
  wrap([
    grid(
      2,
      [
        box(col(5, { "align-items": "flex-start" }), [
          kicker("Wood-fired kitchen · Dinner Tuesday to Sunday"),
          // A lighter weight than the other heroes: it suits a serif heading font as well.
          heading("h1", "display", "Open fire, short menu, long evenings", {
            "font-weight": "600",
          }),
        ]),
        box(col(6, { "align-items": "flex-start" }), [
          lead(
            "Twelve dishes cooked over oak and apple wood, a cellar of small growers, and a table that is yours for the whole night.",
          ),
          buttonRow([button("primary", "Book a table"), button("secondary", "See the menu")]),
        ]),
      ],
      {
        styles: {
          "grid-template-columns": "minmax(0, 1.4fr) minmax(0, 1fr)",
          gap: sp(16),
          "align-items": "end",
          "margin-bottom": sp(12),
        },
        tablet: { ...ONE_COLUMN, gap: sp(6), "margin-bottom": sp(10) },
      },
    ),
    image(
      "A plate of roasted vegetables beside the fire in the open kitchen",
      { "aspect-ratio": "21 / 9", "border-radius": R.xl },
      { mobile: { "aspect-ratio": "4 / 3", "border-radius": R.lg } },
      "plate",
    ),
  ]),
]);

const TRUST_POINTS: [icon: IconName, text: string][] = [
  ["cart", "Free delivery on orders over $60"],
  ["clock", "Thirty days to change your mind"],
  ["shield", "Repaired for as long as you own it"],
];

const heroStore = band("section", [
  wrap([
    grid(
      2,
      [
        box(col(6, { "align-items": "flex-start" }), [
          eyebrow("The autumn collection"),
          heading("h1", "h1", "Everyday things, made to be kept"),
          lead(
            "Stoneware, linen and oak for the kitchen and the table, made in small batches by workshops we visit ourselves.",
          ),
          buttonRow([button("primary", "Shop the collection", { size: "lg" })]),
        ]),
        image(
          "A stoneware jug and two cups from the autumn collection",
          { "aspect-ratio": "1 / 1", "border-radius": R.xl },
          { mobile: { "aspect-ratio": "4 / 3" } },
          "product",
        ),
      ],
      {
        styles: { "align-items": "center", gap: sp(16) },
        tablet: { gap: sp(10) },
        mobile: ONE_COLUMN,
      },
    ),
    el("ul", {
      styles: {
        display: "grid",
        "grid-template-columns": "repeat(3, minmax(0, 1fr))",
        gap: sp(4, 8),
        margin: `${sp(12)} 0 0`,
        padding: `${sp(6)} 0 0`,
        "border-top": `1px solid ${C.border}`,
        "list-style": "none",
      },
      mobile: { ...ONE_COLUMN, "margin-top": sp(10) },
      children: TRUST_POINTS.map(([glyph, text]) =>
        el("li", {
          styles: { ...row(3), "font-size": SIZE.base, "line-height": "1.4" },
          children: [icon(glyph, 20, { color: C.accent }), span(text)],
        }),
      ),
    }),
  ]),
]);

const DOC_LINKS: [icon: IconName, title: string, body: string, link: string][] = [
  [
    "bolt",
    "Quick start",
    "Create a workspace, import a project and plan your first week in ten minutes.",
    "Start here",
  ],
  [
    "layers",
    "Guides",
    "Roadmaps, weekly updates, permissions and integrations, each explained step by step.",
    "Browse the guides",
  ],
  [
    "globe",
    "API reference",
    "Every endpoint, webhook and field, with requests you can copy and run.",
    "Open the reference",
  ],
];

const heroDocs = band("section", [
  wrap([
    box(
      {
        ...col(5, { "align-items": "center" }),
        "max-width": "680px",
        margin: `0 auto ${sp(12)}`,
        "text-align": "center",
      },
      [
        kicker("Documentation"),
        heading("h1", "h1", "Learn Acme, one page at a time"),
        lead("Guides for your first week, answers for the odd corners, and a full reference."),
        el("form", {
          props: { method: "get", role: "search", "aria-label": "Documentation" },
          styles: {
            display: "flex",
            gap: sp(2),
            width: "100%",
            "max-width": "560px",
            "margin-top": sp(2),
          },
          mobile: { "flex-direction": "column" },
          children: [
            el("input", {
              props: {
                type: "search",
                name: "q",
                placeholder: "Search guides and the API",
                "aria-label": "Search the documentation",
              },
              styles: { ...CONTROL, "flex-grow": "1", width: "auto", "min-width": "0" },
              focus: CONTROL_FOCUS,
            }),
            button("primary", "Search", { type: "submit" }),
          ],
        }),
      ],
    ),
    grid(
      3,
      DOC_LINKS.map(([glyph, title, body, link]) =>
        card(
          [
            iconTile(glyph, { "margin-bottom": sp(2) }),
            // The page's h1 is just above, so the cards are its direct subsections.
            heading("h2", "h3", title),
            paragraph(body, { "font-size": SIZE.base, "line-height": LEADING.normal }),
            arrowLink(link, { "margin-top": "auto", "padding-top": sp(2) }),
          ],
          { gap: sp(3), padding: sp(6) },
        ),
      ),
      { mobile: ONE_COLUMN },
    ),
  ]),
]);

const heroBlog = band("section", [
  wrap([
    box(
      col(4, {
        "align-items": "flex-start",
        "margin-bottom": sp(10),
        "padding-bottom": sp(10),
        "border-bottom": `1px solid ${C.border}`,
      }),
      [
        kicker("The Acme journal"),
        heading("h1", "display", "Field Notes"),
        lead("Essays on planning, focus and calm teamwork, from the people who build Acme.", {
          "max-width": "560px",
        }),
      ],
    ),
    el("article", {
      styles: {
        display: "grid",
        "grid-template-columns": "minmax(0, 1.1fr) minmax(0, 1fr)",
        gap: sp(12),
        "align-items": "center",
      },
      tablet: { gap: sp(8) },
      mobile: { ...ONE_COLUMN, gap: sp(6) },
      children: [
        image("A notebook open beside a laptop on a wooden desk", {
          "aspect-ratio": "4 / 3",
          "border-radius": R.lg,
        }),
        box(col(5, { "align-items": "flex-start" }), [
          kicker("Featured · 8 minute read"),
          heading("h2", "h2", "What we learned from cancelling every status meeting"),
          paragraph(
            "For one quarter we replaced the weekly round-the-table with a written update. Here is what got better, what got worse, and what we kept.",
          ),
          person("Tessa Orlow", "Head of product"),
          arrowLink("Read the essay"),
        ]),
      ],
    }),
  ]),
]);

/** A small pill with a dot in the accent color: a status that is true right now. */
const statusPill = (text: string): Spec =>
  box(
    {
      ...row(2),
      display: "inline-flex",
      padding: sp(1, 3),
      border: `1px solid ${C.border}`,
      "border-radius": R.pill,
      "font-size": SIZE.sm,
      "font-weight": "600",
      "line-height": "1.4",
    },
    [
      box(
        {
          "flex-shrink": "0",
          width: "8px",
          height: "8px",
          "border-radius": R.pill,
          "background-color": C.accent,
        },
        [],
        { props: { "aria-hidden": "true" } },
      ),
      span(text),
    ],
  );

const PORTFOLIO_LINK = { "font-size": SIZE.lg };

const heroPortfolio = band("section", [
  wrap([
    box(col(8, { "align-items": "flex-start" }), [
      statusPill("Available for new projects from March"),
      heading("h1", "display", "I design quiet interfaces for busy people.", {
        "font-size": `clamp(${SIZE["4xl"]}, 9vw, calc(${SIZE["5xl"]} * 2))`,
        "line-height": "0.98",
        "letter-spacing": "-0.045em",
      }),
    ]),
    grid(
      2,
      [
        lead(
          "I'm Odell Marsh, an independent product designer. For twelve years I have helped small teams turn tangled tools into software people are glad to open.",
        ),
        box(
          {
            display: "flex",
            "flex-wrap": "wrap",
            "justify-content": "flex-end",
            gap: sp(4, 8),
          },
          [
            arrowLink("See selected work", PORTFOLIO_LINK),
            arrowLink("Get in touch", { ...PORTFOLIO_LINK, color: C.text }),
          ],
          { mobile: { "justify-content": "flex-start" } },
        ),
      ],
      {
        styles: {
          "grid-template-columns": "minmax(0, 1.4fr) minmax(0, 1fr)",
          gap: sp(12),
          "align-items": "end",
          "margin-top": sp(16),
          "padding-top": sp(8),
          "border-top": `1px solid ${C.border}`,
        },
        mobile: { ...ONE_COLUMN, gap: sp(6), "margin-top": sp(10) },
      },
    ),
  ]),
]);

export const HEROES: LibraryItem[] = [
  section(
    "hero-centered",
    "Hero — centered",
    "Hero",
    ["centered", "headline", "intro", "landing", "banner"],
    heroCentered,
  ),
  section(
    "hero-split",
    "Hero — split with image",
    "Hero",
    ["split", "image", "two column", "headline", "landing"],
    heroSplit,
  ),
  section(
    "hero-screenshot",
    "Hero — sign-up with screenshot below",
    "Hero",
    ["screenshot", "email", "sign up", "waiting list", "product", "landing"],
    heroScreenshot,
  ),
  section(
    "hero-dark",
    "Hero — dark with stats",
    "Hero",
    ["dark", "inverted", "stats", "numbers", "headline", "landing"],
    heroDark,
  ),
  section(
    "hero-profile",
    "Hero — personal link page",
    "Hero",
    ["profile", "links", "link in bio", "personal", "portrait", "creator"],
    heroProfile,
  ),
  section(
    "hero-restaurant",
    "Hero — restaurant",
    "Hero",
    ["restaurant", "cafe", "food", "booking", "menu", "table"],
    heroRestaurant,
  ),
  section(
    "hero-store",
    "Hero — shop front",
    "Hero",
    ["store", "shop", "ecommerce", "product", "collection", "delivery"],
    heroStore,
  ),
  section(
    "hero-docs",
    "Hero — documentation home",
    "Hero",
    ["docs", "documentation", "search", "help", "guides", "reference"],
    heroDocs,
  ),
  section(
    "hero-blog",
    "Hero — blog masthead",
    "Hero",
    ["blog", "journal", "magazine", "masthead", "featured post", "article"],
    heroBlog,
  ),
  section(
    "hero-portfolio",
    "Hero — portfolio statement",
    "Hero",
    ["portfolio", "designer", "freelance", "personal", "statement", "available"],
    heroPortfolio,
  ),
];
