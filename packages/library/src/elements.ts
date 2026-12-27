import { el, family, type LibraryItem, type Spec, type Styles, type VariantMeta } from "./build.ts";
import {
  highlight,
  hours,
  marquee,
  notice,
  progress,
  rating,
  socialLinks,
  timeline,
} from "./everyday.ts";
import type { ElementGroup } from "./groups.ts";
import {
  accordion,
  dropdown,
  modal,
  NAV_FOLD,
  NAV_HOST,
  navToggle,
  slider,
  tabs,
  tooltip,
} from "./interactive.ts";
import {
  arrowLink,
  avatar,
  type ButtonSize,
  type ButtonVariant,
  badge,
  box,
  button,
  C,
  CONTROL,
  CONTROL_FOCUS,
  card,
  checkList,
  choice,
  col,
  F,
  FOCUS_RING,
  field,
  GUTTER,
  grid,
  heading,
  ICON_NAMES,
  icon,
  image,
  inlineSignup,
  LABEL_TEXT,
  LEADING,
  lead,
  logo,
  MAX_WIDTH,
  navLink,
  ONE_COLUMN,
  PLACEHOLDERS,
  paragraph,
  photoAvatar,
  plainList,
  R,
  root,
  row,
  SECTION_Y,
  SHADOW,
  SIZE,
  small,
  sp,
  span,
  TWO_COLUMNS,
  VISUALLY_HIDDEN,
} from "./parts.ts";

const FOCUS = { ":focus-visible": FOCUS_RING };

/** One Add-panel tile: a thing and its variants. The first variant is the default. */
function element(
  id: string,
  name: string,
  group: ElementGroup,
  keywords: string[],
  variants: [id: string, axes: Record<string, string>, spec: Spec][],
  previewWidth = 400,
): LibraryItem[] {
  return family(
    "elements",
    { id, name, group, keywords, previewWidth },
    variants.map(([variantId, axes, spec]): VariantMeta => ({ id: variantId, axes, spec })),
  );
}

/** An empty cell still needs height, or there is nothing to see or drop into. */
const cell = (styles: Styles = {}): Spec =>
  el("div", {
    styles: {
      "box-sizing": "border-box",
      ...col(4),
      "min-width": "0",
      "min-height": "96px",
      ...styles,
    },
  });

const cells = (count: number): Spec[] => Array.from({ length: count }, () => cell());

// --- Layout ---------------------------------------------------------------------------

const sectionBox = (styles: Styles): Spec =>
  el("section", {
    styles: root({
      width: "100%",
      "min-height": "120px",
      padding: `${SECTION_Y} ${GUTTER}`,
      "background-color": C.bg,
      ...styles,
    }),
  });

const containerBox = (width: string): Spec =>
  el("div", {
    styles: root({
      width: "100%",
      "max-width": width,
      "min-height": "96px",
      margin: "0 auto",
      padding: `0 ${GUTTER}`,
    }),
  });

const stackBox = (gap: 2 | 4 | 8): Spec =>
  el("div", { styles: root(col(gap, { "min-height": "96px" })) });

const rowBox = (justify: string): Spec =>
  el("div", {
    styles: root({
      ...row(4, { "flex-wrap": "wrap", "justify-content": justify }),
      "min-height": "96px",
    }),
  });

const sidebarColumns = (template: string): Spec =>
  el("div", {
    styles: root({ display: "grid", "grid-template-columns": template, gap: sp(8) }),
    tablet: ONE_COLUMN,
    children: cells(2),
  });

/** A grid that fits as many columns of at least `min` as there is room for: no breakpoints needed. */
const autoGrid = (min: number, count: number): Spec =>
  el("div", {
    styles: root({
      display: "grid",
      "grid-template-columns": `repeat(auto-fit, minmax(min(${min}px, 100%), 1fr))`,
      gap: sp(6),
    }),
    children: cells(count),
  });

const cardBody = (): Spec[] => [
  heading("h3", "h3", "A card title"),
  paragraph("A short description that tells the reader what they will find behind this card.", {
    "font-size": SIZE.base,
    "line-height": LEADING.normal,
  }),
  arrowLink("Learn more"),
];

const dividerLine = (style: string): Spec =>
  el("hr", {
    styles: {
      "box-sizing": "border-box",
      width: "100%",
      height: "0",
      margin: sp(6, 0),
      border: "none",
      "border-top": `1px ${style} ${C.border}`,
    },
  });

const spacer = (desktop: 6 | 12 | 24, mobile: 4 | 8 | 12): Spec =>
  el("div", {
    props: { "aria-hidden": "true" },
    styles: { "box-sizing": "border-box", width: "100%", height: sp(desktop) },
    mobile: { height: sp(mobile) },
  });

const LAYOUT: LibraryItem[] = [
  ...element(
    "section",
    "Section",
    "Layout",
    ["section", "band", "block", "wrapper", "layout"],
    [
      ["section", { Background: "Plain" }, sectionBox({})],
      ["section-tinted", { Background: "Tinted" }, sectionBox({ "background-color": C.surface })],
      [
        "section-inverted",
        { Background: "Inverted" },
        sectionBox({ "background-color": C.text, color: C.bg }),
      ],
    ],
    480,
  ),
  ...element(
    "container",
    "Container",
    "Layout",
    ["container", "wrapper", "max width", "centered", "layout"],
    [
      ["container", { Width: "Default" }, containerBox(MAX_WIDTH)],
      ["container-narrow", { Width: "Narrow" }, containerBox("720px")],
      ["container-wide", { Width: "Wide" }, containerBox("1360px")],
    ],
    480,
  ),
  ...element(
    "stack",
    "Stack",
    "Layout",
    ["stack", "vertical", "column", "flex", "layout"],
    [
      ["stack", { Gap: "Medium" }, stackBox(4)],
      ["stack-tight", { Gap: "Small" }, stackBox(2)],
      ["stack-loose", { Gap: "Large" }, stackBox(8)],
    ],
    480,
  ),
  ...element(
    "row",
    "Row",
    "Layout",
    ["row", "horizontal", "inline", "flex", "wrap", "layout"],
    [
      ["row", { Align: "Start" }, rowBox("flex-start")],
      ["row-center", { Align: "Center" }, rowBox("center")],
      ["row-between", { Align: "Space between" }, rowBox("space-between")],
    ],
    480,
  ),
  ...element(
    "columns",
    "Columns",
    "Layout",
    ["columns", "grid", "halves", "thirds", "quarters", "sidebar", "layout"],
    [
      ["columns-2", { Columns: "2" }, grid(2, cells(2), { styles: root(), mobile: ONE_COLUMN })],
      [
        "columns-3",
        { Columns: "3" },
        grid(3, cells(3), { styles: root(), tablet: TWO_COLUMNS, mobile: ONE_COLUMN }),
      ],
      [
        "columns-4",
        { Columns: "4" },
        grid(4, cells(4), { styles: root(), tablet: TWO_COLUMNS, mobile: ONE_COLUMN }),
      ],
      [
        "columns-sidebar-left",
        { Columns: "Sidebar left" },
        sidebarColumns("minmax(0, 1fr) minmax(0, 2.4fr)"),
      ],
      [
        "columns-sidebar-right",
        { Columns: "Sidebar right" },
        sidebarColumns("minmax(0, 2.4fr) minmax(0, 1fr)"),
      ],
    ],
    480,
  ),
  ...element(
    "grid",
    "Grid",
    "Layout",
    ["grid", "auto", "responsive", "cards", "tiles", "layout"],
    [
      ["grid", { Cells: "Medium" }, autoGrid(240, 6)],
      ["grid-small", { Cells: "Small" }, autoGrid(160, 8)],
      ["grid-large", { Cells: "Large" }, autoGrid(340, 4)],
    ],
    640,
  ),
  ...element(
    "card",
    "Card",
    "Layout",
    ["card", "box", "panel", "tile", "surface"],
    [
      ["card", { Style: "Outline" }, card(cardBody(), root())],
      [
        "card-raised",
        { Style: "Raised" },
        card(cardBody(), root({ border: `1px solid transparent`, "box-shadow": SHADOW.lg })),
      ],
      [
        "card-image",
        { Style: "With image" },
        card(
          [
            image("Card image", { "border-radius": "0", "aspect-ratio": "16 / 9" }),
            box(col(4, { padding: sp(6) }), cardBody()),
          ],
          root({ padding: "0", gap: "0", overflow: "hidden" }),
        ),
      ],
      [
        "card-horizontal",
        { Style: "Horizontal" },
        card(
          [
            image("Card image", { "border-radius": "0", "aspect-ratio": "1 / 1", height: "100%" }),
            box(col(4, { padding: sp(6), "justify-content": "center" }), cardBody()),
          ],
          root({
            display: "grid",
            "grid-template-columns": "minmax(0, 2fr) minmax(0, 3fr)",
            padding: "0",
            gap: "0",
            overflow: "hidden",
          }),
          { mobile: ONE_COLUMN },
        ),
      ],
    ],
  ),
  ...element(
    "divider",
    "Divider",
    "Layout",
    ["divider", "separator", "line", "rule", "hr"],
    [
      ["divider", { Style: "Solid" }, dividerLine("solid")],
      ["divider-dashed", { Style: "Dashed" }, dividerLine("dashed")],
      [
        "divider-label",
        { Style: "With label" },
        el("div", {
          props: { role: "separator" },
          styles: root({ ...row(4), margin: sp(6, 0), color: C.muted, "font-size": SIZE.sm }),
          children: [
            box({ "flex-grow": "1", height: "1px", "background-color": C.border }),
            span("or"),
            box({ "flex-grow": "1", height: "1px", "background-color": C.border }),
          ],
        }),
      ],
    ],
  ),
  ...element(
    "spacer",
    "Spacer",
    "Layout",
    ["spacer", "space", "gap", "blank", "padding"],
    [
      ["spacer", { Size: "Medium" }, spacer(12, 8)],
      ["spacer-small", { Size: "Small" }, spacer(6, 4)],
      ["spacer-large", { Size: "Large" }, spacer(24, 12)],
    ],
  ),
];

// --- Text -----------------------------------------------------------------------------

// Not root(): that would replace the heading font with the body font.
const HEADING_ROOT: Styles = { "box-sizing": "border-box", color: C.text };

const PROSE: Styles = {
  margin: "0",
  "font-size": SIZE.lg,
  "line-height": LEADING.normal,
  color: C.text,
};

const richText = (compact: boolean): Spec =>
  el("div", {
    styles: root({ ...col(compact ? 3 : 5), "max-width": "68ch" }),
    children: [
      heading("h2", compact ? "h3" : "h2", "Write something worth reading"),
      el("p", {
        styles: PROSE,
        children: [
          "Rich text is ordinary HTML: paragraphs, ",
          el("strong", { text: "bold" }),
          ", ",
          el("em", { text: "emphasis" }),
          " and ",
          el("a", {
            text: "links",
            props: { href: "#" },
            styles: { color: C.accentText, "text-underline-offset": "3px" },
            states: FOCUS,
          }),
          ", written the way you would in any document.",
        ],
      }),
      heading("h3", "h3", "A smaller heading"),
      el("ul", {
        styles: { ...col(2), ...PROSE, padding: `0 0 0 ${sp(6)}` },
        children: [
          el("li", { text: "Lists keep related points together" }),
          el("li", { text: "Each item says one thing" }),
        ],
      }),
      el("blockquote", {
        text: "A quotation sets one voice apart from the rest of the page.",
        styles: {
          ...PROSE,
          padding: `0 0 0 ${sp(5)}`,
          "border-left": `3px solid ${C.accent}`,
          "font-style": "italic",
        },
      }),
    ],
  });

const LIST_ITEMS = [
  "Set up in minutes, with nothing to install",
  "Invite the whole team at no extra cost",
  "Export your data whenever you like",
];

const bulletList = (tag: "ul" | "ol"): Spec =>
  el(tag, {
    styles: root({
      ...col(2),
      margin: "0",
      padding: `0 0 0 ${sp(6)}`,
      "font-size": SIZE.base,
      "line-height": LEADING.normal,
    }),
    children: LIST_ITEMS.map((text) => el("li", { text })),
  });

const QUOTE_TEXT = "It felt less like adopting a tool and more like finally clearing the desk.";

const quoteBlock = (look: "bar" | "plain" | "large"): Spec =>
  el("figure", {
    styles: root({
      ...col(4),
      margin: "0",
      ...(look === "bar"
        ? { padding: `0 0 0 ${sp(6)}`, "border-left": `3px solid ${C.accent}` }
        : {}),
      ...(look === "large" ? { "align-items": "center", "text-align": "center" } : {}),
    }),
    children: [
      ...(look === "large" ? [icon("quote", 32, { color: C.accent })] : []),
      el("blockquote", {
        text: look === "large" ? QUOTE_TEXT : `“${QUOTE_TEXT}”`,
        styles: {
          margin: "0",
          "font-family": look === "large" ? F.heading : F.body,
          "font-size": look === "large" ? `clamp(${SIZE["2xl"]}, 3vw, ${SIZE["3xl"]})` : SIZE.xl,
          "font-weight": look === "large" ? "600" : "400",
          "line-height": "1.45",
          "letter-spacing": look === "large" ? "-0.015em" : "0",
          "text-wrap": "balance",
        },
      }),
      el("figcaption", {
        text: "Ines Marchetti, Operations Lead",
        styles: { "font-size": SIZE.sm, "line-height": "1.4", color: C.muted },
      }),
    ],
  });

const textLink = (styles: Styles, hover: Styles): Spec =>
  el("a", {
    text: "Read the full story",
    props: { href: "#" },
    styles: root({
      "font-size": SIZE.base,
      "font-weight": "500",
      "line-height": LEADING.normal,
      "text-underline-offset": "3px",
      ...styles,
    }),
    hover,
    states: FOCUS,
  });

const TABLE_ROWS = [
  ["Starter", "3", "7 days", "Community"],
  ["Team", "Unlimited", "1 year", "Priority email"],
  ["Business", "Unlimited", "Forever", "Dedicated manager"],
];

const dataTable = (striped: boolean): Spec => {
  const cellStyles: Styles = {
    padding: sp(3, 4),
    "text-align": "left",
    "border-bottom": `1px solid ${C.border}`,
  };
  return el("div", {
    // Wide tables scroll inside this box instead of widening the page; it is focusable so the keyboard can scroll it.
    props: { role: "region", "aria-label": "Plans compared", tabindex: "0" },
    styles: root({ width: "100%", "overflow-x": "auto" }),
    states: FOCUS,
    children: [
      el("table", {
        styles: {
          width: "100%",
          "border-collapse": "collapse",
          "font-size": SIZE.base,
          "line-height": LEADING.normal,
        },
        children: [
          el("thead", {
            children: [
              el("tr", {
                children: ["Plan", "Projects", "History", "Support"].map((text) =>
                  el("th", {
                    text,
                    props: { scope: "col" },
                    styles: {
                      ...cellStyles,
                      "font-size": SIZE.sm,
                      "font-weight": "600",
                      color: C.muted,
                      "white-space": "nowrap",
                    },
                  }),
                ),
              }),
            ],
          }),
          el("tbody", {
            children: TABLE_ROWS.map((cols, index) =>
              el("tr", {
                styles: striped && index % 2 === 0 ? { "background-color": C.surface } : {},
                children: cols.map((text, at) =>
                  at === 0
                    ? el("th", {
                        text,
                        props: { scope: "row" },
                        styles: { ...cellStyles, "font-weight": "600" },
                      })
                    : el("td", { text, styles: cellStyles }),
                ),
              }),
            ),
          }),
        ],
      }),
    ],
  });
};

const TEXT: LibraryItem[] = [
  ...element(
    "heading",
    "Heading",
    "Text",
    ["heading", "title", "headline", "h1", "h2", "h3", "text"],
    [
      [
        "heading",
        { Level: "H2" },
        heading("h2", "h2", "A clear heading that says what this is", HEADING_ROOT),
      ],
      [
        "heading-h1",
        { Level: "H1" },
        heading("h1", "h1", "The one headline of the page", HEADING_ROOT),
      ],
      [
        "heading-h3",
        { Level: "H3" },
        heading("h3", "h3", "A smaller heading inside a section", HEADING_ROOT),
      ],
      [
        "heading-display",
        { Level: "Display" },
        heading("h1", "display", "Say the big thing", HEADING_ROOT),
      ],
    ],
    480,
  ),
  ...element(
    "paragraph",
    "Paragraph",
    "Text",
    ["paragraph", "text", "body", "copy", "p"],
    [
      [
        "paragraph",
        { Size: "Body" },
        paragraph(
          "Use a paragraph to explain an idea in a few plain sentences. Keep it short, lead with the point, and let the heading above do the shouting.",
          root({ color: C.muted, "max-width": "68ch" }),
        ),
      ],
      [
        "paragraph-lead",
        { Size: "Lead" },
        lead(
          "A lead paragraph opens a page: one or two sentences, a little larger than the rest.",
          root({ color: C.muted, "max-width": "60ch" }),
        ),
      ],
      [
        "paragraph-small",
        { Size: "Small" },
        small(
          "Small text is for captions, notes and the fine print under a form.",
          root({ color: C.muted, "max-width": "68ch" }),
        ),
      ],
    ],
    480,
  ),
  ...element(
    "rich-text",
    "Rich text",
    "Text",
    ["rich text", "article", "prose", "content", "body", "long form"],
    [
      ["rich-text", { Density: "Comfortable" }, richText(false)],
      ["rich-text-compact", { Density: "Compact" }, richText(true)],
    ],
    520,
  ),
  ...element(
    "list",
    "List",
    "Text",
    ["list", "bullets", "ul", "ol", "items", "points", "checklist"],
    [
      ["list", { Marker: "Bullets" }, bulletList("ul")],
      ["list-numbered", { Marker: "Numbers" }, bulletList("ol")],
      ["list-check", { Marker: "Checks" }, checkList(LIST_ITEMS, root())],
    ],
  ),
  ...element(
    "quote",
    "Quote",
    "Text",
    ["quote", "blockquote", "citation", "pull quote", "testimonial"],
    [
      ["quote", { Style: "Bar" }, quoteBlock("bar")],
      ["quote-plain", { Style: "Plain" }, quoteBlock("plain")],
      ["quote-large", { Style: "Large" }, quoteBlock("large")],
    ],
    480,
  ),
  ...element(
    "link",
    "Link",
    "Text",
    ["link", "anchor", "url", "href", "text link"],
    [
      [
        "link",
        { Style: "Accent" },
        textLink(
          { color: C.accentText, "text-decoration": "none" },
          { "text-decoration": "underline" },
        ),
      ],
      [
        "link-underlined",
        { Style: "Underlined" },
        textLink({ color: C.text, "text-decoration": "underline" }, { color: C.accentText }),
      ],
      [
        "link-arrow",
        { Style: "With arrow" },
        arrowLink("Read the full story", root({ color: C.accentText, "font-size": SIZE.base })),
      ],
    ],
    320,
  ),
  ...element(
    "badge",
    "Badge",
    "Text",
    ["badge", "tag", "label", "pill", "chip", "status"],
    [
      ["badge", { Style: "Neutral" }, badge("New")],
      ["badge-accent", { Style: "Accent" }, badge("New", "accent")],
      ["badge-outline", { Style: "Outline" }, badge("New", "outline")],
    ],
    320,
  ),
  ...element(
    "table",
    "Table",
    "Text",
    ["table", "data", "rows", "columns", "grid", "comparison"],
    [
      ["table", { Style: "Lines" }, dataTable(false)],
      ["table-striped", { Style: "Striped" }, dataTable(true)],
    ],
    560,
  ),
  ...element(
    "highlight",
    "Highlighted heading",
    "Text",
    ["heading", "highlight", "gradient", "marker", "underline", "title"],
    [
      ["highlight", { Style: "Marker" }, highlight("marker")],
      ["highlight-gradient", { Style: "Gradient" }, highlight("gradient")],
      ["highlight-underline", { Style: "Wavy line" }, highlight("outline")],
    ],
    480,
  ),
  ...element(
    "notice",
    "Notice",
    "Text",
    ["notice", "alert", "message", "info", "announcement", "callout"],
    [
      ["notice", { Style: "Box" }, notice("info")],
      ["notice-accent", { Style: "Accent" }, notice("accent")],
      ["notice-line", { Style: "Line" }, notice("plain")],
    ],
    480,
  ),
  ...element(
    "rating",
    "Star rating",
    "Text",
    ["rating", "stars", "review", "score"],
    [
      ["rating", { Style: "Stars" }, rating("stars")],
      ["rating-words", { Style: "With words" }, rating("words")],
      ["rating-large", { Style: "Large" }, rating("large")],
    ],
    400,
  ),
  ...element(
    "hours",
    "Opening hours",
    "Text",
    ["opening hours", "open", "times", "schedule", "business hours"],
    [
      ["hours", { Style: "Lines" }, hours("lines")],
      ["hours-card", { Style: "Card" }, hours("card")],
    ],
    400,
  ),
  ...element(
    "timeline",
    "Timeline",
    "Text",
    ["timeline", "history", "steps", "milestones", "story"],
    [
      ["timeline", { Style: "Line" }, timeline("line")],
      ["timeline-numbered", { Style: "Numbers" }, timeline("numbered")],
    ],
    480,
  ),
  ...element(
    "progress",
    "Progress bars",
    "Text",
    ["progress", "skills", "bars", "percent", "meter"],
    [
      ["progress", { Height: "Thin" }, progress("thin")],
      ["progress-thick", { Height: "Thick" }, progress("thick")],
    ],
    480,
  ),
];

// --- Buttons --------------------------------------------------------------------------

const BUTTON_STYLES: [ButtonVariant, string, string][] = [
  ["primary", "Primary", "Get started"],
  ["secondary", "Secondary", "Learn more"],
  ["ghost", "Ghost", "See how it works"],
  ["link", "Link", "Read the guide"],
];
const BUTTON_SIZES: [ButtonSize, string][] = [
  ["md", "Medium"],
  ["sm", "Small"],
  ["lg", "Large"],
];

const buttonGroup = (justify: string, stacked = false): Spec =>
  el("div", {
    styles: root({
      display: "flex",
      "flex-wrap": "wrap",
      "justify-content": justify,
      gap: sp(3),
      ...(stacked
        ? { "flex-direction": "column", "align-items": "stretch", "max-width": "320px" }
        : {}),
    }),
    mobile: { "flex-direction": "column", "align-items": "stretch" },
    children: [button("primary", "Start free trial"), button("secondary", "Book a demo")],
  });

const BUTTONS: LibraryItem[] = [
  ...element(
    "button",
    "Button",
    "Buttons",
    ["button", "cta", "action", "link"],
    BUTTON_STYLES.flatMap(([variant, style, label]) =>
      BUTTON_SIZES.map(([size, sizeName]): [string, Record<string, string>, Spec] => [
        size === "md" ? `button-${variant}` : `button-${variant}-${size}`,
        { Style: style, Size: sizeName },
        button(variant, label, { size }),
      ]),
    ),
    320,
  ),
  ...element(
    "button-group",
    "Button group",
    "Buttons",
    ["button group", "buttons", "actions", "cta", "pair"],
    [
      ["button-group", { Layout: "Start" }, buttonGroup("flex-start")],
      ["button-group-center", { Layout: "Center" }, buttonGroup("center")],
      ["button-group-stacked", { Layout: "Stacked" }, buttonGroup("flex-start", true)],
    ],
  ),
];

// --- Media ----------------------------------------------------------------------------

const figure = (): Spec =>
  el("figure", {
    styles: root({ ...col(3), margin: "0" }),
    children: [
      image("Placeholder image"),
      el("figcaption", {
        text: "A caption says what the picture shows.",
        styles: { "font-size": SIZE.sm, "line-height": LEADING.normal, color: C.muted },
      }),
    ],
  });

const video = (ratio: string): Spec =>
  el("video", {
    props: {
      controls: true,
      preload: "none",
      playsinline: true,
      poster: PLACEHOLDERS.photo,
      "aria-label": "Video",
    },
    styles: {
      "box-sizing": "border-box",
      display: "block",
      width: "100%",
      "aspect-ratio": ratio,
      "object-fit": "cover",
      "border-radius": R.md,
      "background-color": C.surface,
    },
  });

/** Original abstract artwork in the accent color, as inline SVG. */
const artwork = (kind: "rings" | "blob" | "dots"): Spec => {
  const children: Spec[] =
    kind === "rings"
      ? [40, 70, 100, 130].map((r) =>
          el("circle", {
            props: {
              cx: "160",
              cy: "160",
              r: String(r),
              fill: "none",
              stroke: "currentColor",
              "stroke-width": "2",
              "stroke-opacity": String(1 - r / 160),
            },
          }),
        )
      : kind === "blob"
        ? [
            el("path", {
              props: {
                d: "M160 28c52 0 104 34 116 88s-14 118-64 148-124 26-160-20S18 122 52 74 108 28 160 28z",
                fill: "currentColor",
                "fill-opacity": "0.18",
              },
            }),
            el("path", {
              props: {
                d: "M168 76c34 4 66 30 70 66s-22 74-58 86-80-4-96-38 0-78 28-98 34-18 56-16z",
                fill: "currentColor",
                "fill-opacity": "0.55",
              },
            }),
          ]
        : Array.from({ length: 36 }, (_, i) =>
            el("circle", {
              props: {
                cx: String(35 + (i % 6) * 50),
                cy: String(35 + Math.floor(i / 6) * 50),
                r: String(4 + ((i * 7) % 5) * 2),
                fill: "currentColor",
                "fill-opacity": String(0.25 + ((i * 5) % 7) / 10),
              },
            }),
          );
  return el("svg", {
    props: { viewBox: "0 0 320 320", role: "img", "aria-label": "Decorative artwork" },
    styles: {
      "box-sizing": "border-box",
      display: "block",
      width: "100%",
      "max-width": "320px",
      height: "auto",
      color: C.accent,
    },
    children,
  });
};

const MEDIA: LibraryItem[] = [
  ...element(
    "image",
    "Image",
    "Media",
    ["image", "picture", "photo", "img", "media", "figure", "caption"],
    [
      ["image", { Shape: "Landscape" }, image("Placeholder image")],
      ["image-wide", { Shape: "Wide" }, image("Placeholder image", { "aspect-ratio": "16 / 9" })],
      [
        "image-square",
        { Shape: "Square" },
        image("Placeholder image", { "aspect-ratio": "1 / 1" }),
      ],
      [
        "image-portrait",
        { Shape: "Portrait" },
        image("Placeholder image", { "aspect-ratio": "4 / 5" }),
      ],
      ["image-caption", { Shape: "With caption" }, figure()],
    ],
    480,
  ),
  ...element(
    "video",
    "Video",
    "Media",
    ["video", "movie", "clip", "player", "media"],
    [
      ["video", { Shape: "16:9" }, video("16 / 9")],
      ["video-4-3", { Shape: "4:3" }, video("4 / 3")],
      ["video-square", { Shape: "Square" }, video("1 / 1")],
    ],
    480,
  ),
  ...element(
    "icon",
    "Icon",
    "Media",
    ["icon", "symbol", "glyph", "pictogram", ...ICON_NAMES],
    ICON_NAMES.map((name, index): [string, Record<string, string>, Spec] => [
      index === 0 ? "icon" : `icon-${name}`,
      { Icon: name[0]!.toUpperCase() + name.slice(1) },
      icon(name, 32, { "box-sizing": "border-box", color: C.text }, name),
    ]),
    320,
  ),
  ...element(
    "svg",
    "SVG",
    "Media",
    ["svg", "vector", "illustration", "artwork", "shape", "graphic"],
    [
      ["svg", { Artwork: "Rings" }, artwork("rings")],
      ["svg-blob", { Artwork: "Blob" }, artwork("blob")],
      ["svg-dots", { Artwork: "Dots" }, artwork("dots")],
    ],
  ),
  ...element(
    "avatar",
    "Avatar",
    "Media",
    ["avatar", "profile", "person", "photo", "initials", "user"],
    [
      [
        "avatar",
        { Style: "Photo" },
        photoAvatar("Portrait of a team member", 56, { "box-sizing": "border-box" }),
      ],
      [
        "avatar-initials",
        { Style: "Initials" },
        avatar("Ada Lovelace", 56, { "box-sizing": "border-box", "font-family": F.body }),
      ],
      [
        "avatar-name",
        { Style: "With name" },
        el("div", {
          styles: root(row(3)),
          children: [
            photoAvatar("Portrait of Ada Lovelace", 48),
            box(col(0.5), [
              span("Ada Lovelace", {
                "font-size": SIZE.base,
                "font-weight": "600",
                "line-height": "1.4",
              }),
              span("Founder", { "font-size": SIZE.sm, "line-height": "1.4", color: C.muted }),
            ]),
          ],
        }),
      ],
    ],
    320,
  ),
];

// --- Forms ----------------------------------------------------------------------------

const formBox = (children: Spec[], styles: Styles = {}): Spec =>
  el("form", {
    props: { method: "post" },
    styles: root({ ...col(5), width: "100%", "max-width": "520px", ...styles }),
    children,
  });

const contactForm = (): Spec =>
  formBox([
    field({
      label: "Name",
      name: "name",
      placeholder: "Ada Lovelace",
      autocomplete: "name",
      required: true,
    }),
    field({
      label: "Email",
      name: "email",
      type: "email",
      placeholder: "ada@example.com",
      autocomplete: "email",
      required: true,
    }),
    field({
      label: "Message",
      name: "message",
      placeholder: "How can we help?",
      multiline: true,
      required: true,
    }),
    button("primary", "Send message", { type: "submit", styles: { "align-self": "flex-start" } }),
  ]);

const newsletterForm = (): Spec => {
  const form = inlineSignup("you@example.com", "Subscribe");
  return { ...form, styles: root(form.styles) };
};

const fieldset = (legend: string, children: Spec[]): Spec =>
  el("fieldset", {
    styles: root({ ...col(3), margin: "0", padding: "0", border: "none", "min-width": "0" }),
    children: [
      el("legend", {
        text: legend,
        styles: { ...LABEL_TEXT, padding: "0", "margin-bottom": sp(3) },
      }),
      ...children,
    ],
  });

/** A checkbox drawn as a switch. `role="switch"` makes assistive technology announce on and off. */
const switchControl = (label: string, checked: boolean, trailing = false): Spec => {
  const control = el("input", {
    props: {
      type: "checkbox",
      role: "switch",
      name: "notifications",
      ...(checked ? { checked: true } : {}),
    },
    styles: {
      appearance: "none",
      position: "relative",
      "flex-shrink": "0",
      width: "44px",
      height: "26px",
      margin: "0",
      "border-radius": R.pill,
      "background-color": C.border,
      cursor: "pointer",
      transition: "background-color 150ms ease",
    },
    states: {
      ":checked": { "background-color": C.accent },
      "::after": {
        content: '""',
        position: "absolute",
        top: "3px",
        left: "3px",
        width: "20px",
        height: "20px",
        "border-radius": R.pill,
        "background-color": C.bg,
        "box-shadow": SHADOW.sm,
        transition: "transform 150ms ease",
      },
      ":checked::after": { transform: "translateX(18px)" },
      ":focus-visible": FOCUS_RING,
    },
  });
  const text = span(label, { "font-size": SIZE.base, "line-height": LEADING.normal });
  return el("label", {
    styles: root({
      ...row(3, trailing ? { "justify-content": "space-between" } : {}),
      cursor: "pointer",
      ...(trailing ? { width: "100%", "max-width": "360px" } : {}),
    }),
    children: trailing ? [text, control] : [control, text],
  });
};

const FORMS: LibraryItem[] = [
  ...element(
    "form",
    "Form",
    "Forms",
    ["form", "contact", "newsletter", "subscribe", "submit"],
    [
      ["form", { Kind: "Contact" }, contactForm()],
      ["form-newsletter", { Kind: "Newsletter" }, newsletterForm()],
    ],
    480,
  ),
  ...element(
    "input",
    "Input",
    "Forms",
    ["input", "field", "text field", "email", "form"],
    [
      [
        "input",
        { Kind: "Email" },
        field({
          label: "Email address",
          name: "email",
          type: "email",
          placeholder: "you@example.com",
          autocomplete: "email",
          styles: root(),
        }),
      ],
      [
        "input-text",
        { Kind: "Text" },
        field({
          label: "Full name",
          name: "name",
          placeholder: "Ada Lovelace",
          autocomplete: "name",
          styles: root(),
        }),
      ],
      [
        "input-help",
        { Kind: "With help" },
        field({
          label: "Website",
          name: "website",
          type: "url",
          placeholder: "https://example.com",
          help: "Include https:// at the start.",
          styles: root(),
        }),
      ],
    ],
  ),
  ...element(
    "textarea",
    "Textarea",
    "Forms",
    ["textarea", "message", "multiline", "long text", "form"],
    [
      [
        "textarea",
        { Kind: "Plain" },
        field({
          label: "Message",
          name: "message",
          placeholder: "Tell us a little about what you need",
          multiline: true,
          styles: root(),
        }),
      ],
      [
        "textarea-help",
        { Kind: "With help" },
        field({
          label: "Notes",
          name: "notes",
          placeholder: "Anything we should know?",
          multiline: true,
          help: "Optional. Up to 500 characters.",
          styles: root(),
        }),
      ],
    ],
  ),
  ...element(
    "select",
    "Select",
    "Forms",
    ["select", "dropdown", "options", "choose", "picker", "form"],
    [
      [
        "select",
        { Kind: "Plain" },
        field({
          label: "Topic",
          name: "topic",
          options: ["General question", "Sales", "Support", "Press"],
          styles: root(),
        }),
      ],
      [
        "select-help",
        { Kind: "With help" },
        field({
          label: "Team size",
          name: "team-size",
          options: ["Just me", "2 to 10", "11 to 50", "More than 50"],
          help: "This helps us suggest the right plan.",
          styles: root(),
        }),
      ],
    ],
  ),
  ...element(
    "checkbox",
    "Checkbox",
    "Forms",
    ["checkbox", "check", "tick", "agree", "options", "form"],
    [
      [
        "checkbox",
        { Kind: "Single" },
        choice("checkbox", "Send me product updates", "updates", { styles: root() }),
      ],
      [
        "checkbox-group",
        { Kind: "Group" },
        fieldset("What are you interested in?", [
          choice("checkbox", "Design", "interest", { value: "design", checked: true }),
          choice("checkbox", "Development", "interest", { value: "development" }),
          choice("checkbox", "Marketing", "interest", { value: "marketing" }),
        ]),
      ],
    ],
  ),
  ...element(
    "radio",
    "Radio",
    "Forms",
    ["radio", "option", "choice", "single", "group", "form"],
    [
      [
        "radio",
        { Layout: "Stacked" },
        fieldset("Billing period", [
          choice("radio", "Monthly", "billing", { value: "monthly", checked: true }),
          choice("radio", "Yearly (two months free)", "billing", { value: "yearly" }),
        ]),
      ],
      [
        "radio-inline",
        { Layout: "Inline" },
        fieldset("Billing period", [
          box(row(6, { "flex-wrap": "wrap" }), [
            choice("radio", "Monthly", "billing", { value: "monthly", checked: true }),
            choice("radio", "Yearly", "billing", { value: "yearly" }),
          ]),
        ]),
      ],
    ],
  ),
  ...element(
    "switch",
    "Switch",
    "Forms",
    ["switch", "toggle", "on off", "setting", "form"],
    [
      ["switch", { State: "Off" }, switchControl("Email notifications", false)],
      ["switch-on", { State: "On" }, switchControl("Email notifications", true)],
      [
        "switch-trailing",
        { State: "Label first" },
        switchControl("Email notifications", true, true),
      ],
    ],
  ),
  ...element(
    "label",
    "Label",
    "Forms",
    ["label", "caption", "field name", "form"],
    [
      [
        "label",
        { Kind: "Plain" },
        el("label", {
          text: "Field label",
          styles: root({ display: "block", ...LABEL_TEXT, color: C.text }),
        }),
      ],
      [
        "label-required",
        { Kind: "Required" },
        el("label", {
          text: "Field label ",
          styles: root({ display: "block", ...LABEL_TEXT, color: C.text }),
          children: [
            span("*", { color: C.accentText }, { props: { "aria-hidden": "true" } }),
            span("(required)", VISUALLY_HIDDEN),
          ],
        }),
      ],
      [
        "label-hint",
        { Kind: "With hint" },
        el("label", {
          text: "Field label ",
          styles: root({ display: "block", ...LABEL_TEXT, color: C.text }),
          children: [span("optional", { "font-weight": "400", color: C.muted })],
        }),
      ],
    ],
    320,
  ),
  ...element(
    "submit",
    "Submit",
    "Forms",
    ["submit", "send", "button", "form"],
    [
      ["submit", { Width: "Auto" }, button("primary", "Send message", { type: "submit" })],
      [
        "submit-full",
        { Width: "Full" },
        button("primary", "Send message", { type: "submit", styles: { width: "100%" } }),
      ],
      [
        "submit-large",
        { Width: "Large" },
        button("primary", "Send message", { type: "submit", size: "lg" }),
      ],
    ],
    320,
  ),
];

// --- Navigation -----------------------------------------------------------------------

const NAV_LABELS = ["Product", "Customers", "Pricing", "Changelog"];

const navBar = (look: "plain" | "pill" | "centered"): Spec =>
  el("div", {
    styles: root({
      ...row(6, { "flex-wrap": "wrap", "justify-content": "space-between" }),
      padding: look === "pill" ? sp(3, 5) : sp(4, 0),
      ...(look === "pill"
        ? {
            border: `1px solid ${C.border}`,
            "border-radius": R.pill,
            "background-color": C.bg,
            "box-shadow": SHADOW.sm,
          }
        : {}),
    }),
    mobile: look === "pill" ? { "border-radius": R.lg } : {},
    states: NAV_HOST,
    children: [
      logo("Acme"),
      el("nav", {
        props: { "aria-label": "Main" },
        styles: row(
          look === "centered" ? 10 : 8,
          look === "centered" ? { "flex-grow": "1", "justify-content": "center" } : {},
        ),
        mobile: NAV_FOLD,
        children: NAV_LABELS.map((label) => navLink(label)),
      }),
      box(row(3), [button("primary", "Get started", { size: "sm" }), navToggle()]),
    ],
  });

const menu = (boxed: boolean): Spec =>
  el("nav", {
    props: { "aria-label": "Section" },
    styles: root({
      ...col(1),
      width: "100%",
      "max-width": "260px",
      ...(boxed
        ? {
            padding: sp(2),
            border: `1px solid ${C.border}`,
            "border-radius": R.md,
            "background-color": C.bg,
          }
        : {}),
    }),
    children: ["Overview", "Getting started", "Guides", "Reference", "Changelog"].map(
      (label, index) =>
        el("a", {
          text: label,
          props: { href: "#", ...(index === 0 ? { "aria-current": "page" } : {}) },
          styles: {
            display: "block",
            padding: sp(2, 3),
            "border-radius": R.sm,
            color: index === 0 ? C.text : C.muted,
            "background-color": index === 0 ? C.surface : "transparent",
            "font-size": SIZE.base,
            "font-weight": index === 0 ? "600" : "400",
            "line-height": "1.4",
            "text-decoration": "none",
          },
          hover: { color: C.text, "background-color": C.surface },
          states: FOCUS,
        }),
    ),
  });

const LINK_COLUMNS: [title: string, links: string[]][] = [
  ["Product", ["Features", "Pricing", "Integrations", "Changelog"]],
  ["Company", ["About", "Customers", "Careers", "Contact"]],
  ["Resources", ["Help centre", "Guides", "API reference", "Status"]],
  ["Legal", ["Privacy", "Terms", "Cookies", "Licences"]],
];

export const linkColumn = ([title, links]: [string, string[]], tag: "h3" | "h4" = "h3"): Spec =>
  el("div", {
    styles: col(4),
    children: [heading(tag, "h4", title), plainList(links.map((label) => navLink(label)))],
  });

const footerLinks = (count: 2 | 3 | 4): Spec =>
  el("nav", {
    props: { "aria-label": "Footer" },
    styles: root({
      display: "grid",
      "grid-template-columns": `repeat(${count}, minmax(0, 1fr))`,
      gap: sp(8),
    }),
    mobile: TWO_COLUMNS,
    children: LINK_COLUMNS.slice(0, count).map((column) => linkColumn(column)),
  });

const breadcrumb = (separator: "slash" | "chevron"): Spec => {
  const trail = ["Home", "Guides", "Getting started"];
  return el("nav", {
    props: { "aria-label": "Breadcrumb" },
    styles: root({ "font-size": SIZE.sm, "line-height": "1.4" }),
    children: [
      el("ol", {
        styles: {
          ...row(2, { "flex-wrap": "wrap" }),
          margin: "0",
          padding: "0",
          "list-style": "none",
        },
        children: trail.map((label, index) =>
          el("li", {
            styles: row(2),
            children: [
              ...(index > 0
                ? [
                    separator === "slash"
                      ? span("/", { color: C.border }, { props: { "aria-hidden": "true" } })
                      : icon("chevron", 14, { color: C.muted }),
                  ]
                : []),
              index === trail.length - 1
                ? span(
                    label,
                    { color: C.text, "font-weight": "600" },
                    { props: { "aria-current": "page" } },
                  )
                : navLink(label, { "font-size": SIZE.sm }),
            ],
          }),
        ),
      }),
    ],
  });
};

const searchBox = (styles: Styles = {}): Spec =>
  el("form", {
    props: { role: "search", method: "get", action: "/search" },
    styles: { ...row(2), width: "100%", "max-width": "480px", ...styles },
    children: [
      el("input", {
        props: {
          type: "search",
          name: "q",
          placeholder: "Search",
          "aria-label": "Search",
          required: true,
        },
        styles: { ...CONTROL, flex: "1", "min-width": "0" },
        focus: CONTROL_FOCUS,
      }),
      button("primary", "Search", { type: "submit" }),
    ],
  });

const searchResult = (title: string, text: string): Spec =>
  el("li", {
    styles: { ...col(1), "padding-bottom": sp(5), "border-bottom": `1px solid ${C.border}` },
    children: [
      el("a", {
        props: { href: "#", "data-result": "title" },
        text: title,
        styles: {
          color: C.accentText,
          "font-size": SIZE.lg,
          "font-weight": "600",
          "text-decoration": "none",
        },
        hover: { "text-decoration": "underline" },
        focus: FOCUS_RING,
      }),
      paragraph(text, {}, { props: { "data-result": "text" } }),
    ],
  });

const languageLinks = (boxed: boolean): Spec =>
  el("nav", {
    props: { "aria-label": "Language", "data-languages": "" },
    styles: root({
      ...row(boxed ? 1 : 4),
      "flex-wrap": "wrap",
      ...(boxed ? { padding: sp(1), border: `1px solid ${C.border}`, "border-radius": R.md } : {}),
    }),
    children: [
      el("a", {
        props: { href: "/" },
        text: "English",
        styles: {
          color: C.muted,
          "font-size": SIZE.sm,
          "text-decoration": "none",
          ...(boxed ? { padding: `${sp(1)} ${sp(3)}` } : {}),
        },
        hover: { color: C.text },
        focus: FOCUS_RING,
      }),
    ],
  });

const NAVIGATION: LibraryItem[] = [
  ...element(
    "language-links",
    "Language links",
    "Navigation",
    ["language", "languages", "translate", "translation", "locale", "switch"],
    [
      ["language-links", { Style: "Plain" }, languageLinks(false)],
      ["language-links-boxed", { Style: "Boxed" }, languageLinks(true)],
    ],
    320,
  ),
  ...element(
    "search",
    "Search",
    "Navigation",
    ["search", "find", "results", "lookup", "query"],
    [
      ["search", { Kind: "Box" }, searchBox(root())],
      [
        "search-results",
        { Kind: "Box with results" },
        el("div", {
          styles: root({ ...col(8), width: "100%", "max-width": "720px" }),
          children: [
            searchBox({ "max-width": "none" }),
            el("ul", {
              props: { "data-search-results": "" },
              styles: { ...col(5), margin: "0", padding: "0", "list-style": "none" },
              children: [
                searchResult(
                  "The first page found",
                  "The words around what was looked for are shown here.",
                ),
                searchResult(
                  "Another page",
                  "Style the first result: every other one looks the same.",
                ),
              ],
            }),
            paragraph(
              "Nothing was found. Try another word.",
              {},
              { props: { "data-search-empty": "" } },
            ),
          ],
        }),
      ],
    ],
    480,
  ),
  ...element(
    "navbar",
    "Navigation bar",
    "Navigation",
    ["navigation", "navbar", "nav", "menu", "logo", "links", "top bar"],
    [
      ["navbar", { Style: "Plain" }, navBar("plain")],
      ["navbar-centered", { Style: "Centered links" }, navBar("centered")],
      ["navbar-pill", { Style: "Pill" }, navBar("pill")],
    ],
    960,
  ),
  ...element(
    "menu",
    "Menu",
    "Navigation",
    ["menu", "sidebar", "vertical", "links", "navigation", "docs"],
    [
      ["menu", { Style: "Plain" }, menu(false)],
      ["menu-boxed", { Style: "Boxed" }, menu(true)],
    ],
    320,
  ),
  ...element(
    "footer-links",
    "Footer links",
    "Navigation",
    ["footer", "links", "columns", "sitemap", "navigation"],
    [
      ["footer-links", { Columns: "3" }, footerLinks(3)],
      ["footer-links-2", { Columns: "2" }, footerLinks(2)],
      ["footer-links-4", { Columns: "4" }, footerLinks(4)],
    ],
    640,
  ),
  ...element(
    "breadcrumb",
    "Breadcrumb",
    "Navigation",
    ["breadcrumb", "trail", "path", "navigation", "hierarchy"],
    [
      ["breadcrumb", { Separator: "Slash" }, breadcrumb("slash")],
      ["breadcrumb-chevron", { Separator: "Chevron" }, breadcrumb("chevron")],
    ],
  ),
  ...element(
    "social-links",
    "Social links",
    "Navigation",
    ["social", "instagram", "facebook", "youtube", "linkedin", "x", "twitter", "icons"],
    [
      ["social-links", { Style: "Icons" }, socialLinks("plain")],
      ["social-links-boxed", { Style: "Boxes" }, socialLinks("boxed")],
      ["social-links-named", { Style: "With names" }, socialLinks("named")],
    ],
    480,
  ),
];

// --- Interactive ----------------------------------------------------------------------

const QUESTIONS: [string, string][] = [
  [
    "Is there a free plan?",
    "Yes. The Starter plan is free for as long as you like and includes up to three projects.",
  ],
  [
    "Can I change plans later?",
    "You can upgrade, downgrade or cancel at any time from your billing settings.",
  ],
  ["How long does setup take?", "Most teams are up and running in under an hour."],
];

const tabPanel = (title: string, body: string): Spec[] => [
  box(col(3), [heading("h3", "h3", title), paragraph(body, { "max-width": "60ch" })]),
];

const TAB_ENTRIES: [string, Spec[]][] = [
  [
    "Overview",
    tabPanel(
      "One place for the whole plan",
      "See every project, owner and date on a single timeline that updates as the work moves.",
    ),
  ],
  [
    "Features",
    tabPanel(
      "Tools that stay out of the way",
      "Roadmaps, weekly summaries and two-way sync with the tools your team already uses.",
    ),
  ],
  [
    "Pricing",
    tabPanel(
      "Free to start",
      "Three projects are free for as long as you like. Paid plans start when your team grows.",
    ),
  ],
];

const interactiveRoot = (children: Spec[], styles: Styles = {}): Spec =>
  el("div", { styles: root(styles), children });

const slide = (title: string, body: string): Spec =>
  card(
    [
      image(`${title} illustration`, { "aspect-ratio": "16 / 10" }),
      heading("h3", "h3", title),
      paragraph(body, { "font-size": SIZE.base, "line-height": LEADING.normal }),
    ],
    {
      padding: sp(5),
    },
  );

const SLIDES: [string, string][] = [
  ["Plan", "Lay out the quarter on one timeline everyone can read."],
  ["Build", "Track the work where it happens, without status meetings."],
  ["Ship", "Release on the date you said, and show what changed."],
  ["Learn", "Look back at what slipped and why, then plan better."],
];

const INTERACTIVE: LibraryItem[] = [
  ...element(
    "accordion",
    "Accordion",
    "Interactive",
    ["accordion", "collapse", "expand", "details", "faq", "disclosure"],
    [
      ["accordion", { Style: "Lines" }, accordion(QUESTIONS, { styles: root() })],
      [
        "accordion-boxed",
        { Style: "Boxed" },
        accordion(QUESTIONS, { boxed: true, styles: root() }),
      ],
      [
        "accordion-single",
        { Style: "One open at a time" },
        accordion(QUESTIONS, { exclusive: true, styles: root() }),
      ],
    ],
    480,
  ),
  ...element(
    "tabs",
    "Tabs",
    "Interactive",
    ["tabs", "tab", "panels", "switch", "segmented"],
    [
      ["tabs", { Style: "Underline" }, tabs(TAB_ENTRIES, "underline", "Product")],
      ["tabs-pills", { Style: "Pills" }, tabs(TAB_ENTRIES, "pills", "Product")],
    ],
    480,
  ),
  ...element(
    "modal",
    "Modal",
    "Interactive",
    ["modal", "dialog", "popup", "overlay", "lightbox", "drawer"],
    [
      [
        "modal",
        { Placement: "Center" },
        interactiveRoot(
          modal("Open dialog", "Stay in the loop", [
            paragraph(
              "One short email a month with what is new. No spam, and you can leave at any time.",
            ),
            inlineSignup("you@example.com", "Subscribe"),
          ]),
        ),
      ],
      [
        "modal-side",
        { Placement: "Side panel" },
        interactiveRoot(
          modal(
            "Open panel",
            "Filters",
            [
              choice("checkbox", "In stock only", "stock", { checked: true }),
              choice("checkbox", "On sale", "sale"),
              choice("checkbox", "Free delivery", "delivery"),
            ],
            "side",
          ),
        ),
      ],
    ],
    320,
  ),
  ...element(
    "dropdown",
    "Dropdown",
    "Interactive",
    ["dropdown", "menu", "popover", "more", "options"],
    [
      [
        "dropdown",
        { Align: "Start" },
        interactiveRoot(dropdown("Options", ["Rename", "Duplicate", "Share", "Archive"])),
      ],
      [
        "dropdown-end",
        { Align: "End" },
        interactiveRoot(dropdown("Options", ["Rename", "Duplicate", "Share", "Archive"], "end"), {
          display: "flex",
          "justify-content": "flex-end",
        }),
      ],
    ],
    320,
  ),
  ...element(
    "tooltip",
    "Tooltip",
    "Interactive",
    ["tooltip", "hint", "help", "hover", "popover"],
    [
      [
        "tooltip",
        { Side: "Top" },
        interactiveRoot(
          [
            tooltip(
              button("secondary", "Hover or focus me", { type: "button" }),
              "Saved a moment ago",
            ),
          ],
          { display: "flex", "justify-content": "center", padding: sp(10, 0, 2) },
        ),
      ],
      [
        "tooltip-bottom",
        { Side: "Bottom" },
        interactiveRoot(
          [
            tooltip(
              button("secondary", "Hover or focus me", { type: "button" }),
              "Saved a moment ago",
              "bottom",
            ),
          ],
          { display: "flex", "justify-content": "center", padding: sp(2, 0, 10) },
        ),
      ],
    ],
    320,
  ),
  ...element(
    "slider",
    "Slider",
    "Interactive",
    ["slider", "carousel", "slideshow", "scroll", "gallery", "swipe"],
    [
      [
        "slider",
        { Slides: "Cards" },
        slider(
          SLIDES.map(([title, body]) => slide(title, body)),
          "Highlights",
          "cards",
          root(),
        ),
      ],
      [
        "slider-full",
        { Slides: "Full width" },
        slider(
          SLIDES.map(([title]) => image(`${title} slide`, { "aspect-ratio": "16 / 9" })),
          "Gallery",
          "full",
          root(),
        ),
      ],
    ],
    640,
  ),
  ...element(
    "marquee",
    "Moving band",
    "Interactive",
    ["marquee", "ticker", "scrolling text", "moving", "band", "banner"],
    [
      ["marquee", { Style: "Lines" }, marquee("words")],
      ["marquee-large", { Style: "Large" }, marquee("large")],
      ["marquee-inverted", { Style: "Inverted" }, marquee("inverted")],
    ],
    640,
  ),
];

// --- Embeds ---------------------------------------------------------------------------

const embed = (ratio: string, title: string, note: string): Spec =>
  el("figure", {
    styles: root({ ...col(3), margin: "0" }),
    children: [
      el("iframe", {
        // No address yet: an embed loads someone else's page, so the person chooses which.
        props: { src: "about:blank", title, loading: "lazy", allowfullscreen: true },
        styles: {
          "box-sizing": "border-box",
          display: "block",
          width: "100%",
          "aspect-ratio": ratio,
          border: `1px solid ${C.border}`,
          "border-radius": R.md,
          "background-color": C.surface,
        },
      }),
      el("figcaption", {
        text: note,
        styles: { "font-size": SIZE.sm, "line-height": LEADING.normal, color: C.muted },
      }),
    ],
  });

const EMBEDS: LibraryItem[] = [
  ...element(
    "embed",
    "Embed",
    "Embeds",
    ["embed", "iframe", "video", "map", "frame", "external", "widget"],
    [
      [
        "embed",
        { Kind: "Video" },
        embed(
          "16 / 9",
          "Embedded video",
          "Set the frame's address to the embed link of your video.",
        ),
      ],
      [
        "embed-map",
        { Kind: "Map" },
        embed("4 / 3", "Map", "Set the frame's address to the embed link of your map."),
      ],
      [
        "embed-tall",
        { Kind: "Form or widget" },
        embed(
          "3 / 4",
          "Embedded form",
          "Set the frame's address to the page you want to show here.",
        ),
      ],
    ],
    480,
  ),
];

// --- Members ----------------------------------------------------------------------------

/** What the server says about a form for members: a wrong password, a sent email. */
const memberMessage = (): Spec =>
  paragraph(
    "What went wrong, or right, is said here.",
    {
      "background-color": C.surface,
      border: `1px solid ${C.border}`,
      "border-radius": R.md,
      padding: `${sp(3)} ${sp(4)}`,
    },
    { props: { "data-member-message": "" } },
  );

const PASSWORD_FIELD = { label: "Password", name: "password", type: "password", required: true };
const EMAIL_FIELD = {
  label: "Email",
  name: "email",
  type: "email",
  placeholder: "you@example.com",
  autocomplete: "email",
  required: true,
};
const memberForm = (action: string, children: Spec[]): Spec =>
  el("form", {
    props: { method: "post", action: `/_member/${action}` },
    styles: root({ ...col(5), width: "100%", "max-width": "380px" }),
    children: [memberMessage(), ...children],
  });

const signOut = (): Spec =>
  el("form", {
    props: { method: "post", action: "/_member/logout" },
    styles: { margin: "0" },
    children: [button("secondary", "Sign out", { type: "submit", size: "sm" })],
  });

const hidden = (name: string): Spec => el("input", { props: { type: "hidden", name } });
const amount = (min: number): Spec =>
  el("input", {
    props: { type: "number", name: "quantity", min, max: 99, value: "1", "aria-label": "How many" },
    styles: { ...CONTROL, width: "5rem" },
    focus: CONTROL_FOCUS,
  });
/** The server fills these in for each visitor; the words here are what they look like. */
const cartText = (what: string, text: string, styles: Styles = {}): Spec =>
  paragraph(text, styles, { props: { "data-cart": what } });

const cartLine = (pictures: boolean): Spec =>
  el("li", {
    styles: {
      ...row(4, { "flex-wrap": "wrap" }),
      "padding-bottom": sp(5),
      "border-bottom": `1px solid ${C.border}`,
    },
    children: [
      ...(pictures
        ? [
            image(
              "The product",
              { width: "72px", "aspect-ratio": "1 / 1", "border-radius": R.sm },
              { props: { "data-line": "image" } },
            ),
          ]
        : []),
      el("div", {
        styles: { ...col(1), flex: "1 1 160px", "min-width": "0" },
        children: [
          el("strong", {
            text: "A product",
            props: { "data-line": "title" },
            styles: { color: C.text },
          }),
          paragraph("Large", { "font-size": SIZE.sm }, { props: { "data-line": "variant" } }),
          paragraph("$20.00", { "font-size": SIZE.sm }, { props: { "data-line": "price" } }),
        ],
      }),
      el("form", {
        props: { method: "post", action: "/_store/set" },
        styles: { ...row(2), margin: "0" },
        children: [
          hidden("product"),
          hidden("variant"),
          amount(0),
          button("ghost", "Update", { type: "submit", size: "sm" }),
        ],
      }),
      el("strong", {
        text: "$20.00",
        props: { "data-line": "total" },
        styles: { color: C.text, "min-width": "5rem", "text-align": "right" },
      }),
    ],
  });

const buyForm = (last: Spec[]): Spec =>
  el("form", {
    props: { method: "post", action: "/_store/add" },
    styles: root({ ...col(4), width: "100%", "max-width": "380px", margin: "0" }),
    children: [
      hidden("product"),
      el("label", {
        props: { "data-variants": "" },
        styles: col(2),
        children: [
          span("Choose", LABEL_TEXT),
          el("select", {
            props: { name: "variant" },
            styles: CONTROL,
            focus: CONTROL_FOCUS,
            children: [el("option", { text: "Large" })],
          }),
        ],
      }),
      el("div", { styles: row(3), children: last }),
    ],
  });

const cart = (pictures: boolean): Spec =>
  el("div", {
    styles: root({ ...col(6), width: "100%", "max-width": "720px" }),
    children: [
      cartText("message", "What happened to the cart is said here.", {
        "background-color": C.surface,
        border: `1px solid ${C.border}`,
        "border-radius": R.md,
        padding: `${sp(3)} ${sp(4)}`,
      }),
      cartText("empty", "Your cart is empty."),
      el("div", {
        props: { "data-cart": "full" },
        styles: col(6),
        children: [
          el("ul", {
            props: { "data-cart-lines": "" },
            styles: { ...col(5), margin: "0", padding: "0", "list-style": "none" },
            children: [cartLine(pictures)],
          }),
          el("div", {
            styles: { ...row(4), "justify-content": "space-between" },
            children: [
              span("Total", { "font-weight": "600", color: C.text }),
              el("strong", {
                text: "$20.00",
                props: { "data-cart": "total" },
                styles: { "font-size": SIZE.xl, color: C.text },
              }),
            ],
          }),
          el("form", {
            props: { method: "post", action: "/_store/checkout" },
            styles: { ...col(3), margin: "0" },
            children: [button("primary", "Check out", { type: "submit" })],
          }),
        ],
      }),
    ],
  });

const cartLink = (styles: Styles): Spec =>
  el("a", {
    props: { href: "/cart" },
    styles: root({
      ...row(2),
      display: "inline-flex",
      width: "fit-content",
      color: C.text,
      "text-decoration": "none",
      ...styles,
    }),
    focus: FOCUS_RING,
    children: [
      "Cart",
      el("span", {
        text: "2",
        props: { "data-cart": "count" },
        styles: {
          "min-width": "1.5rem",
          padding: `0 ${sp(1)}`,
          "border-radius": R.pill,
          "background-color": C.accent,
          color: C.onAccent,
          "font-size": SIZE.sm,
          "text-align": "center",
        },
      }),
    ],
  });

const STORE: LibraryItem[] = [
  ...element(
    "buy-form",
    "Add to cart",
    "Store",
    ["buy", "add to cart", "shop", "store", "product", "order", "sell", "checkout"],
    [
      [
        "buy-form",
        { Kind: "With amount" },
        buyForm([amount(1), button("primary", "Add to cart", { type: "submit" })]),
      ],
      [
        "buy-form-button",
        { Kind: "Button only" },
        buyForm([button("primary", "Add to cart", { type: "submit" })]),
      ],
    ],
    420,
  ),
  ...element(
    "cart",
    "Cart",
    "Store",
    ["cart", "basket", "bag", "checkout", "order", "store", "shop"],
    [
      ["cart", { Kind: "With pictures" }, cart(true)],
      ["cart-plain", { Kind: "Words only" }, cart(false)],
    ],
    720,
  ),
  ...element(
    "cart-link",
    "Cart link",
    "Store",
    ["cart", "basket", "bag", "store", "shop", "link", "header"],
    [
      ["cart-link", { Style: "Plain" }, cartLink({})],
      [
        "cart-link-boxed",
        { Style: "Boxed" },
        cartLink({
          padding: `${sp(2)} ${sp(4)}`,
          border: `1px solid ${C.border}`,
          "border-radius": R.pill,
        }),
      ],
    ],
    320,
  ),
];

const MEMBERS: LibraryItem[] = [
  ...element(
    "member-form",
    "Member form",
    "Members",
    ["member", "sign in", "login", "join", "register", "sign up", "account", "password", "form"],
    [
      [
        "member-form",
        { Kind: "Sign in" },
        memberForm("login", [
          field(EMAIL_FIELD),
          field({ ...PASSWORD_FIELD, autocomplete: "current-password" }),
          button("primary", "Sign in", { type: "submit" }),
          arrowLink("Forgot your password?", {}, "/_member/forgot"),
        ]),
      ],
      [
        "member-form-join",
        { Kind: "Join" },
        memberForm("join", [
          field({
            label: "Name",
            name: "name",
            placeholder: "Ada Lovelace",
            autocomplete: "name",
            required: true,
          }),
          field(EMAIL_FIELD),
          field({
            ...PASSWORD_FIELD,
            autocomplete: "new-password",
            help: "At least 8 characters.",
          }),
          button("primary", "Create account", { type: "submit" }),
        ]),
      ],
      [
        "member-form-forgot",
        { Kind: "New password" },
        memberForm("forgot", [
          field(EMAIL_FIELD),
          button("primary", "Send me a link", { type: "submit" }),
        ]),
      ],
    ],
    480,
  ),
  ...element(
    "member-bar",
    "Member bar",
    "Members",
    ["member", "account", "sign out", "logout", "welcome", "name", "greeting", "login"],
    [
      [
        "member-bar",
        { Style: "Greeting" },
        el("div", {
          styles: root(row(4, { "flex-wrap": "wrap" })),
          children: [
            el("div", {
              props: { "data-show": "members" },
              styles: row(4, { "flex-wrap": "wrap" }),
              children: [
                el("p", {
                  styles: { margin: "0", color: C.text },
                  children: ["Hello ", span("Ada", {}, { props: { "data-member": "name" } })],
                }),
                signOut(),
              ],
            }),
            el("div", {
              props: { "data-show": "visitors" },
              styles: row(3),
              children: [
                button("ghost", "Sign in", { size: "sm", href: "/_member/login" }),
                button("primary", "Join", { size: "sm", href: "/_member/join" }),
              ],
            }),
          ],
        }),
      ],
      [
        "member-bar-box",
        { Style: "Only for members" },
        el("div", {
          props: { "data-show": "members" },
          styles: root({
            ...col(4),
            padding: sp(6),
            border: `1px solid ${C.border}`,
            "border-radius": R.lg,
          }),
          children: [
            heading("h3", "h3", "For members"),
            paragraph("Only people who are signed in see what is in this box."),
          ],
        }),
      ],
    ],
    480,
  ),
];

export const ELEMENTS: LibraryItem[] = [
  ...LAYOUT,
  ...TEXT,
  ...BUTTONS,
  ...MEDIA,
  ...FORMS,
  ...NAVIGATION,
  ...INTERACTIVE,
  ...MEMBERS,
  ...STORE,
  ...EMBEDS,
];
