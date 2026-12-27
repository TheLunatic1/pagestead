import { el, type LibraryItem, type Spec, type Styles } from "../build.ts";
import { NAV_FOLD, NAV_HOST, navLinks, navToggle } from "../interactive.ts";
import {
  band,
  box,
  button,
  buttonOnDark,
  C,
  FOCUS_RING,
  GUTTER,
  INVERTED,
  LEADING,
  logo,
  navLink,
  QUIET,
  R,
  row,
  SHADOW,
  SIZE,
  sp,
  span,
  wrap,
} from "../parts.ts";
import { BRAND, section } from "./shared.ts";

const LINKS = ["Product", "Customers", "Pricing", "Changelog"];

const BAR_PADDING = `${sp(4)} ${GUTTER}`;
const BAR: Styles = { padding: BAR_PADDING, "border-bottom": `1px solid ${C.border}` };

/** The row inside a header: it wraps so the folded links can take a line of their own. */
const BAR_ROW: Styles = row(6, { "flex-wrap": "wrap", "justify-content": "space-between" });

/**
 * Header links with a name of their own, for a bar that has two groups of them or sits on
 * an inverted surface, where the muted color and its hover would both be wrong.
 */
export function headerLinks(
  labels: readonly string[],
  label: string,
  styles: Styles = {},
  mobile: Styles = NAV_FOLD,
  onDark = false,
): Spec {
  return el("nav", {
    props: { "aria-label": label },
    styles: { ...row(8), ...styles },
    mobile,
    children: labels.map((text) =>
      onDark ? { ...navLink(text, QUIET), hover: { opacity: "1" } } : navLink(text),
    ),
  });
}

// On a phone the links fold behind a menu button; the logo and the button stay in the bar.
const headerNav = band(
  "header",
  [
    wrap(
      [
        logo(BRAND),
        navLinks(LINKS),
        box(row(3), [button("primary", "Get started", { size: "sm" }), navToggle()]),
      ],
      { styles: BAR_ROW, states: NAV_HOST },
    ),
  ],
  { styles: BAR },
);

// Both sides grow from nothing, so the logo sits in the true centre whatever they hold.
// On a phone the right side dissolves, which makes its links a child of the bar that can fold.
const headerCentered = band(
  "header",
  [
    wrap(
      [
        headerLinks(LINKS.slice(0, 2), "Main", { flex: "1 1 0" }),
        logo(BRAND, { "font-size": SIZE.xl }),
        box(
          row(8, { flex: "1 1 0", "justify-content": "flex-end" }),
          [
            headerLinks(LINKS.slice(2), "More", {}, { ...NAV_FOLD, "padding-top": "0" }),
            box(row(3), [button("primary", "Get started", { size: "sm" }), navToggle()]),
          ],
          { mobile: { display: "contents" } },
        ),
      ],
      { styles: BAR_ROW, states: NAV_HOST },
    ),
  ],
  { styles: BAR },
);

const headerDark = band(
  "header",
  [
    wrap(
      [
        logo(BRAND),
        headerLinks(LINKS, "Main", { "margin-right": "auto" }, NAV_FOLD, true),
        box(row(3), [
          buttonOnDark("Sign in", { size: "sm" }),
          button("primary", "Get started", { size: "sm" }),
          navToggle(),
        ]),
      ],
      {
        styles: row(10, { "flex-wrap": "wrap", "justify-content": "space-between" }),
        // Two buttons and the menu button share a phone's width with the logo.
        mobile: { gap: sp(4) },
        states: NAV_HOST,
      },
    ),
  ],
  { styles: { padding: BAR_PADDING, ...INVERTED } },
);

const headerPill = band(
  "header",
  [
    wrap(
      [
        logo(BRAND),
        navLinks(LINKS),
        box(row(3), [
          button("primary", "Get started", { size: "sm", styles: { "border-radius": R.pill } }),
          navToggle(),
        ]),
      ],
      {
        styles: {
          ...BAR_ROW,
          "max-width": "920px",
          padding: sp(2, 2, 2, 6),
          border: `1px solid ${C.border}`,
          "border-radius": R.pill,
          "background-color": C.bg,
          "box-shadow": SHADOW.sm,
        },
        // An open menu makes the bar tall, and a tall pill is an odd shape.
        mobile: { padding: sp(2, 2, 2, 4), "border-radius": R.lg },
        states: NAV_HOST,
      },
    ),
  ],
  { styles: { padding: BAR_PADDING, "background-color": C.surface } },
);

const headerAnnouncement = band(
  "header",
  [
    box(
      {
        ...row(3, { "justify-content": "center", "flex-wrap": "wrap" }),
        padding: `${sp(2)} ${GUTTER}`,
        "font-size": SIZE.sm,
        "line-height": LEADING.normal,
        "text-align": "center",
        ...INVERTED,
      },
      [
        span("Shared timelines are now part of every plan."),
        el("a", {
          text: "See what changed",
          props: { href: "#" },
          styles: { color: "inherit", "font-weight": "600", "text-underline-offset": "3px" },
          states: { ":focus-visible": FOCUS_RING },
        }),
      ],
    ),
    box({ padding: BAR_PADDING }, [
      wrap(
        [
          logo(BRAND),
          navLinks(LINKS),
          box(
            row(3),
            [
              // Bare on a phone, so a longer brand name still shares the line with it.
              { ...button("ghost", "Sign in", { size: "sm" }), mobile: { padding: sp(2, 0) } },
              button("primary", "Get started", { size: "sm" }),
              navToggle(),
            ],
            { mobile: { gap: sp(2) } },
          ),
        ],
        { styles: BAR_ROW, mobile: { gap: sp(3) }, states: NAV_HOST },
      ),
    ]),
  ],
  { styles: { padding: "0", "border-bottom": `1px solid ${C.border}` } },
);

const headerMinimal = band(
  "header",
  [
    wrap(
      [logo(BRAND, { "font-size": SIZE.xl }), button("secondary", "Talk to us", { size: "sm" })],
      {
        styles: row(6, { "justify-content": "space-between" }),
      },
    ),
  ],
  { styles: { padding: `${sp(5)} ${GUTTER}` } },
);

export const HEADERS: LibraryItem[] = [
  section(
    "header-nav",
    "Header — navigation",
    "Header",
    ["nav", "navigation", "navbar", "menu", "logo", "top bar"],
    headerNav,
  ),
  section(
    "header-centered",
    "Header — centred logo",
    "Header",
    ["nav", "navigation", "navbar", "centered", "logo", "split links"],
    headerCentered,
  ),
  section(
    "header-dark",
    "Header — dark bar with two buttons",
    "Header",
    ["nav", "navigation", "navbar", "dark", "inverted", "sign in"],
    headerDark,
  ),
  section(
    "header-pill",
    "Header — floating pill",
    "Header",
    ["nav", "navigation", "navbar", "pill", "floating", "rounded"],
    headerPill,
  ),
  section(
    "header-announcement",
    "Header — with announcement strip",
    "Header",
    ["nav", "navigation", "navbar", "announcement", "banner", "notice", "top bar"],
    headerAnnouncement,
  ),
  section(
    "header-minimal",
    "Header — logo and one button",
    "Header",
    ["minimal", "simple", "logo", "button", "landing page"],
    headerMinimal,
  ),
];
