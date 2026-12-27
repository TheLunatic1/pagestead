import { el, type LibraryItem, type Spec, type Styles } from "../build.ts";
import { tabs } from "../interactive.ts";
import {
  badge,
  band,
  box,
  button,
  buttonOnDark,
  C,
  card,
  checkList,
  col,
  eyebrow,
  F,
  FOCUS_RING,
  grid,
  heading,
  INVERTED,
  icon,
  kicker,
  LEADING,
  lead,
  ONE_COLUMN,
  paragraph,
  QUIET,
  R,
  row,
  SHADOW,
  SIZE,
  sectionIntro,
  small,
  sp,
  span,
  wrap,
} from "../parts.ts";
import { section } from "./shared.ts";

export interface Plan {
  name: string;
  price: string;
  per: string;
  blurb: string;
  cta: string;
  features: string[];
  highlighted?: boolean;
}

export const PLANS: Plan[] = [
  {
    name: "Starter",
    price: "$0",
    per: "per user / month",
    blurb: "For individuals and side projects.",
    cta: "Start for free",
    features: ["Up to 3 projects", "Unlimited tasks", "7-day history", "Community support"],
  },
  {
    name: "Team",
    price: "$12",
    per: "per user / month",
    blurb: "For growing teams that ship every week.",
    cta: "Start free trial",
    features: [
      "Unlimited projects",
      "Shared timelines",
      "Integrations and automations",
      "Priority email support",
    ],
    highlighted: true,
  },
  {
    name: "Business",
    price: "$29",
    per: "per user / month",
    blurb: "For companies that need control at scale.",
    cta: "Contact sales",
    features: ["Everything in Team", "Single sign-on", "Audit log and roles", "Dedicated manager"],
  },
];

export const price = (plan: Plan, quiet: boolean): Spec =>
  box({ display: "flex", "align-items": "baseline", gap: sp(2) }, [
    span(plan.price, {
      "font-family": F.heading,
      "font-size": `calc((${SIZE["4xl"]} + ${SIZE["5xl"]}) / 2)`,
      "font-weight": "700",
      "line-height": "1",
      "letter-spacing": "-0.03em",
    }),
    span(plan.per, {
      "font-size": SIZE.sm,
      "line-height": "1.4",
      ...(quiet ? QUIET : { color: C.muted }),
    }),
  ]);

export const planCard = (plan: Plan): Spec => {
  const on = plan.highlighted === true;
  // On the inverted card the muted color would be too dark, so secondary text is the
  // inherited color at reduced opacity instead.
  return card(
    [
      box(col(2), [
        box(row(3, { "justify-content": "space-between" }), [
          heading("h3", "h3", plan.name, { "font-size": SIZE.lg }),
          ...(on ? [badge("Most popular", "accent")] : []),
        ]),
        paragraph(plan.blurb, { "font-size": SIZE.base, ...(on ? QUIET : {}) }),
      ]),
      price(plan, on),
      button(on ? "primary" : "secondary", plan.cta),
      checkList(plan.features),
    ],
    {
      gap: sp(6),
      ...(on ? { ...INVERTED, border: `1px solid ${C.text}`, "box-shadow": SHADOW.lg } : {}),
    },
  );
};

const pricingCards = band("section", [
  wrap([
    sectionIntro(
      "Pricing",
      "Simple pricing that grows with you",
      "Start for free, then pick a plan when your team is ready. Change or cancel at any time.",
    ),
    grid(3, PLANS.map(planCard), {
      styles: { "align-items": "stretch" },
      // Three price cards are cramped below desktop width; one readable column is better.
      tablet: { ...ONE_COLUMN, "max-width": "520px", margin: "0 auto" },
    }),
  ]),
]);

/** A link inside a sentence: underlined, in the accent color. */
export const inlineLink = (label: string, href = "#"): Spec =>
  el("a", {
    text: label,
    props: { href },
    styles: { color: C.accentText, "font-weight": "600", "text-underline-offset": "3px" },
    states: { ":focus-visible": FOCUS_RING },
  });

const pricingTwo = band("section", [
  wrap([
    sectionIntro(
      "Pricing",
      "Two plans, and nothing hidden in either",
      "Both come with a 30-day trial. You only pay for people who can edit; viewers are free.",
    ),
    grid(2, PLANS.slice(1).map(planCard), {
      styles: { "align-items": "stretch", "max-width": "820px", margin: "0 auto" },
      mobile: ONE_COLUMN,
    }),
    paragraph(
      "Working alone or on a side project? ",
      { margin: `${sp(8)} 0 0`, "font-size": SIZE.base, "text-align": "center" },
      { children: [inlineLink("The Starter plan is free"), "."] },
    ),
  ]),
]);

const INCLUDED = [
  "Unlimited projects and tasks",
  "Shared timelines for clients",
  "Weekly summaries by email",
  "Integrations and automations",
  "Roles and permissions",
  "Single sign-on",
  "A year of history",
  "Export everything, any time",
  "Priority email support",
  "Free viewers, as many as you like",
];

const ONE_PLAN: Plan = {
  name: "Acme",
  price: "$14",
  per: "per user / month",
  blurb: "Everything, for every team.",
  cta: "Start a 30-day trial",
  features: INCLUDED,
};

const pricingSingle = band("section", [
  wrap([
    grid(
      2,
      [
        box(col(6, { "align-items": "flex-start" }), [
          eyebrow("Pricing"),
          heading("h2", "h2", "One plan, with everything in it"),
          lead(
            "No tiers to compare and no features held back for later. Every team gets all of Acme from the first day.",
          ),
          price(ONE_PLAN, false),
          button("primary", ONE_PLAN.cta, { size: "lg" }),
          small("No card needed. Cancel from the settings page whenever you like."),
        ]),
        card(
          [
            heading("h3", "h3", "What every team gets"),
            {
              ...checkList(INCLUDED, {
                display: "grid",
                "grid-template-columns": "repeat(2, minmax(0, 1fr))",
                gap: sp(4, 6),
              }),
              mobile: ONE_COLUMN,
            },
          ],
          { gap: sp(6), padding: sp(10), "background-color": C.surface },
          { mobile: { padding: sp(6) } },
        ),
      ],
      {
        styles: {
          "grid-template-columns": "minmax(0, 5fr) minmax(0, 6fr)",
          gap: sp(16),
          "align-items": "center",
        },
        tablet: { ...ONE_COLUMN, gap: sp(10) },
      },
    ),
  ]),
]);

const COMPARISON: [feature: string, values: (string | boolean)[]][] = [
  ["Projects", ["3", "Unlimited", "Unlimited"]],
  ["History", ["7 days", "1 year", "Forever"]],
  ["Shared timelines", [false, true, true]],
  ["Integrations and automations", [false, true, true]],
  ["Single sign-on", [false, false, true]],
  ["Audit log and roles", [false, false, true]],
  ["Support", ["Community", "Priority email", "Dedicated manager"]],
];

const CELL: Styles = {
  padding: sp(4, 5),
  "text-align": "left",
  "vertical-align": "middle",
  "border-bottom": `1px solid ${C.border}`,
};

/** The column of the plan the table recommends is tinted all the way down. */
const tint = (plan: Plan | undefined): Styles =>
  plan?.highlighted ? { "background-color": C.surface } : {};

const comparisonValue = (value: string | boolean): Spec =>
  value === true
    ? icon("check", 20, { color: C.accentText }, "Included")
    : value === false
      ? span("–", { color: C.muted }, { props: { role: "img", "aria-label": "Not included" } })
      : span(value);

const comparisonTable = el("div", {
  // The table keeps a readable width and scrolls inside this box on a phone; the box is
  // focusable so the keyboard can scroll it.
  props: { role: "region", "aria-label": "Plans compared", tabindex: "0" },
  styles: {
    "box-sizing": "border-box",
    width: "100%",
    "overflow-x": "auto",
    border: `1px solid ${C.border}`,
    "border-radius": R.lg,
  },
  states: { ":focus-visible": FOCUS_RING },
  children: [
    el("table", {
      styles: {
        width: "100%",
        "min-width": "680px",
        "border-collapse": "collapse",
        "font-size": SIZE.base,
        "line-height": LEADING.normal,
      },
      // Narrow enough that the second plan shows at the edge: a sign the table scrolls.
      mobile: { "min-width": "560px" },
      children: [
        el("thead", {
          children: [
            el("tr", {
              children: [
                el("th", {
                  text: "Compare plans",
                  props: { scope: "col" },
                  styles: { ...CELL, "font-size": SIZE.sm, "font-weight": "600", color: C.muted },
                }),
                ...PLANS.map((plan) =>
                  el("th", {
                    props: { scope: "col" },
                    styles: { ...CELL, ...tint(plan), width: "22%" },
                    children: [
                      box(col(1), [
                        span(plan.name, { "font-weight": "600" }),
                        span(`${plan.price} ${plan.per}`, {
                          "font-size": SIZE.sm,
                          "font-weight": "400",
                          color: C.muted,
                        }),
                      ]),
                    ],
                  }),
                ),
              ],
            }),
          ],
        }),
        el("tbody", {
          children: COMPARISON.map(([feature, values]) =>
            el("tr", {
              children: [
                el("th", {
                  text: feature,
                  props: { scope: "row" },
                  styles: { ...CELL, "font-weight": "500" },
                }),
                ...values.map((value, at) =>
                  el("td", {
                    styles: { ...CELL, ...tint(PLANS[at]) },
                    children: [comparisonValue(value)],
                  }),
                ),
              ],
            }),
          ),
        }),
        el("tfoot", {
          children: [
            el("tr", {
              children: [
                el("td", { styles: { ...CELL, "border-bottom": "0" } }),
                ...PLANS.map((plan) =>
                  el("td", {
                    styles: { ...CELL, ...tint(plan), "border-bottom": "0" },
                    children: [
                      button(plan.highlighted ? "primary" : "secondary", plan.cta, {
                        size: "sm",
                        props: { "aria-label": `${plan.cta}: ${plan.name}` },
                      }),
                    ],
                  }),
                ),
              ],
            }),
          ],
        }),
      ],
    }),
  ],
});

const pricingTable = band("section", [
  wrap([
    sectionIntro(
      "Compare",
      "Every plan, line by line",
      "The short version: Starter is for trying things out, Team is for doing the work, Business is for keeping it under control.",
    ),
    comparisonTable,
  ]),
]);

const YEARLY_PRICES = ["$0", "$10", "$24"];
const YEARLY: Plan[] = PLANS.map((plan, at) => ({
  ...plan,
  price: YEARLY_PRICES[at] ?? plan.price,
}));

const planGrid = (plans: Plan[]): Spec =>
  grid(3, plans.map(planCard), {
    styles: { "align-items": "stretch" },
    tablet: { ...ONE_COLUMN, "max-width": "520px" },
  });

const pricingToggle = band("section", [
  wrap([
    sectionIntro(
      "Pricing",
      "Pay by the month, or save with a year",
      "Yearly billing takes two months off the price. You can switch either way from your settings.",
      "left",
    ),
    tabs(
      [
        ["Monthly", [planGrid(PLANS)]],
        ["Yearly, two months free", [planGrid(YEARLY)]],
      ],
      "pills",
      "Billing period",
    ),
    small("Prices are in US dollars, before tax. Yearly plans are billed once a year.", {
      margin: `${sp(8)} 0 0`,
    }),
  ]),
]);

const SERVICES: [name: string, detail: string, price: string][] = [
  ["Safety check", "Brakes, tyres, chain and every bolt looked over while you wait.", "$15"],
  ["Puncture repair", "A new inner tube fitted and the tyre checked for glass and thorns.", "$12"],
  ["Standard service", "Gears and brakes adjusted, wheels trued, drivetrain cleaned.", "$65"],
  ["Full overhaul", "Stripped to the frame, bearings regreased, new cables all round.", "$180"],
  ["Wheel build", "Laced and tensioned by hand on the rim and hub you choose.", "from $90"],
];

const pricingList = band("section", [
  wrap([
    grid(
      2,
      [
        box(col(5, { "align-items": "flex-start" }), [
          eyebrow("Workshop prices"),
          heading("h2", "h2", "A fixed price, agreed before we pick up a spanner"),
          paragraph(
            "Labour is included in every price below. Parts are extra and charged at the price on the shelf, and we always ring you before fitting anything you did not ask for.",
          ),
          button("primary", "Book a repair"),
        ]),
        el("ul", {
          styles: {
            margin: "0",
            padding: "0",
            "list-style": "none",
            "border-top": `1px solid ${C.border}`,
          },
          children: SERVICES.map(([name, detail, cost]) =>
            el("li", {
              styles: {
                display: "flex",
                "align-items": "baseline",
                "justify-content": "space-between",
                gap: sp(6),
                padding: sp(5, 0),
                "border-bottom": `1px solid ${C.border}`,
              },
              children: [
                box(col(1, { "min-width": "0" }), [
                  heading("h3", "h3", name, { "font-size": SIZE.lg }),
                  small(detail),
                ]),
                span(cost, {
                  "flex-shrink": "0",
                  "font-family": F.heading,
                  "font-size": SIZE.xl,
                  "font-weight": "700",
                  "letter-spacing": "-0.01em",
                  "white-space": "nowrap",
                }),
              ],
            }),
          ),
        }),
      ],
      {
        styles: {
          "grid-template-columns": "minmax(0, 4fr) minmax(0, 6fr)",
          gap: sp(16),
          "align-items": "start",
        },
        tablet: { ...ONE_COLUMN, gap: sp(10) },
      },
    ),
  ]),
]);

/** A plan as one cell of a ruled row, for an inverted band: no card of its own. */
const compactPlan = (plan: Plan, at: number): Spec =>
  el("div", {
    styles: {
      ...col(5, { "align-items": "flex-start" }),
      "box-sizing": "border-box",
      "min-width": "0",
      padding: sp(8),
      ...(at > 0 ? { "border-left": `1px solid ${C.currentSoft}` } : {}),
    },
    // Stacked, the rule between two plans runs across instead of down.
    ...(at > 0
      ? { tablet: { "border-left": "0", "border-top": `1px solid ${C.currentSoft}` } }
      : {}),
    children: [
      box(row(3), [
        heading("h3", "h3", plan.name, { "font-size": SIZE.lg }),
        ...(plan.highlighted ? [badge("Most popular", "accent")] : []),
      ]),
      price(plan, true),
      paragraph(plan.blurb, { "font-size": SIZE.base, ...QUIET }),
      plan.highlighted ? button("primary", plan.cta) : buttonOnDark(plan.cta),
    ],
  });

const pricingInverted = band(
  "section",
  [
    wrap([
      box(col(4, { "max-width": "620px", margin: `0 0 ${sp(12)}` }), [
        // The accent is chosen against the page background, not against the text color.
        kicker("Pricing", QUIET),
        heading("h2", "h2", "Pick a plan in a minute, change it in a click"),
        paragraph("Every plan starts with a free month, and none of them asks for a contract.", {
          "font-size": SIZE.lg,
          ...QUIET,
        }),
      ]),
      grid(3, PLANS.map(compactPlan), {
        styles: { gap: "0", border: `1px solid ${C.currentSoft}`, "border-radius": R.lg },
        tablet: ONE_COLUMN,
      }),
      el("ul", {
        styles: {
          display: "flex",
          "flex-wrap": "wrap",
          gap: sp(3, 8),
          margin: `${sp(8)} 0 0`,
          padding: "0",
          "list-style": "none",
          "font-size": SIZE.base,
          "line-height": LEADING.normal,
        },
        children: [
          "Free viewers on every plan",
          "Export your data at any time",
          "Cancel from settings",
        ].map((text) =>
          el("li", {
            styles: row(2),
            children: [icon("check", 18, { color: C.accent }), span(text, QUIET)],
          }),
        ),
      }),
    ]),
  ],
  { styles: INVERTED },
);

export const PRICING: LibraryItem[] = [
  section(
    "pricing-cards",
    "Pricing — 3 plans",
    "Pricing",
    ["plans", "tiers", "price", "cards", "subscription"],
    pricingCards,
  ),
  section(
    "pricing-two",
    "Pricing — 2 plans side by side",
    "Pricing",
    ["plans", "two", "pair", "price", "cards", "subscription"],
    pricingTwo,
  ),
  section(
    "pricing-single",
    "Pricing — one plan with a checklist",
    "Pricing",
    ["single", "one plan", "price", "checklist", "included", "features"],
    pricingSingle,
  ),
  section(
    "pricing-table",
    "Pricing — comparison table",
    "Pricing",
    ["compare", "table", "plans", "features", "matrix", "tiers"],
    pricingTable,
  ),
  section(
    "pricing-toggle",
    "Pricing — monthly or yearly switch",
    "Pricing",
    ["monthly", "yearly", "annual", "toggle", "switch", "billing", "tabs", "plans"],
    pricingToggle,
  ),
  section(
    "pricing-list",
    "Pricing — price list",
    "Pricing",
    ["price list", "services", "rates", "menu", "rows", "workshop"],
    pricingList,
  ),
  section(
    "pricing-inverted",
    "Pricing — 3 compact plans on dark",
    "Pricing",
    ["plans", "dark", "inverted", "compact", "tiers", "band"],
    pricingInverted,
  ),
];
