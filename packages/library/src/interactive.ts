import { type Child, el, type Spec, type Styles } from "./build.ts";
import {
  box,
  button,
  C,
  col,
  F,
  FOCUS_RING,
  icon,
  LEADING,
  navLink,
  paragraph,
  R,
  row,
  SHADOW,
  SIZE,
  sp,
  span,
  VISUALLY_HIDDEN,
} from "./parts.ts";

/**
 * The interactive pieces. None of them carries a script: each is native HTML driven by
 * CSS, so it works on a published page with no JavaScript at all.
 *
 * A style belongs to one node, so a rule cannot say "the panel after the checked radio".
 * Where one node's state has to show on another, the node that has the state sets a
 * custom property (`:has(input:checked)` sets `--tab-panel: block`) and the node that
 * reacts reads it (`display: var(--tab-panel, none)`); custom properties inherit, so the
 * pair needs no selector that spans them.
 *
 * Ids written here ("tabs", "modal") are made unique for each copy by `libraryNode`.
 */

const FOCUS = { ":focus-visible": FOCUS_RING };

// --- accordion ----------------------------------------------------------------------

export interface AccordionOptions {
  /** Open one at a time: the `<details>` share a `name`, which is the id of the root. */
  exclusive?: boolean;
  boxed?: boolean;
  /** Number each question: 01, 02, … */
  numbered?: boolean;
  /** Extra styles of the list. */
  styles?: Styles;
}

export function accordion(
  entries: readonly (readonly [question: string, answer: string])[],
  options: AccordionOptions = {},
): Spec {
  const boxed = options.boxed === true;
  return el("div", {
    props: options.exclusive ? { id: "accordion" } : {},
    styles: {
      "box-sizing": "border-box",
      ...(boxed ? col(3) : { "border-top": `1px solid ${C.border}` }),
      ...options.styles,
    },
    children: entries.map(([question, answer], index) =>
      el("details", {
        props: {
          ...(options.exclusive ? { name: "accordion" } : {}),
          ...(index === 0 ? { open: true } : {}),
        },
        styles: boxed
          ? {
              padding: sp(5, 6),
              border: `1px solid ${C.border}`,
              "border-radius": R.md,
              "background-color": C.bg,
            }
          : { padding: sp(5, 0), "border-bottom": `1px solid ${C.border}` },
        // The plus turns into a cross while its answer is open.
        states: { ":is([open])": { "--accordion-turn": "45deg" } },
        children: [
          el("summary", {
            styles: {
              ...row(4, { "justify-content": "space-between" }),
              "list-style": "none",
              cursor: "pointer",
              "font-family": F.heading,
              "font-size": SIZE.lg,
              "font-weight": "600",
              "line-height": "1.4",
            },
            hover: { color: C.accentText },
            states: {
              ":focus-visible": { ...FOCUS_RING, "outline-offset": "4px" },
              "::-webkit-details-marker": { display: "none" },
            },
            children: [
              box(row(4, { "align-items": "baseline" }), [
                ...(options.numbered
                  ? [
                      span(String(index + 1).padStart(2, "0"), {
                        "font-family": F.mono,
                        "font-size": SIZE.sm,
                        color: C.accentText,
                      }),
                    ]
                  : []),
                span(question),
              ]),
              icon("plus", 18, {
                transform: "rotate(var(--accordion-turn, 0deg))",
                transition: "transform 200ms ease",
                color: C.muted,
              }),
            ],
          }),
          paragraph(answer, { margin: `${sp(3)} 0 0`, "max-width": "64ch" }),
        ],
      }),
    ),
  });
}

// --- tabs ---------------------------------------------------------------------------

/**
 * Tabs as a radio group: the arrow keys move between tabs and the checked one shows its
 * panel. Each tab and its panel sit in a `display: contents` group, so the labels fall
 * into the first grid row and the open panel into the second.
 */
export function tabs(
  entries: readonly (readonly [label: string, panel: Child[]])[],
  look: "underline" | "pills" = "underline",
  label = "Tabs",
): Spec {
  const pills = look === "pills";
  return el("div", {
    props: { id: "tabs", role: "radiogroup", "aria-label": label },
    styles: {
      "box-sizing": "border-box",
      display: "grid",
      "grid-template-columns": `repeat(${entries.length}, auto) minmax(0, 1fr)`,
      "column-gap": pills ? sp(2) : sp(6),
      "row-gap": sp(6),
      "font-family": F.body,
      color: C.text,
    },
    children: entries.map(([name, panel], index) =>
      el("div", {
        styles: { display: "contents" },
        states: {
          ":has(input:checked)": pills
            ? { "--tab-panel": "block", "--tab-fill": C.text, "--tab-ink": C.bg }
            : { "--tab-panel": "block", "--tab-line": C.accent, "--tab-ink": C.text },
        },
        children: [
          el("label", {
            styles: {
              "grid-row": "1",
              position: "relative",
              cursor: "pointer",
              "font-size": SIZE.base,
              "font-weight": "600",
              "line-height": "1.4",
              "white-space": "nowrap",
              color: `var(--tab-ink, ${C.muted})`,
              transition: "color 150ms ease, background-color 150ms ease, border-color 150ms ease",
              ...(pills
                ? {
                    padding: sp(2, 4),
                    "border-radius": R.pill,
                    "background-color": `var(--tab-fill, ${C.surface})`,
                  }
                : {
                    padding: sp(3, 0),
                    "border-bottom": `2px solid var(--tab-line, transparent)`,
                  }),
            },
            states: { ":has(input:focus-visible)": FOCUS_RING },
            children: [
              el("input", {
                props: {
                  type: "radio",
                  name: "tabs",
                  ...(index === 0 ? { checked: true } : {}),
                },
                styles: VISUALLY_HIDDEN,
              }),
              name,
            ],
          }),
          el("div", {
            styles: {
              display: "var(--tab-panel, none)",
              "grid-row": "2",
              "grid-column": "1 / -1",
              "min-width": "0",
            },
            children: panel,
          }),
        ],
      }),
    ),
  });
}

// --- modal --------------------------------------------------------------------------

/**
 * A real modal `<dialog>`, opened and closed by buttons with `commandfor` (HTML invoker
 * commands): the browser traps focus, closes on Escape and dims the page.
 */
export function modal(
  trigger: string,
  title: string,
  body: Child[],
  placement: "center" | "side" = "center",
): Spec[] {
  const side = placement === "side";
  return [
    button("primary", trigger, {
      type: "button",
      props: { commandfor: "modal", command: "show-modal" },
    }),
    el("dialog", {
      props: { id: "modal", "aria-labelledby": "modal-title" },
      styles: {
        "box-sizing": "border-box",
        width: side ? "min(420px, 100vw)" : "min(520px, calc(100vw - 32px))",
        "max-height": side ? "none" : "calc(100vh - 32px)",
        padding: sp(8),
        border: `1px solid ${C.border}`,
        "background-color": C.bg,
        color: C.text,
        "font-family": F.body,
        "box-shadow": SHADOW.lg,
        ...(side
          ? { height: "100vh", "max-width": "none", margin: "0 0 0 auto", "border-radius": "0" }
          : { "border-radius": R.lg }),
      },
      states: {
        "::backdrop": {
          "background-color": `color-mix(in srgb, ${C.text} 45%, transparent)`,
        },
      },
      children: [
        box(col(5), [
          box(row(4, { "justify-content": "space-between", "align-items": "flex-start" }), [
            el("h2", {
              text: title,
              props: { id: "modal-title" },
              styles: {
                margin: "0",
                "font-family": F.heading,
                "font-size": SIZE["2xl"],
                "font-weight": "700",
                "line-height": LEADING.tight,
                "letter-spacing": "-0.015em",
              },
            }),
            el("button", {
              props: {
                type: "button",
                commandfor: "modal",
                command: "close",
                "aria-label": "Close",
              },
              styles: {
                display: "flex",
                "align-items": "center",
                "justify-content": "center",
                "flex-shrink": "0",
                width: "36px",
                height: "36px",
                padding: "0",
                border: "1px solid transparent",
                "border-radius": R.pill,
                "background-color": "transparent",
                color: C.muted,
                cursor: "pointer",
              },
              hover: { "background-color": C.surface, color: C.text },
              states: FOCUS,
              children: [icon("close", 18)],
            }),
          ]),
          ...body,
        ]),
      ],
    }),
  ];
}

// --- dropdown -----------------------------------------------------------------------

/**
 * A menu in a popover: it opens from its button, closes on Escape or a click elsewhere,
 * and is placed under the button by CSS anchor positioning.
 */
export function dropdown(
  trigger: string,
  links: readonly string[],
  align: "start" | "end" = "start",
): Spec[] {
  return [
    button("secondary", trigger, {
      type: "button",
      props: { popovertarget: "menu" },
      children: [icon("chevron", 16, { transform: "rotate(90deg)" })],
    }),
    el("div", {
      props: { id: "menu", popover: "auto" },
      styles: {
        "box-sizing": "border-box",
        ...col(0.5),
        // The browser centres a popover in the window; these put it by its button instead.
        inset: "auto",
        margin: `${sp(2)} 0`,
        "position-area": align === "end" ? "bottom span-left" : "bottom span-right",
        "position-try-fallbacks": "flip-block",
        "min-width": "200px",
        padding: sp(2),
        border: `1px solid ${C.border}`,
        "border-radius": R.md,
        "background-color": C.bg,
        color: C.text,
        "font-family": F.body,
        "box-shadow": SHADOW.lg,
      },
      // The popover is `display: none` until it opens; the column layout is for then.
      states: { ":not(:popover-open)": { display: "none" } },
      children: links.map((label) =>
        el("a", {
          text: label,
          props: { href: "#" },
          styles: {
            display: "block",
            padding: sp(2, 3),
            "border-radius": R.sm,
            color: C.text,
            "font-size": SIZE.base,
            "line-height": "1.4",
            "text-decoration": "none",
          },
          hover: { "background-color": C.surface },
          states: FOCUS,
        }),
      ),
    }),
  ];
}

// --- tooltip ------------------------------------------------------------------------

/** A hint that shows while its control is hovered or has keyboard focus. */
export function tooltip(control: Spec, text: string, side: "top" | "bottom" = "top"): Spec {
  const shown = { "--tip-opacity": "1", "--tip-shift": "0px" };
  return el("span", {
    styles: { position: "relative", display: "inline-flex", "font-family": F.body },
    hover: shown,
    states: { ":focus-within": shown },
    children: [
      { ...control, props: { ...control.props, "aria-describedby": "tip" } },
      el("span", {
        text,
        props: { id: "tip", role: "tooltip" },
        styles: {
          position: "absolute",
          left: "50%",
          ...(side === "top" ? { bottom: "100%" } : { top: "100%" }),
          "z-index": "10",
          margin: sp(2, 0),
          padding: sp(1, 3),
          "border-radius": R.sm,
          "background-color": C.text,
          color: C.bg,
          "font-size": SIZE.sm,
          "line-height": "1.4",
          "white-space": "nowrap",
          "pointer-events": "none",
          opacity: "var(--tip-opacity, 0)",
          transform: `translate(-50%, var(--tip-shift, ${side === "top" ? "4px" : "-4px"}))`,
          transition: "opacity 150ms ease, transform 150ms ease",
        },
      }),
    ],
  });
}

// --- slider -------------------------------------------------------------------------

/**
 * A row of slides that scrolls sideways and snaps: swipe, drag the scrollbar, or focus it
 * and use the arrow keys.
 */
export function slider(
  slides: Spec[],
  label: string,
  size: "cards" | "full" = "cards",
  styles: Styles = {},
): Spec {
  return el("div", {
    props: { role: "region", "aria-label": label, tabindex: "0" },
    styles: {
      "box-sizing": "border-box",
      display: "flex",
      gap: sp(6),
      "overflow-x": "auto",
      "scroll-snap-type": "x mandatory",
      "overscroll-behavior-x": "contain",
      "scrollbar-width": "thin",
      "padding-bottom": sp(4),
      ...styles,
    },
    states: FOCUS,
    children: slides.map((slide) => ({
      ...slide,
      styles: {
        ...slide.styles,
        flex: size === "full" ? "0 0 100%" : "0 0 min(320px, 82%)",
        "scroll-snap-align": "start",
        "min-width": "0",
      },
    })),
  });
}

// --- navigation that folds on a phone ------------------------------------------------

/**
 * The menu button of a header, shown on phones only: a checkbox in a label. The header
 * that holds it takes `NAV_HOST` and the links it folds take `NAV_FOLD`.
 */
export function navToggle(label = "Menu"): Spec {
  return el("label", {
    styles: { display: "none" },
    mobile: {
      display: "flex",
      "align-items": "center",
      "justify-content": "center",
      width: "40px",
      height: "40px",
      "border-radius": R.md,
      border: `1px solid ${C.currentSoft}`,
      cursor: "pointer",
    },
    states: { ":has(input:focus-visible)": FOCUS_RING },
    children: [
      el("input", { props: { type: "checkbox", "aria-label": label }, styles: VISUALLY_HIDDEN }),
      icon("menu", 20),
    ],
  });
}

/** States for the element that contains both the toggle and what it opens. */
export const NAV_HOST = { ":has(input:checked)": { "--nav-open": "flex" } };

/** Mobile styles of the links a `navToggle` opens: hidden until it is checked, then a full-width column. */
export const NAV_FOLD: Styles = {
  display: "var(--nav-open, none)",
  "flex-direction": "column",
  "align-items": "stretch",
  "flex-basis": "100%",
  order: "10",
  gap: sp(4),
  padding: sp(4, 0),
};

export function navLinks(
  labels: readonly string[],
  styles: Styles = {},
  mobile: Styles = NAV_FOLD,
): Spec {
  return el("nav", {
    props: { "aria-label": "Main" },
    styles: { ...row(8), ...styles },
    mobile,
    children: labels.map((label) => navLink(label)),
  });
}
