import type { Document } from "@pagestead/schema";
import { PAGE_TRANSITION_SETTING, settingOf } from "./design.ts";

/**
 * The movements the Studio offers. An element takes one with `animation-name: cms-<key>` and
 * ordinary `animation-*` properties beside it; the keyframes go into the stylesheet of a page
 * only when something names them. Kept as data, because the canvas plays them on request only:
 * there, a page that moves by itself could not be worked on.
 *
 * They move with `translate`, `scale` and `rotate`, so an element keeps the `transform` it has,
 * and name only where they start: the end is the element as it is designed.
 */
export interface Motion {
  /**
   * `appear` runs once; `loop` for as long as the page is open; `scroll` goes with the
   * scrolling, from the element coming into view to its leaving.
   */
  kind: "appear" | "loop" | "scroll";
  /** Offset (0 to 1) and the properties there. */
  frames: readonly { offset: number; style: Readonly<Record<string, string>> }[];
}

/** From one place to the other while the element crosses the window. */
const along = (property: string, start: string, end: string): Motion => ({
  kind: "scroll",
  frames: [
    { offset: 0, style: { [property]: start } },
    { offset: 1, style: { [property]: end } },
  ],
});

const from = (style: Record<string, string>): Motion => ({
  kind: "appear",
  frames: [{ offset: 0, style: { opacity: "0", ...style } }],
});

export const MOTIONS = {
  fade: from({}),
  up: from({ translate: "0 32px" }),
  down: from({ translate: "0 -32px" }),
  left: from({ translate: "-32px 0" }),
  right: from({ translate: "32px 0" }),
  zoom: from({ scale: "0.92" }),
  blur: from({ filter: "blur(12px)" }),
  wipe: { kind: "appear", frames: [{ offset: 0, style: { "clip-path": "inset(0 100% 0 0)" } }] },
  flip: from({ rotate: "x 70deg", translate: "0 24px" }),
  /** Slower than the page, and faster. */
  drift: along("translate", "0 -48px", "0 48px"),
  rush: along("translate", "0 64px", "0 -64px"),
  glide: along("translate", "6% 0", "-6% 0"),
  turn: along("rotate", "-8deg", "8deg"),
  grow: along("scale", "0.85", "1.1"),
  /** There in the middle of the window, faint at its edges. */
  pass: {
    kind: "scroll",
    frames: [
      { offset: 0, style: { opacity: "0.1" } },
      { offset: 0.35, style: { opacity: "1" } },
      { offset: 0.65, style: { opacity: "1" } },
      { offset: 1, style: { opacity: "0.1" } },
    ],
  },
  float: { kind: "loop", frames: [{ offset: 0.5, style: { translate: "0 -10px" } }] },
  pulse: { kind: "loop", frames: [{ offset: 0.5, style: { scale: "1.05" } }] },
  /** For a row that holds its content twice: moved by one of the two, it starts over unseen. */
  marquee: { kind: "loop", frames: [{ offset: 1, style: { translate: "-50% 0" } }] },
  spin: { kind: "loop", frames: [{ offset: 1, style: { rotate: "360deg" } }] },
} as const satisfies Record<string, Motion>;

/**
 * How one page gives way to the next. The browser does it from CSS alone; one that cannot
 * shows the next page as it always did.
 */
export const PAGE_TRANSITIONS = {
  none: "",
  fade: "  @view-transition { navigation: auto; }\n",
  slide: `  @view-transition { navigation: auto; }
  @keyframes cms-page-out { to { opacity: 0; translate: -40px 0; } }
  @keyframes cms-page-in { from { opacity: 0; translate: 40px 0; } }
  ::view-transition-old(root) { animation: 180ms ease-in both cms-page-out; }
  ::view-transition-new(root) { animation: 260ms ease-out 80ms both cms-page-in; }
`,
  rise: `  @view-transition { navigation: auto; }
  @keyframes cms-page-out { to { opacity: 0; } }
  @keyframes cms-page-in { from { opacity: 0; translate: 0 32px; } }
  ::view-transition-old(root) { animation: 160ms ease-in both cms-page-out; }
  ::view-transition-new(root) { animation: 320ms cubic-bezier(0.2, 0.7, 0.2, 1) 60ms both cms-page-in; }
`,
} as const;
export type PageTransition = keyof typeof PAGE_TRANSITIONS;
export const PAGE_TRANSITION_KEYS = Object.keys(PAGE_TRANSITIONS) as [
  PageTransition,
  ...PageTransition[],
];

export function pageTransitionOf(doc: Document): PageTransition {
  const chosen = settingOf(doc, PAGE_TRANSITION_SETTING);
  return typeof chosen === "string" && Object.hasOwn(PAGE_TRANSITIONS, chosen)
    ? (chosen as PageTransition)
    : "none";
}

export type MotionKey = keyof typeof MOTIONS;

const PREFIX = "cms-";
export const motionName = (key: MotionKey): string => `${PREFIX}${key}`;

/** The movement an `animation-name` stands for, or null when it is somebody's own. */
export function motionOf(name: string | undefined): MotionKey | null {
  const key = name?.startsWith(PREFIX) ? name.slice(PREFIX.length) : "";
  return Object.hasOwn(MOTIONS, key) ? (key as MotionKey) : null;
}

/**
 * The keyframes the document uses. For somebody who asked their system for less motion they do
 * not exist, and an animation without keyframes leaves the element as it is designed.
 */
export function compileMotion(doc: Document, minify = false): string {
  const used = new Set<MotionKey>();
  for (const decl of Object.values(doc.styles)) {
    if (decl.property !== "animation-name" && decl.property !== "animation") continue;
    for (const word of decl.value.split(/[\s,]+/)) {
      const key = motionOf(word);
      if (key) used.add(key);
    }
  }
  const turning = PAGE_TRANSITIONS[pageTransitionOf(doc)];
  if (used.size === 0 && turning === "") return "";
  const rules = [...used].sort().map((key) => {
    const frames = MOTIONS[key].frames.map(({ offset, style }) => {
      const body = Object.entries(style).map(([property, value]) => `${property}: ${value}`);
      return `    ${offset * 100}% { ${body.join("; ")}; }\n`;
    });
    return `  @keyframes ${motionName(key)} {\n${frames.join("")}  }\n`;
  });
  const css = `@media (prefers-reduced-motion: no-preference) {\n${turning}${rules.join("")}}\n`;
  return minify ? css.replace(/\s*([{};:])\s*/g, "$1").replace(/;}/g, "}") : css;
}
