import { el, type LibraryItem } from "../build.ts";
import {
  arrowLink,
  band,
  box,
  button,
  buttonOnDark,
  buttonRow,
  C,
  checkList,
  col,
  F,
  GUTTER,
  grid,
  heading,
  INVERTED,
  image,
  inlineSignup,
  LEADING,
  lead,
  ONE_COLUMN,
  paragraph,
  QUIET,
  R,
  SHADOW,
  SIZE,
  small,
  sp,
  wrap,
} from "../parts.ts";
import { section } from "./shared.ts";

const ctaBanner = band("section", [
  wrap(
    [
      box(col(3, { "max-width": "560px" }), [
        heading("h2", "h2", "Ready to get your team in sync?"),
        lead(
          "Start your free trial today. It takes two minutes and you can invite everyone.",
          QUIET,
        ),
      ]),
      {
        ...box({ display: "flex", "flex-wrap": "wrap", gap: sp(3), "flex-shrink": "0" }, [
          button("primary", "Start free trial"),
          buttonOnDark("Talk to sales"),
        ]),
        mobile: { "flex-direction": "column", "align-items": "stretch", width: "100%" },
      },
    ],
    {
      styles: {
        display: "flex",
        "align-items": "center",
        "justify-content": "space-between",
        gap: sp(8),
        padding: sp(16),
        "border-radius": R.xl,
        ...INVERTED,
      },
      tablet: { "flex-direction": "column", "align-items": "flex-start", padding: sp(10) },
      mobile: { padding: sp(8) },
    },
  ),
]);

const CENTERED = {
  ...col(6, { "align-items": "center" }),
  "max-width": "680px",
  margin: "0 auto",
  "text-align": "center",
};

const ctaCentered = band("section", [
  box(CENTERED, [
    box(col(4, { "align-items": "center" }), [
      heading("h2", "h2", "Give your team a calmer week"),
      lead("Set up your first project in minutes and see on Friday what a difference it made.", {
        "text-wrap": "balance",
      }),
    ]),
    buttonRow(
      [button("primary", "Start free trial"), button("secondary", "Book a demo")],
      "center",
    ),
    small("Free for 14 days. No credit card required."),
  ]),
]);

// On the accent color an accent button would vanish, so the main one takes the inverted look.
const ctaAccent = band(
  "section",
  [
    box(CENTERED, [
      box(col(4, { "align-items": "center" }), [
        heading("h2", "h2", "Your next project starts on time"),
        lead(
          "Join the 4,000 teams who plan their week in Acme. Bring everyone; seats are free during the trial.",
          {
            color: "inherit",
          },
        ),
      ]),
      buttonRow(
        [
          button("primary", "Start free trial", {
            styles: { border: `1px solid ${C.text}`, ...INVERTED },
          }),
          buttonOnDark("See the plans"),
        ],
        "center",
      ),
    ]),
  ],
  { styles: { "background-color": C.accent, color: C.onAccent } },
);

const ctaCard = band("section", [
  wrap([
    grid(
      2,
      [
        box(col(6, { "align-items": "flex-start" }), [
          box(col(3), [
            heading("h2", "h2", "Try every feature for 14 days"),
            lead("No card, no sales call. If it is not for you, your data leaves with you.", {
              "text-wrap": "pretty",
            }),
          ]),
          buttonRow([button("primary", "Start free trial"), button("ghost", "Compare plans")]),
        ]),
        box(
          col(4, {
            "padding-left": sp(12),
            "border-left": `1px solid ${C.border}`,
          }),
          [
            heading("h3", "h4", "The trial includes"),
            checkList([
              "Unlimited projects and timelines",
              "Seats for your whole team",
              "Import from spreadsheets and other tools",
              "Help from a real person when you get stuck",
            ]),
          ],
          {
            tablet: {
              "padding-left": "0",
              "padding-top": sp(8),
              "border-left": "0",
              "border-top": `1px solid ${C.border}`,
            },
          },
        ),
      ],
      {
        styles: {
          "box-sizing": "border-box",
          "grid-template-columns": "minmax(0, 1.3fr) minmax(0, 1fr)",
          gap: sp(12),
          "align-items": "center",
          padding: sp(12),
          border: `1px solid ${C.border}`,
          "border-radius": R.xl,
          "background-color": C.surface,
        },
        tablet: { ...ONE_COLUMN, gap: sp(8), padding: sp(10) },
        mobile: { padding: sp(6) },
      },
    ),
  ]),
]);

const ctaStrip = band(
  "section",
  [
    wrap(
      [
        paragraph("Shared timelines are here: see every project on one page.", {
          color: "inherit",
          "font-weight": "600",
        }),
        arrowLink("See what is new"),
      ],
      {
        styles: {
          display: "flex",
          "flex-wrap": "wrap",
          "align-items": "center",
          "justify-content": "center",
          gap: sp(2, 6),
          "text-align": "center",
        },
      },
    ),
  ],
  {
    styles: {
      padding: `${sp(5)} ${GUTTER}`,
      "background-color": C.surface,
      "border-top": `1px solid ${C.border}`,
      "border-bottom": `1px solid ${C.border}`,
    },
  },
);

const PROOF: [value: string, label: string][] = [
  ["4,000+", "teams on board"],
  ["2 min", "to set up"],
  ["4.8 / 5", "average rating"],
];

const ctaStats = band("section", [
  wrap([
    grid(
      2,
      [
        box(col(6, { "align-items": "flex-start" }), [
          box(col(3), [
            heading("h2", "h2", "See why teams stay"),
            lead("Most teams that try Acme for a week never go back to the spreadsheet."),
          ]),
          buttonRow([
            button("primary", "Get started"),
            button("secondary", "Read customer stories"),
          ]),
        ]),
        el("dl", {
          styles: { ...col(0), margin: "0", "border-top": `1px solid ${C.border}` },
          children: PROOF.map(([value, label]) =>
            el("div", {
              styles: {
                display: "flex",
                "align-items": "baseline",
                "justify-content": "space-between",
                gap: sp(4),
                padding: sp(5, 0),
                "border-bottom": `1px solid ${C.border}`,
              },
              children: [
                el("dt", {
                  text: label,
                  styles: {
                    order: "2",
                    "font-size": SIZE.base,
                    "line-height": LEADING.normal,
                    color: C.muted,
                  },
                }),
                el("dd", {
                  text: value,
                  styles: {
                    margin: "0",
                    "font-family": F.heading,
                    "font-size": `clamp(${SIZE["3xl"]}, 3.4vw, ${SIZE["4xl"]})`,
                    "font-weight": "700",
                    "line-height": "1",
                    "letter-spacing": "-0.03em",
                  },
                }),
              ],
            }),
          ),
        }),
      ],
      {
        styles: {
          "grid-template-columns": "minmax(0, 1.4fr) minmax(0, 1fr)",
          gap: sp(16),
          "align-items": "center",
        },
        tablet: { ...ONE_COLUMN, gap: sp(10) },
      },
    ),
  ]),
]);

// The screenshot stands on the bottom edge of the panel, as if it slid up into view.
const ctaApp = band("section", [
  wrap(
    [
      box(
        col(6, { "align-items": "flex-start", "align-self": "center", "padding-bottom": sp(16) }),
        [
          box(col(3), [
            heading("h2", "h2", "Your plan, in your pocket"),
            lead(
              "Check the week, tick things off and reply to updates from wherever you are.",
              QUIET,
            ),
          ]),
          buttonRow([button("primary", "Get the mobile app"), buttonOnDark("Get the desktop app")]),
          small("Free with every plan. Works offline and syncs when you are back.", QUIET),
        ],
        { tablet: { "padding-bottom": "0" } },
      ),
      image(
        "The Acme app showing this week's plan",
        {
          "align-self": "end",
          "aspect-ratio": "4 / 3",
          "border-radius": `${R.lg} ${R.lg} 0 0`,
          "box-shadow": SHADOW.lg,
          "background-color": C.bg,
        },
        {},
        "screen",
      ),
    ],
    {
      styles: {
        display: "grid",
        "grid-template-columns": "minmax(0, 1fr) minmax(0, 1fr)",
        gap: sp(16),
        padding: `${sp(16)} ${sp(16)} 0`,
        "border-radius": R.xl,
        overflow: "hidden",
        ...INVERTED,
      },
      tablet: { ...ONE_COLUMN, gap: sp(10), padding: `${sp(10)} ${sp(10)} 0` },
      mobile: { padding: `${sp(8)} ${sp(6)} 0` },
    },
  ),
]);

const ctaNewsletter = band(
  "section",
  [
    box(CENTERED, [
      box(col(3, { "align-items": "center" }), [
        heading("h2", "h2", "One useful email a month"),
        lead("What we shipped, what we learned, and one idea for running a calmer week."),
      ]),
      inlineSignup("you@example.com", "Subscribe"),
      small("No spam, ever. Unsubscribe with one click."),
    ]),
  ],
  { styles: { "background-color": C.surface } },
);

export const CTA: LibraryItem[] = [
  section(
    "cta-banner",
    "Call to action — banner",
    "Call to action",
    ["cta", "banner", "sign up", "conversion"],
    ctaBanner,
  ),
  section(
    "cta-centered",
    "Call to action — centred",
    "Call to action",
    ["cta", "centered", "centred", "sign up", "simple"],
    ctaCentered,
  ),
  section(
    "cta-accent",
    "Call to action — accent band",
    "Call to action",
    ["cta", "accent", "color", "color", "band", "bold"],
    ctaAccent,
  ),
  section(
    "cta-card",
    "Call to action — card with checklist",
    "Call to action",
    ["cta", "card", "checklist", "trial", "two column"],
    ctaCard,
  ),
  section(
    "cta-stats",
    "Call to action — with three numbers",
    "Call to action",
    ["cta", "stats", "numbers", "proof", "two column"],
    ctaStats,
  ),
  section(
    "cta-app",
    "Call to action — app download",
    "Call to action",
    ["cta", "app", "download", "mobile", "screenshot"],
    ctaApp,
  ),
  section(
    "cta-newsletter",
    "Call to action — newsletter sign-up",
    "Call to action",
    ["cta", "newsletter", "subscribe", "email", "sign up"],
    ctaNewsletter,
  ),
  section(
    "cta-strip",
    "Call to action — one-line strip",
    "Call to action",
    ["cta", "strip", "announcement", "link", "minimal"],
    ctaStrip,
  ),
];
