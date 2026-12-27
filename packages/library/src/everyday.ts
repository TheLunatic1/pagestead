import { el, type Spec, type Styles } from "./build.ts";
import {
  box,
  C,
  col,
  F,
  FOCUS_RING,
  heading,
  icon,
  LEADING,
  paragraph,
  R,
  root,
  row,
  SIZE,
  small,
  sp,
  span,
} from "./parts.ts";

/** Small things nearly every business site has somewhere. */

const FOCUS = { ":focus-visible": FOCUS_RING };
const NO_MARKERS: Styles = { margin: "0", padding: "0", "list-style": "none" };

/** Drawn in the line style of the other icons: a hint at the network, not its logo. */
const NETWORKS = [
  {
    name: "Instagram",
    href: "https://www.instagram.com/",
    d: "M8 4h8a4 4 0 014 4v8a4 4 0 01-4 4H8a4 4 0 01-4-4V8a4 4 0 014-4zM12 15.5a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM16.8 7.2v.01",
  },
  {
    name: "Facebook",
    href: "https://www.facebook.com/",
    d: "M16 4h-2a4 4 0 00-4 4v12M7 12h8",
  },
  { name: "X", href: "https://x.com/", d: "M5 4l14 16M19 4L5 20" },
  {
    name: "YouTube",
    href: "https://www.youtube.com/",
    d: "M6 6h12a3 3 0 013 3v6a3 3 0 01-3 3H6a3 3 0 01-3-3V9a3 3 0 013-3zM10.5 9.5l4 2.5-4 2.5z",
  },
  {
    name: "LinkedIn",
    href: "https://www.linkedin.com/",
    d: "M6 10v9M6 5.5v.01M11 19v-9M11 14a3.5 3.5 0 017 0v5",
  },
] as const;

export function socialLinks(look: "plain" | "boxed" | "named"): Spec {
  return el("ul", {
    props: { "aria-label": "Social media" },
    styles: root(row(look === "boxed" ? 2 : 4, { ...NO_MARKERS, "flex-wrap": "wrap" })),
    children: NETWORKS.map(({ name, href, d }) =>
      el("li", {
        children: [
          el("a", {
            props: { href, ...(look === "named" ? {} : { "aria-label": name }) },
            styles: {
              display: "inline-flex",
              "align-items": "center",
              "justify-content": "center",
              gap: sp(2),
              color: "inherit",
              "font-size": SIZE.sm,
              "font-weight": "500",
              "text-decoration": "none",
              "border-radius": R.md,
              transition: "color 150ms ease, border-color 150ms ease",
              ...(look === "named"
                ? {}
                : { width: "40px", height: "40px", "box-sizing": "border-box" }),
              ...(look === "boxed" ? { border: `1px solid ${C.currentSoft}` } : {}),
            },
            hover: { color: C.accentText },
            states: FOCUS,
            children: [
              el("svg", {
                props: {
                  viewBox: "0 0 24 24",
                  width: 20,
                  height: 20,
                  fill: "none",
                  stroke: "currentColor",
                  "stroke-width": "2",
                  "stroke-linecap": "round",
                  "stroke-linejoin": "round",
                  "aria-hidden": "true",
                },
                styles: { "flex-shrink": "0" },
                children: [el("path", { props: { d } })],
              }),
              ...(look === "named" ? [span(name)] : []),
            ],
          }),
        ],
      }),
    ),
  });
}

const BAND = ["Baked every morning", "Open seven days", "Order before ten", "Delivered by bike"];

/** A band of words that never ends: the same row twice, moved by the width of one. */
export function marquee(look: "words" | "large" | "inverted"): Spec {
  const large = look === "large";
  const half = (copy: boolean): Spec =>
    box(
      row(large ? 10 : 8, { "padding-right": sp(large ? 10 : 8) }),
      BAND.flatMap((text) => [
        span(text, {
          "font-family": large ? F.heading : F.body,
          "font-size": large ? SIZE["4xl"] : SIZE.base,
          "font-weight": large ? "600" : "500",
          "line-height": LEADING.tight,
          "white-space": "nowrap",
        }),
        icon("spark", large ? 28 : 16, { color: look === "inverted" ? "inherit" : C.accent }),
      ]),
      copy ? { props: { "aria-hidden": "true" } } : {},
    );
  return el("div", {
    styles: root({
      width: "100%",
      overflow: "hidden",
      padding: `${sp(large ? 6 : 4)} 0`,
      ...(look === "inverted"
        ? { "background-color": C.text, color: C.bg }
        : {
            "border-top": `1px solid ${C.border}`,
            "border-bottom": `1px solid ${C.border}`,
          }),
    }),
    children: [
      box(
        {
          display: "flex",
          width: "max-content",
          "animation-name": "cms-marquee",
          "animation-duration": large ? "40s" : "30s",
          "animation-timing-function": "linear",
          "animation-iteration-count": "infinite",
        },
        [half(false), half(true)],
      ),
    ],
  });
}

export function notice(look: "info" | "accent" | "plain"): Spec {
  return el("aside", {
    props: { "aria-label": "Notice" },
    styles: root({
      ...row(3, { "align-items": "flex-start" }),
      width: "100%",
      padding: sp(4),
      "border-radius": R.md,
      ...(look === "plain"
        ? { "border-left": `3px solid ${C.accent}`, "border-radius": "0" }
        : look === "accent"
          ? { "background-color": C.accentSoft }
          : { "background-color": C.surface, border: `1px solid ${C.border}` }),
    }),
    children: [
      icon(look === "accent" ? "bolt" : "clock", 20, { color: C.accent, "margin-top": sp(0.5) }),
      box(col(1, { "min-width": "0" }), [
        el("strong", {
          text: "Closed on 1 January",
          styles: { "font-size": SIZE.base, "line-height": LEADING.normal },
        }),
        small("We are back on Friday at the usual time.", { color: C.muted }),
      ]),
    ],
  });
}

/** Five stars, the last of them empty, with the words for people who cannot see them. */
export function rating(look: "stars" | "words" | "large"): Spec {
  const size = look === "large" ? 32 : 20;
  return el("div", {
    styles: root(row(3, { "flex-wrap": "wrap" })),
    children: [
      el("div", {
        props: { role: "img", "aria-label": "4 out of 5 stars" },
        styles: row(1, { color: C.accent }),
        children: [0, 1, 2, 3, 4].map((at) =>
          icon("star", size, { fill: at < 4 ? "currentcolor" : "none" }),
        ),
      }),
      ...(look === "stars"
        ? []
        : [small("4 out of 5, from the people who wrote to us", { color: C.muted })]),
    ],
  });
}

const DAYS = [
  ["Monday to Friday", "8:00 to 18:00"],
  ["Saturday", "9:00 to 16:00"],
  ["Sunday", "Closed"],
] as const;

export function hours(look: "lines" | "card"): Spec {
  return el("dl", {
    styles: root({
      width: "100%",
      "max-width": "420px",
      margin: "0",
      ...(look === "card"
        ? {
            padding: `${sp(2)} ${sp(5)}`,
            border: `1px solid ${C.border}`,
            "border-radius": R.lg,
            "background-color": C.surface,
          }
        : {}),
    }),
    children: DAYS.map(([day, open], at) =>
      box(
        row(4, {
          "justify-content": "space-between",
          padding: `${sp(3)} 0`,
          ...(at > 0 ? { "border-top": `1px solid ${C.border}` } : {}),
        }),
        [
          el("dt", {
            text: day,
            styles: { "font-size": SIZE.base, "font-weight": "500", "line-height": LEADING.normal },
          }),
          el("dd", {
            text: open,
            styles: {
              margin: "0",
              color: C.muted,
              "font-size": SIZE.base,
              "line-height": LEADING.normal,
              "font-variant-numeric": "tabular-nums",
              "text-align": "right",
            },
          }),
        ],
      ),
    ),
  });
}

const MOMENTS = [
  ["2019", "A stall on the market", "One table, two ovens and a queue."],
  ["2022", "A shop of our own", "The old pharmacy became a bakery."],
  ["Today", "Twelve people", "And still the same sourdough."],
] as const;

export function timeline(look: "line" | "numbered"): Spec {
  return el("ol", {
    styles: root({ ...col(0), ...NO_MARKERS, width: "100%", "max-width": "560px" }),
    children: MOMENTS.map(([when, title, text], at) => {
      const last = at === MOMENTS.length - 1;
      const mark: Styles =
        look === "line"
          ? { width: "12px", height: "12px", "margin-top": sp(1), "background-color": C.accent }
          : {
              width: "32px",
              height: "32px",
              display: "flex",
              "align-items": "center",
              "justify-content": "center",
              "background-color": C.accentSoft,
              "font-size": SIZE.sm,
              "font-weight": "600",
            };
      return el("li", {
        styles: {
          display: "grid",
          "grid-template-columns": "auto minmax(0, 1fr)",
          "column-gap": sp(5),
        },
        children: [
          box(col(2, { "align-items": "center" }), [
            el("span", {
              props: { "aria-hidden": "true" },
              styles: { "flex-shrink": "0", "border-radius": R.pill, ...mark },
              ...(look === "line" ? {} : { text: String(at + 1) }),
            }),
            ...(last ? [] : [box({ flex: "1", width: "1px", "background-color": C.border })]),
          ]),
          box(col(1, { "padding-bottom": last ? "0" : sp(8) }), [
            small(when, { color: C.muted }),
            heading("h3", "h3", title),
            paragraph(text, { color: C.muted }),
          ]),
        ],
      });
    }),
  });
}

const SKILLS = [
  ["Design", 90],
  ["Development", 75],
  ["Photography", 60],
] as const;

export function progress(look: "thin" | "thick"): Spec {
  return box(
    root(col(5, { width: "100%", "max-width": "480px" })),
    SKILLS.map(([name, value]) =>
      box(col(2), [
        el("div", {
          styles: row(4, {
            "justify-content": "space-between",
            "font-size": SIZE.sm,
            "font-weight": "500",
            "line-height": LEADING.normal,
          }),
          children: [span(name), span(`${value}%`, { color: C.muted })],
        }),
        el("div", {
          props: {
            role: "meter",
            "aria-label": name,
            "aria-valuenow": String(value),
            "aria-valuemin": "0",
            "aria-valuemax": "100",
          },
          styles: {
            height: look === "thin" ? "6px" : "14px",
            overflow: "hidden",
            "border-radius": R.pill,
            "background-color": C.border,
          },
          children: [
            box({
              width: `${value}%`,
              height: "100%",
              "border-radius": R.pill,
              "background-color": C.accent,
            }),
          ],
        }),
      ]),
    ),
  );
}

export function highlight(look: "gradient" | "marker" | "outline"): Spec {
  const styles: Styles =
    look === "gradient"
      ? {
          "background-image": `linear-gradient(100deg, ${C.accentText}, ${C.text})`,
          "background-clip": "text",
          color: "transparent",
        }
      : look === "marker"
        ? {
            "background-image": `linear-gradient(transparent 62%, color-mix(in srgb, ${C.accent} 40%, transparent) 62%)`,
          }
        : {
            "text-decoration-line": "underline",
            "text-decoration-style": "wavy",
            "text-decoration-color": C.accent,
            "text-decoration-thickness": "3px",
            "text-underline-offset": "8px",
          };
  return el("h2", {
    text: "Bread worth ",
    styles: root({
      margin: "0",
      "font-family": F.heading,
      "font-size": `clamp(${SIZE["3xl"]}, 3.6vw, ${SIZE["4xl"]})`,
      "font-weight": "700",
      "line-height": "1.3",
      "letter-spacing": "-0.022em",
    }),
    children: [span("waking up for", styles)],
  });
}
