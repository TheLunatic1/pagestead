import { el, type LibraryItem, type Spec, type Styles } from "../build.ts";
import {
  arrowLink,
  band,
  box,
  button,
  C,
  card,
  col,
  eyebrow,
  grid,
  heading,
  image,
  kicker,
  LEADING,
  lead,
  ONE_COLUMN,
  paragraph,
  photoAvatar,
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

export const PEOPLE: [name: string, role: string, bio: string][] = [
  ["Maya Okafor", "Chief Executive", "Started Acme after a decade of running product teams."],
  ["Daniel Reyes", "Engineering", "Keeps the app fast and the on-call rota quiet."],
  ["Priya Nair", "Design", "Believes most screens need fewer things on them."],
  ["Tomás Lindqvist", "Customer Success", "Has onboarded more than six hundred teams."],
];

export const memberCard = ([name, role]: (typeof PEOPLE)[number]): Spec =>
  box(col(4), [
    image(
      `Portrait of ${name}`,
      { "aspect-ratio": "1 / 1", "border-radius": R.lg },
      {},
      "portrait",
    ),
    box(col(1), [heading("h3", "h3", name, { "font-size": SIZE.lg }), small(role)]),
  ]);

const teamGrid = band("section", [
  wrap([
    sectionIntro(
      "Team",
      "The people behind the product",
      "A small team spread across four time zones, building the tool we always wanted to use.",
    ),
    grid(4, PEOPLE.map(memberCard), { styles: { gap: sp(8) }, tablet: TWO_COLUMNS }),
  ]),
]);

export const MORE_PEOPLE: typeof PEOPLE = [
  ["Ines Carvalho", "Support", "Answers most questions before the kettle has boiled."],
  ["Kofi Mensah", "Data", "Turns a year of projects into one honest chart."],
];

const EVERYONE = [...PEOPLE, ...MORE_PEOPLE];

const portrait = (name: string, styles: Styles = {}): Spec =>
  image(
    `Portrait of ${name}`,
    { "aspect-ratio": "1 / 1", "border-radius": R.lg, ...styles },
    {},
    "portrait",
  );

const teamCards = band(
  "section",
  [
    wrap([
      sectionIntro(
        "Team",
        "Who you will be working with",
        "No account managers and no ticket queue. These are the people who answer when you write to us.",
      ),
      grid(
        2,
        PEOPLE.map(([name, role, bio]) =>
          card(
            [
              portrait(name, { width: "112px", "flex-shrink": "0", "border-radius": R.md }),
              box(col(2, { "min-width": "0" }), [
                kicker(role),
                heading("h3", "h3", name),
                paragraph(bio, { "font-size": SIZE.base, "line-height": LEADING.normal }),
              ]),
            ],
            { "flex-direction": "row", "align-items": "center", gap: sp(6), padding: sp(6) },
          ),
        ),
        { tablet: ONE_COLUMN },
      ),
    ]),
  ],
  { styles: { "background-color": C.surface } },
);

const teamList = band("section", [
  wrap([
    grid(
      2,
      [
        box(col(4, { "align-items": "flex-start" }), [
          eyebrow("Team"),
          heading("h2", "h2", "Six people, four time zones"),
          paragraph(
            "We are small on purpose. Everyone here talks to customers, and everyone ships.",
          ),
        ]),
        el("ul", {
          styles: {
            margin: "0",
            padding: "0",
            "list-style": "none",
            "border-top": `1px solid ${C.border}`,
          },
          children: EVERYONE.map(([name, role, bio]) =>
            el("li", {
              styles: {
                ...row(4),
                padding: sp(4, 0),
                "border-bottom": `1px solid ${C.border}`,
              },
              mobile: { "flex-wrap": "wrap", gap: sp(3, 4) },
              children: [
                photoAvatar(`Portrait of ${name}`, 48),
                box(col(0.5, { flex: "0 0 180px", "min-width": "0" }), [
                  heading("h3", "h3", name, { "font-size": SIZE.base }),
                  span(role, { "font-size": SIZE.sm, "line-height": "1.4", color: C.muted }),
                ]),
                small(bio, { flex: "1 1 240px", "min-width": "0" }),
              ],
            }),
          ),
        }),
      ],
      {
        styles: {
          "grid-template-columns": "minmax(0, 4fr) minmax(0, 7fr)",
          gap: sp(16),
          "align-items": "start",
        },
        tablet: { ...ONE_COLUMN, gap: sp(10) },
      },
    ),
  ]),
]);

const FOUNDERS: [name: string, role: string, paragraphs: string[]][] = [
  [
    "Maya Okafor",
    "Co-founder, product",
    [
      "Maya ran product teams for ten years and spent most of them rebuilding the same planning spreadsheet. Acme is the tool she kept wishing someone else would make.",
      "She still reads every piece of feedback that comes in, and replies to more of it than is probably sensible.",
    ],
  ],
  [
    "Daniel Reyes",
    "Co-founder, engineering",
    [
      "Daniel wrote the first version on a long train journey and has been deleting code from it ever since. He believes a fast app is a feature nobody should have to ask for.",
      "Away from the keyboard he restores old bicycles, which he says is the same job with more grease.",
    ],
  ],
];

const teamFounders = band("section", [
  wrap([
    sectionIntro(
      "Founders",
      "Started by two people who were tired of status meetings",
      "Acme began in 2021 as a side project between two colleagues. It is still run by both of them.",
    ),
    grid(
      2,
      FOUNDERS.map(([name, role, paragraphs]) =>
        box(col(6), [
          portrait(name, { "aspect-ratio": "4 / 3", "border-radius": R.xl }),
          box(col(1), [heading("h3", "h3", name, { "font-size": SIZE["2xl"] }), kicker(role)]),
          box(
            col(4),
            paragraphs.map((text) => paragraph(text)),
          ),
        ]),
      ),
      { styles: { gap: sp(12) }, mobile: ONE_COLUMN },
    ),
  ]),
]);

const teamCompact = band("section", [
  wrap([
    sectionIntro("Team", "Meet the whole company", "All six of us. Say hello to any of them."),
    grid(
      6,
      EVERYONE.map(([name, role]) =>
        box(col(3, { "align-items": "center", "text-align": "center", "min-width": "0" }), [
          photoAvatar(`Portrait of ${name}`, 96),
          box(col(0.5), [
            heading("h3", "h3", name, { "font-size": SIZE.base }),
            span(role, { "font-size": SIZE.sm, "line-height": "1.4", color: C.muted }),
          ]),
        ]),
      ),
      {
        styles: { gap: sp(8, 6) },
        tablet: { "grid-template-columns": "repeat(3, minmax(0, 1fr))" },
        mobile: TWO_COLUMNS,
      },
    ),
  ]),
]);

const ROLES: [title: string, place: string][] = [
  ["Senior product designer", "Remote, Europe"],
  ["Backend engineer", "Remote, anywhere"],
  ["Customer success lead", "Lisbon or remote"],
];

const teamHiring = band("section", [
  wrap([
    grid(
      2,
      [
        box(col(6, { "align-items": "flex-start" }), [
          eyebrow("We are hiring"),
          heading("h2", "h2", "Come and build the calm way to plan"),
          lead(
            "We work four focused days a week, write things down, and do not have a meeting about it afterwards.",
          ),
          el("ul", {
            styles: {
              "align-self": "stretch",
              margin: "0",
              padding: "0",
              "list-style": "none",
              "border-top": `1px solid ${C.border}`,
            },
            children: ROLES.map(([title, place]) =>
              el("li", {
                styles: {
                  ...row(4, { "justify-content": "space-between", "flex-wrap": "wrap" }),
                  padding: sp(4, 0),
                  "border-bottom": `1px solid ${C.border}`,
                },
                children: [
                  box(col(0.5, { "min-width": "0" }), [
                    heading("h3", "h3", title, { "font-size": SIZE.base }),
                    span(place, { "font-size": SIZE.sm, "line-height": "1.4", color: C.muted }),
                  ]),
                  {
                    ...arrowLink("Apply"),
                    // Three links that all say "Apply" need to say what for.
                    props: { href: "#", "aria-label": `Apply: ${title}` },
                  },
                ],
              }),
            ),
          }),
          button("primary", "See all open roles"),
        ]),
        grid(
          2,
          PEOPLE.map(([name], at) =>
            // Alternate columns sit lower, so the four portraits read as a group, not a table.
            portrait(name, {
              "aspect-ratio": "4 / 5",
              ...(at % 2 === 1 ? { "margin-top": sp(8) } : {}),
            }),
          ),
          { styles: { gap: sp(4), "align-items": "start" } },
        ),
      ],
      { styles: { gap: sp(16), "align-items": "center" }, tablet: { ...ONE_COLUMN, gap: sp(10) } },
    ),
  ]),
]);

export const TEAM: LibraryItem[] = [
  section(
    "team-grid",
    "Team — 4 portraits",
    "Team",
    ["people", "staff", "members", "about", "portraits"],
    teamGrid,
  ),
  section(
    "team-cards",
    "Team — cards with a bio",
    "Team",
    ["people", "staff", "bio", "cards", "about"],
    teamCards,
  ),
  section(
    "team-list",
    "Team — list with round photos",
    "Team",
    ["people", "staff", "list", "rows", "directory", "avatars"],
    teamList,
  ),
  section(
    "team-founders",
    "Team — two founders",
    "Team",
    ["founders", "leadership", "about", "story", "two people"],
    teamFounders,
  ),
  section(
    "team-compact",
    "Team — 6 small portraits",
    "Team",
    ["people", "staff", "small", "avatars", "grid", "compact"],
    teamCompact,
  ),
  section(
    "team-hiring",
    "Team — we are hiring",
    "Team",
    ["hiring", "careers", "jobs", "open roles", "join us", "recruiting"],
    teamHiring,
  ),
];
