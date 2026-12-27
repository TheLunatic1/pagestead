import { type Child, el, type LibraryItem, type Spec, type Styles } from "../build.ts";
import {
  band,
  box,
  button,
  C,
  col,
  F,
  GUTTER,
  heading,
  INVERTED,
  inlineSignup,
  logo,
  navLink,
  ONE_COLUMN,
  paragraph,
  plainList,
  R,
  SIZE,
  small,
  sp,
  TWO_COLUMNS,
  wrap,
} from "../parts.ts";
import { CHANNELS, channel } from "./contact.ts";
import { BRAND, section } from "./shared.ts";

export const FOOTER_COLUMNS: [title: string, links: string[]][] = [
  ["Product", ["Features", "Pricing", "Integrations", "Changelog"]],
  ["Company", ["About", "Customers", "Careers", "Contact"]],
  ["Resources", ["Help centre", "Guides", "API reference", "Status"]],
];

const LEGAL_COLUMN: (typeof FOOTER_COLUMNS)[number] = [
  "Legal",
  ["Privacy", "Terms", "Cookies", "Security"],
];

const TAGLINE = "One calm workspace for planning, tracking and shipping work.";
const COPYRIGHT = `© ${BRAND}, Inc. All rights reserved.`;
const SHORT_LINKS = ["Features", "Pricing", "Help centre", "Contact"];
// Channels a company posts on, named by what they are: the library names no real network.
const SOCIAL_LINKS = ["Newsletter", "Community forum", "Podcast", "RSS feed"];

/** A titled column of links. The title is an h2 in small type: a footer starts its own outline. */
export const footerColumn = ([title, links]: (typeof FOOTER_COLUMNS)[number]): Spec =>
  el("nav", {
    props: { "aria-label": title },
    styles: col(4),
    children: [heading("h2", "h4", title), plainList(links.map((label) => navLink(label)))],
  });

/** The closing line of a footer: copyright on one side, legal links on the other. */
export const legalRow = (links: string[] = ["Privacy", "Terms", "Cookies"]): Spec =>
  box(
    {
      display: "flex",
      "flex-wrap": "wrap",
      "align-items": "center",
      "justify-content": "space-between",
      gap: sp(3, 6),
      "margin-top": sp(12),
      "padding-top": sp(6),
      "border-top": `1px solid ${C.border}`,
    },
    [
      small(COPYRIGHT),
      box(
        { display: "flex", "flex-wrap": "wrap", gap: sp(6) },
        links.map((label) => navLink(label, { "font-size": SIZE.sm })),
      ),
    ],
  );

const invertedStyles = (styles: Styles | undefined): Styles | undefined => {
  if (!styles) return styles;
  const out: Styles = {};
  for (const [property, value] of Object.entries(styles)) {
    if (property === "color" && (value === C.muted || value === C.text)) {
      out.color = "inherit";
      out.opacity = value === C.muted ? "0.72" : "1";
    } else if (property === "color" && value === C.accentText) out.color = C.accentInverted;
    else out[property] = value.split(C.border).join(C.currentSoft);
  }
  return out;
};

/**
 * A tree built for the page background, refitted for an `INVERTED` surface: the muted and
 * text colors were chosen against the background token and the border token is a light
 * hairline, so each becomes a share of the surface's own text color instead. Text in the
 * accent takes the shade of it made for such a surface.
 */
export function onInverted(spec: Spec): Spec {
  const out: Spec = { ...spec };
  for (const key of ["styles", "hover", "focus", "tablet", "mobile"] as const) {
    const styles = invertedStyles(spec[key]);
    if (styles) out[key] = styles;
  }
  if (spec.states)
    out.states = Object.fromEntries(
      Object.entries(spec.states).map(([state, styles]) => [state, invertedStyles(styles) ?? {}]),
    );
  if (spec.children)
    out.children = spec.children.map(
      (kid): Child => (typeof kid === "string" ? kid : onInverted(kid)),
    );
  return out;
}

/** Links side by side that wrap, as a named landmark. */
const linkRow = (label: string, links: string[], styles: Styles = {}, linkStyles: Styles = {}) =>
  el("nav", {
    props: { "aria-label": label },
    styles: { display: "flex", "flex-wrap": "wrap", gap: sp(3, 8), ...styles },
    children: links.map((text) => navLink(text, linkStyles)),
  });

const brandBlock = (extra: Child[] = []): Spec =>
  el("div", {
    styles: col(3, { "align-items": "flex-start" }),
    // Below desktop the brand block takes its own row above the link columns.
    tablet: { "grid-column": "1 / -1" },
    children: [
      logo(BRAND),
      paragraph(TAGLINE, { "font-size": SIZE.base, "max-width": "300px" }),
      ...extra,
    ],
  });

/** The brand block and link columns side by side; the brand moves above them on a tablet. */
const columnsGrid = (columns: (typeof FOOTER_COLUMNS)[number][], brand: Spec = brandBlock()) =>
  el("div", {
    styles: {
      display: "grid",
      "grid-template-columns": `minmax(0, 1.6fr) repeat(${columns.length}, minmax(0, 1fr))`,
      gap: sp(10),
    },
    tablet: { "grid-template-columns": `repeat(${columns.length}, minmax(0, 1fr))` },
    mobile: TWO_COLUMNS,
    children: [brand, ...columns.map(footerColumn)],
  });

const FOOTER_BAND: Styles = {
  padding: `${sp(16)} ${GUTTER} ${sp(8)}`,
  "border-top": `1px solid ${C.border}`,
};

const footerColumns = band("footer", [wrap([columnsGrid(FOOTER_COLUMNS), legalRow()])], {
  styles: FOOTER_BAND,
});

const footerMinimal = band(
  "footer",
  [
    wrap(
      [
        logo(BRAND),
        linkRow("Footer", SHORT_LINKS, { "justify-content": "center" }),
        small(`© ${BRAND}, Inc.`),
      ],
      {
        styles: {
          display: "flex",
          "flex-wrap": "wrap",
          "align-items": "center",
          "justify-content": "space-between",
          gap: sp(4, 8),
        },
        mobile: { "flex-direction": "column", "align-items": "flex-start" },
      },
    ),
  ],
  { styles: { padding: `${sp(8)} ${GUTTER}`, "border-top": `1px solid ${C.border}` } },
);

const footerCentered = band(
  "footer",
  [
    wrap(
      [
        logo(BRAND, { "font-size": SIZE["2xl"] }),
        linkRow("Footer", [...SHORT_LINKS, "About", "Careers"], { "justify-content": "center" }),
        linkRow(
          "Social",
          SOCIAL_LINKS,
          { "justify-content": "center", gap: sp(2, 6) },
          { "font-size": SIZE.sm },
        ),
        small(COPYRIGHT, {
          "box-sizing": "border-box",
          width: "100%",
          "margin-top": sp(4),
          "padding-top": sp(6),
          "border-top": `1px solid ${C.border}`,
        }),
      ],
      { styles: { ...col(6, { "align-items": "center" }), "text-align": "center" } },
    ),
  ],
  { styles: FOOTER_BAND },
);

const footerNewsletter = band(
  "footer",
  [
    wrap([
      box(
        {
          display: "flex",
          "flex-wrap": "wrap",
          "align-items": "center",
          "justify-content": "space-between",
          gap: sp(6, 10),
          "margin-bottom": sp(12),
          "padding-bottom": sp(12),
          "border-bottom": `1px solid ${C.border}`,
        },
        [
          box(col(2, { "max-width": "440px", "min-width": "0" }), [
            heading("h2", "h3", "Product news, once a month"),
            paragraph("What we shipped, what is next, and one idea for running a calmer week.", {
              "font-size": SIZE.base,
            }),
          ]),
          inlineSignup("you@example.com", "Subscribe"),
        ],
      ),
      columnsGrid(FOOTER_COLUMNS),
      legalRow(),
    ]),
  ],
  { styles: FOOTER_BAND },
);

const footerInverted = band(
  "footer",
  [
    onInverted(
      wrap([
        box(
          {
            display: "flex",
            "flex-wrap": "wrap",
            "align-items": "center",
            "justify-content": "space-between",
            gap: sp(5, 8),
            "margin-bottom": sp(12),
            "padding-bottom": sp(10),
            "border-bottom": `1px solid ${C.border}`,
          },
          [
            box(col(2, { "align-items": "flex-start", "min-width": "0" }), [
              logo(BRAND, { "font-size": SIZE["2xl"] }),
              paragraph(TAGLINE, { "font-size": SIZE.base }),
            ]),
            button("primary", "Start free trial"),
          ],
        ),
        el("div", {
          styles: {
            display: "grid",
            "grid-template-columns": "repeat(4, minmax(0, 1fr))",
            gap: sp(10),
          },
          mobile: TWO_COLUMNS,
          children: [...FOOTER_COLUMNS, LEGAL_COLUMN].map(footerColumn),
        }),
        box(
          {
            display: "flex",
            "flex-wrap": "wrap",
            "align-items": "center",
            "justify-content": "space-between",
            gap: sp(3, 6),
            "margin-top": sp(12),
          },
          [
            small(COPYRIGHT),
            linkRow("Social", SOCIAL_LINKS, { gap: sp(2, 6) }, { "font-size": SIZE.sm }),
          ],
        ),
      ]),
    ),
  ],
  { styles: { padding: `${sp(16)} ${GUTTER} ${sp(8)}`, ...INVERTED } },
);

const footerWordmark = band(
  "footer",
  [
    wrap([
      columnsGrid(FOOTER_COLUMNS.slice(0, 2), brandBlock()),
      legalRow(),
      // The name again, as decoration: the logo above is the one that is read out.
      el("div", {
        text: BRAND,
        props: { "aria-hidden": "true" },
        styles: {
          "margin-top": sp(10),
          "font-family": F.heading,
          "font-size": `clamp(calc(${SIZE["5xl"]} * 1.85), 30vw, calc(${SIZE["5xl"]} * 6.8))`,
          "font-weight": "700",
          // Shorter than the letters, so the bottom edge of the page crops them.
          "line-height": "0.78",
          "letter-spacing": "-0.05em",
          "text-align": "center",
          "white-space": "nowrap",
          color: C.border,
          "user-select": "none",
        },
      }),
    ]),
  ],
  {
    styles: {
      padding: `${sp(16)} ${GUTTER} 0`,
      "border-top": `1px solid ${C.border}`,
      overflow: "hidden",
    },
  },
);

const footerContact = band(
  "footer",
  [
    wrap([
      el("div", {
        styles: {
          display: "grid",
          "grid-template-columns": "minmax(0, 1.2fr) minmax(0, 1fr)",
          gap: sp(16),
          "align-items": "start",
        },
        tablet: { ...ONE_COLUMN, gap: sp(10) },
        children: [
          box(col(10), [
            box(col(3, { "align-items": "flex-start" }), [
              logo(BRAND),
              paragraph(TAGLINE, { "font-size": SIZE.base, "max-width": "300px" }),
            ]),
            el("div", {
              styles: { display: "grid", ...TWO_COLUMNS, gap: sp(10) },
              children: FOOTER_COLUMNS.slice(0, 2).map(footerColumn),
            }),
          ]),
          box(
            {
              "box-sizing": "border-box",
              ...col(6),
              padding: sp(8),
              "border-radius": R.lg,
              "background-color": C.surface,
            },
            [
              box(col(2), [
                heading("h2", "h4", "Get in touch"),
                paragraph("Weekdays from 9:00 to 17:00. We answer within one working day.", {
                  "font-size": SIZE.base,
                }),
              ]),
              box(col(5), CHANNELS.map(channel)),
            ],
          ),
        ],
      }),
      legalRow(),
    ]),
  ],
  { styles: FOOTER_BAND },
);

export const FOOTERS: LibraryItem[] = [
  section(
    "footer",
    "Footer — columns",
    "Footer",
    ["links", "columns", "copyright", "sitemap", "bottom"],
    footerColumns,
  ),
  section(
    "footer-minimal",
    "Footer — one row",
    "Footer",
    ["minimal", "simple", "one row", "links", "copyright"],
    footerMinimal,
  ),
  section(
    "footer-centered",
    "Footer — centred",
    "Footer",
    ["centered", "centred", "social", "links", "copyright"],
    footerCentered,
  ),
  section(
    "footer-newsletter",
    "Footer — newsletter sign-up",
    "Footer",
    ["newsletter", "subscribe", "email", "columns", "sign up"],
    footerNewsletter,
  ),
  section(
    "footer-inverted",
    "Footer — inverted with columns",
    "Footer",
    ["dark", "inverted", "columns", "links", "sitemap"],
    footerInverted,
  ),
  section(
    "footer-wordmark",
    "Footer — large wordmark",
    "Footer",
    ["wordmark", "brand", "big type", "logo", "columns"],
    footerWordmark,
  ),
  section(
    "footer-contact",
    "Footer — links and contact details",
    "Footer",
    ["contact", "address", "phone", "email", "two column"],
    footerContact,
  ),
];
